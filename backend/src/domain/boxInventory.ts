export type BoxCondition = 'Fresh' | 'Used' | 'Damaged';
export type BoxLocation = 'stock' | 'profile' | 'customer' | 'lost' | 'archived';
export type BoxMovement = 'profileIssue' | 'profileReturn' | 'customerIssue' | 'customerReturn';

export interface BoxUnitState {
  legacyId: string;
  type: string;
  serial?: string;
  boxNo?: string;
  condition: BoxCondition;
  location: BoxLocation;
  profileLegacyId: string;
  customerLegacyId: string;
  lostDate?: string;
  lostReturned?: boolean;
  lostReason?: string;
  lostReturnDate?: string;
}

export class BoxInventoryError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 409) {super(message);}
}

export function pendingLost(unit: BoxUnitState): boolean {
  return unit.location === 'lost' && !unit.lostReturned && !!unit.customerLegacyId;
}

export function boxStatus(unit: BoxUnitState): string {
  if (unit.location === 'stock') return 'Non Issued';
  if (unit.location === 'profile') return 'Profile Issued';
  if (unit.location === 'customer') return 'Customer Issued';
  if (unit.location === 'lost') return unit.lostReturned ? 'Lost Returned' : 'Lost';
  return 'Archived';
}

export function inProfileStock(unit: BoxUnitState, profileLegacyId: string): boolean {
  return unit.location === 'profile' && unit.profileLegacyId === profileLegacyId;
}

export function holdsCustomer(unit: BoxUnitState, customerLegacyId: string): boolean {
  return unit.location === 'customer' && unit.customerLegacyId === customerLegacyId;
}

/** A single physical unit has exactly one location. These transitions never
 * consult Physical Book issue/return rules or transfer a Customer's ownership. */
export function moveBoxUnit(unit: BoxUnitState, mode: BoxMovement, profileId: string, date: string,
  customer?: {legacyId: string; ownerProfileLegacyId: string}, condition?: BoxCondition | 'Lost', reason = ''): BoxUnitState {
  const after = {...unit};
  if (mode === 'profileIssue') {
    if (unit.location !== 'stock') throw new BoxInventoryError('BOX_NOT_AVAILABLE', 'Select a Box in administrative stock.');
    after.location = 'profile'; after.profileLegacyId = profileId; after.customerLegacyId = '';
  } else if (mode === 'profileReturn') {
    if (!(inProfileStock(unit, profileId) || pendingLost(unit) && unit.profileLegacyId === profileId))
      throw new BoxInventoryError('BOX_WRONG_HOLDER', 'This Box is not held by the returning Profile.');
    if (!condition) throw new BoxInventoryError('BOX_CONDITION_REQUIRED', 'Select a Return condition.', 400);
    if (pendingLost(unit) && condition !== 'Lost') throw new BoxInventoryError('BOX_PENDING_LOST', 'A pending Lost Box must be returned as Lost.');
    if (condition === 'Lost') {
      if (!reason.trim()) throw new BoxInventoryError('LOST_REASON_REQUIRED', 'Enter a Lost Return reason.', 400);
      after.location = 'lost'; after.lostDate ||= date; after.lostReturned = true;
      after.lostReason = reason.trim(); after.lostReturnDate = date;
    } else {
      after.location = 'stock'; after.condition = condition; after.profileLegacyId = ''; after.customerLegacyId = '';
    }
  } else if (mode === 'customerIssue') {
    if (!customer) throw new BoxInventoryError('CUSTOMER_REQUIRED', 'Select a Customer.', 400);
    if (!inProfileStock(unit, profileId)) throw new BoxInventoryError('BOX_NOT_AVAILABLE', 'This Box is not available in the issuing Profile stock.');
    after.location = 'customer'; after.profileLegacyId = customer.ownerProfileLegacyId; after.customerLegacyId = customer.legacyId;
  } else if (mode === 'customerReturn') {
    if (!customer) throw new BoxInventoryError('CUSTOMER_REQUIRED', 'Select a Customer.', 400);
    if (!holdsCustomer(unit, customer.legacyId)) throw new BoxInventoryError('BOX_WRONG_CUSTOMER', 'This Box is not assigned to the selected Customer.');
    if (!condition) throw new BoxInventoryError('BOX_CONDITION_REQUIRED', 'Select a Return condition.', 400);
    after.profileLegacyId = profileId;
    if (condition === 'Lost') {
      after.location = 'lost'; after.lostDate ||= date; after.lostReturned = false; after.customerLegacyId = customer.legacyId;
    } else {
      after.location = 'profile'; after.condition = condition; after.customerLegacyId = '';
    }
  }
  return after;
}

export function stockSummary(units: BoxUnitState[]) {
  const summary: Record<string, Record<string, number>> = {};
  for (const unit of units) {
    if (!summary[unit.type]) summary[unit.type] = {Fresh: 0, Used: 0, Damaged: 0};
    if (!summary[unit.type][unit.condition]) summary[unit.type][unit.condition] = 0;
    summary[unit.type][unit.condition]++;
  }
  return summary;
}

export function matchesBoxSearch(unit: BoxUnitState, query: string): boolean {
  const words = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const serial = String(unit.serial || unit.boxNo || '').toUpperCase();
  const first = words[0]?.match(/^([^\d]*)(\d+)$/);
  const last = words[1]?.match(/^([^\d]*)(\d+)$/);
  const current = serial.match(/^([^\d]*)(\d+)$/);
  if (words.length === 2 && first && last && current && first[1] === last[1] && current[1] === first[1]) {
    const n = Number(current[2]);
    return n >= Math.min(Number(first[2]), Number(last[2])) && n <= Math.max(Number(first[2]), Number(last[2]));
  }
  return words.some(word => serial.includes(word) || unit.type.toUpperCase().includes(word));
}
