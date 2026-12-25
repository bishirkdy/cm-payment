export interface BoxMoveChangeInput {
  type: string;
  condition: string;
  count: number;
  from?: Record<string, unknown> | null;
}

export interface BoxMoveInput {
  _id?: unknown;
  legacyId: string;
  profileLegacyId?: string | null;
  customerLegacyId?: string | null;
  customerName?: string;
  date: string;
  action: string;
  changes?: BoxMoveChangeInput[];
  hasUnitChanges?: boolean;
  unitChanges?: Array<{before: Record<string, unknown>; after: Record<string, unknown>}>;
  reason?: string;
  occurredAt?: Date | string;
  rawJson?: string;
}

function moveOrder(move: BoxMoveInput): string {
  return move.occurredAt instanceof Date ? move.occurredAt.toISOString() : String(move.occurredAt ?? '');
}

function profileUnit(unit: Record<string, unknown>, profileId: string): boolean {
  const location = String(unit.location ?? '');
  return String(unit.pid ?? unit.profileLegacyId ?? '') === profileId
    && (location === 'profile' || location === 'lost' && unit.lostReturned !== true && !!(unit.cid ?? unit.customerLegacyId));
}

/** Exact unit-change replay for serialized Box history. Imported aggregate-only
 * moves fall back to buildBoxHistoryRows below and remain unverified by serial. */
export function buildUnitBoxHistoryRows(profileId: string, moves: BoxMoveInput[], currentUnits: Array<Record<string, unknown>>): BoxHistoryRow[] {
  const relevant = moves.filter(move => String(move.profileLegacyId ?? '') === profileId
    && ['issue', 'return', 'lost return', 'lost returned'].includes(String(move.action).toLowerCase()) && !!move.date)
    .sort((a, b) => a.date.localeCompare(b.date) || moveOrder(a).localeCompare(moveOrder(b))
      || String(a._id ?? a.legacyId).localeCompare(String(b._id ?? b.legacyId)));
  if (!relevant.length) return [];
  if (relevant.some(move => !move.unitChanges?.length)) {
    const holdings = currentUnits.filter(unit => profileUnit(unit, profileId)).reduce((map, unit) => {
      const type = String(unit.type || 'Box'), condition = String(unit.condition || 'Fresh');
      const key = `${type}\u0000${condition}`;
      const row = map.get(key) ?? {type, condition, count: 0}; row.count++; map.set(key, row); return map;
    }, new Map<string, BoxHoldingInput>());
    return buildBoxHistoryRows(profileId, relevant, [...holdings.values()]);
  }
  const live = new Map(currentUnits.filter(unit => profileUnit(unit, profileId)).map(unit => [String(unit.uid ?? unit.legacyId), unit]));
  const dates = new Map<string, {moves: BoxMoveInput[]; balanceCount: number; balanceDetail: string}>();
  for (const move of [...relevant].reverse()) {
    if (!dates.has(move.date)) {
      const holdings: HoldingMap = new Map();
      for (const unit of live.values()) {
        const key = holdingKey(String(unit.type || 'Box'), String(unit.condition || 'Fresh'));
        holdings.set(key, (holdings.get(key) ?? 0) + 1);
      }
      dates.set(move.date, {moves: [], balanceCount: live.size, balanceDetail: holdingDetails(holdings)});
    }
    dates.get(move.date)!.moves.unshift(move);
    for (const change of [...(move.unitChanges ?? [])].reverse()) {
      const before = change.before ?? {}, after = change.after ?? {};
      const key = String(after.uid ?? after.legacyId ?? before.uid ?? before.legacyId ?? '');
      if (!key) continue;
      live.delete(key);
      if (profileUnit(before, profileId)) live.set(key, before);
    }
  }
  return [...dates.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, entry]) => {
    const returned: string[] = [], customerIssued: string[] = [], customerReturned: string[] = [], lostReturn: string[] = [], boxIssued: string[] = [];
    for (const move of entry.moves) {
      const action = move.action.toLowerCase(), details = describeBoxMove(move), customer = !!move.customerLegacyId;
      if (action === 'return' && customer) customerReturned.push(details);
      else if (action === 'return') returned.push(details);
      else if (action === 'issue' && customer) customerIssued.push(move.customerName ? `${move.customerName}: ${details}` : details);
      else if (action === 'issue') boxIssued.push(details);
      else lostReturn.push(`${details}${move.reason ? ` — ${move.reason}` : ''}`);
    }
    return {date, returned: joinParts(returned), customerIssued: joinParts(customerIssued), customerReturned: joinParts(customerReturned),
      lostReturn: joinParts(lostReturn), boxIssued: joinParts(boxIssued), balanceCount: entry.balanceCount,
      balance: `${entry.balanceCount}${entry.balanceDetail ? ` (${entry.balanceDetail})` : ''}`, balanceDetail: entry.balanceDetail};
  });
}

export interface BoxHoldingInput {
  legacyId?: string;
  type: string;
  condition: string;
  count: number;
}

export interface BoxHistoryRow {
  date: string;
  returned: string;
  customerIssued: string;
  customerReturned: string;
  lostReturn: string;
  boxIssued: string;
  balanceCount: number | null;
  balance: string;
  balanceDetail: string;
}

type HoldingMap = Map<string, number>;

function holdingKey(type: string, condition: string): string {
  return `${type}\u0000${condition}`;
}

function holdingLabel(key: string): string {
  return key.split('\u0000').join(' ');
}

function holdingDetails(map: HoldingMap): string {
  const parts = [...map.entries()].filter(([, count]) => count > 0).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, count]) => `${holdingLabel(key)} ${count}`);
  return parts.join(' | ');
}

function adjust(map: HoldingMap, type: string, condition: string, delta: number): void {
  const key = holdingKey(type, condition);
  const next = (map.get(key) ?? 0) + delta;
  if (next === 0) map.delete(key);
  else map.set(key, Math.max(0, next));
}

function applyMove(holding: HoldingMap, move: BoxMoveInput, reverse: boolean): void {
  const action = String(move.action ?? '').toLowerCase();
  const customer = !!move.customerLegacyId;
  const changes = move.changes ?? [];
  const fromCondition = (change: BoxMoveChangeInput): Record<string, unknown> | null =>
    change.from && typeof change.from === 'object' && !Array.isArray(change.from) ? change.from : null;
  for (const change of changes) {
    const type = change.type || 'Box';
    const condition = change.condition || 'Fresh';
    const count = Number(change.count) || 0;
    if (action === 'purchase' || action === 'order' || count <= 0) continue;
    if (action === 'issue' && !customer) {
      adjust(holding, type, condition, reverse ? -count : count);
      continue;
    }
    if (action === 'issue' && customer) {
      adjust(holding, type, condition, reverse ? count : -count);
      continue;
    }
    if (action === 'return' && customer) {
      adjust(holding, type, condition, reverse ? -count : count);
      continue;
    }
    if (action === 'return' && !customer) {
      const from = fromCondition(change);
      if (from && Object.keys(from).length) {
        for (const [priorCondition, rawCount] of Object.entries(from)) {
          const priorCount = Number(rawCount) || 0;
          if (priorCount > 0) adjust(holding, type, priorCondition, reverse ? priorCount : -priorCount);
        }
      } else {
        adjust(holding, type, condition, reverse ? count : -count);
      }
      continue;
    }
    // A return to office removes the box from the profile's holding
    // entirely; the returned condition is informative, not a new holding.
    // A customer return adds the condition back to the profile's holding.
    if (action === 'lost return' || action === 'lost returned') {
      adjust(holding, type, condition, reverse ? -count : count);
    }
  }
}

function unitSummary(rawJson: string | undefined, fallbackCount: number): string {
  if (!rawJson) return `Serialized (${fallbackCount})`;
  try {
    const parsed = JSON.parse(rawJson);
    const unitChanges = Array.isArray(parsed?.unitChanges) ? parsed.unitChanges : [];
    if (!unitChanges.length) return `Serialized (${fallbackCount})`;
    const labels = unitChanges.map((change: Record<string, unknown>) => {
      const after = change?.after && typeof change.after === 'object' ? change.after as Record<string, unknown> : {};
      const before = change?.before && typeof change.before === 'object' ? change.before as Record<string, unknown> : {};
      const explicit = [after.serial, after.number, after.boxNo, after.label].find(value => value != null && value !== '');
      const type = [after.type].find(value => value != null && value !== '');
      const condition = after.condition ? String(after.condition) : '';
      const transition = condition && before.condition && before.condition !== after.condition ? ` from ${before.condition}` : '';
      const uid = [after.uid].find(value => value != null && value !== '');
      return explicit ? `${explicit}${type ? ` (${type}${condition ? `, ${condition}${transition}` : ''})` : condition ? ` (${condition}${transition})` : ''}` : uid ? String(uid) : '';
    }).filter(Boolean);
    const count = labels.length || unitChanges.length;
    if (!labels.length) return `Serialized (${count})`;
    return labels.length <= 8 ? labels.join(', ') : `${labels.slice(0, 8).join(', ')} +${labels.length - 8} more`;
  } catch {
    return `Serialized (${fallbackCount})`;
  }
}

export function describeBoxMove(move: BoxMoveInput): string {
  const changes = move.changes ?? [];
  const total = changes.reduce((sum, change) => sum + (Number(change.count) || 0), 0);
  if (move.hasUnitChanges) return unitSummary(move.rawJson, total);
  if (!changes.length) return `No Serial (${total || 1})`;
  if (total > 0 && changes.length > 0) return `No Serial (${total})`;
  return 'No Serial (1)';
}

function moveChangeDetail(move: BoxMoveInput): string {
  if (move.hasUnitChanges) return describeBoxMove(move);
  const details = (move.changes ?? []).map(change => `${change.type || 'Box'} ${change.condition || ''} x${change.count}`.trim());
  return details.length ? `${describeBoxMove(move)} - ${details.join(' | ')}` : describeBoxMove(move);
}

function joinParts(values: string[]): string {
  return values.filter(Boolean).join(' | ');
}

export function buildBoxHistoryRows(
  profileLegacyId: string,
  moves: BoxMoveInput[],
  holdings: BoxHoldingInput[],
): BoxHistoryRow[] {
  const relevant = moves.filter(move => String(move.profileLegacyId ?? '') === String(profileLegacyId)
      && ['issue', 'return', 'lost return', 'lost returned'].includes(String(move.action ?? '').toLowerCase())
      && !!move.date)
    .sort((a, b) => a.date.localeCompare(b.date) || moveOrder(a).localeCompare(moveOrder(b))
      || String(a._id ?? a.legacyId).localeCompare(String(b._id ?? b.legacyId)));
  const finalHolding: HoldingMap = new Map();
  for (const holding of holdings) {
    const key = holdingKey(holding.type || 'Box', holding.condition || 'Fresh');
    finalHolding.set(key, (finalHolding.get(key) ?? 0) + (Number(holding.count) || 0));
  }
  const initial: HoldingMap = new Map(finalHolding);
  for (const move of [...relevant].reverse()) applyMove(initial, move, true);
  const byDate = new Map<string, {moves: BoxMoveInput[]; balanceCount: number; balanceDetail: string}>();
  const running: HoldingMap = new Map(initial);
  for (const move of relevant) {
    applyMove(running, move, false);
    const total = [...running.values()].reduce((sum, count) => sum + count, 0);
    const detail = holdingDetails(running);
    const existing = byDate.get(move.date);
    if (existing) existing.moves.push(move);
    else byDate.set(move.date, {moves: [move], balanceCount: total, balanceDetail: detail});
    const entry = byDate.get(move.date)!;
    entry.balanceCount = total;
    entry.balanceDetail = detail;
  }
  return [...byDate.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, entry]) => {
    const returned: string[] = [];
    const customerIssued: string[] = [];
    const customerReturned: string[] = [];
    const lostReturn: string[] = [];
    const boxIssued: string[] = [];
    for (const move of entry.moves) {
      const action = String(move.action ?? '').toLowerCase();
      const customer = !!move.customerLegacyId;
      const detail = moveChangeDetail(move);
      if (action === 'return' && customer) customerReturned.push(detail);
      else if (action === 'return') returned.push(detail);
      else if (action === 'issue' && customer) customerIssued.push(move.customerName ? `${move.customerName}: ${detail}` : detail);
      else if (action === 'issue') boxIssued.push(detail);
      else if (action === 'lost return' || action === 'lost returned') lostReturn.push(detail);
    }
    const balanceDetail = entry.balanceDetail;
    return {
      date,
      returned: joinParts(returned),
      customerIssued: joinParts(customerIssued),
      customerReturned: joinParts(customerReturned),
      lostReturn: joinParts(lostReturn),
      boxIssued: joinParts(boxIssued),
      balanceCount: entry.balanceCount,
      balance: `${entry.balanceCount}${balanceDetail ? ` (${balanceDetail})` : ''}`,
      balanceDetail,
    };
  });
}
