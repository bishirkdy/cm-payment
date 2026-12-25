import {minorUnits} from './transform.js';

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => value == null ? '' : String(value).trim();
const positive = (value: unknown, context: string): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 50000) throw Error(`Invalid Box count: ${context}`);
  return n;
};
const CONDITIONS = ['Fresh', 'Used', 'Damaged'] as const;

export const PART05_COLLECTIONS = {
  boxUnits: 'boxunits', boxOrders: 'boxorders', boxTypes: 'boxtypes', boxInventoryConfigs: 'boxinventoryconfigs',
} as const;

/** Reproduces the legacy serial fresh start and first-load unit conversion without
 * assigning unverified historical serial numbers to aggregate balances. */
export function normalizePart05State(state: Raw) {
  const original = object(state.boxManagement);
  const fresh = original.serialFreshStartVersion === 1;
  const management = fresh ? original : {...original, types: [], stock: {}, hold: {}, moves: [], orders: [], boxSerialTypes: [], serials: [], units: []};
  const orders = array(management.orders).map((value, index) => {
    const order = object(value);
    const legacyId = text(order.id) || `BPO_${index + 1}`;
    const items = array(order.items).map((raw, j) => {
      const item = object(raw);
      const count = positive(item.count, `${legacyId} item ${j}`);
      if (!count) throw Error(`Box Order ${legacyId} has a zero-count item`);
      const ratePaise = minorUnits(item.rate ?? 0);
      if (ratePaise < 0) throw Error(`Box Order ${legacyId} has a negative rate`);
      return {type: text(item.type), count, ratePaise, serialPrefix: text(item.serialPrefix),
        serialStart: Number.isSafeInteger(item.serialStart) ? item.serialStart as number : null,
        serialEnd: Number.isSafeInteger(item.serialEnd) ? item.serialEnd as number : null,
        serialWidth: Number.isSafeInteger(item.serialWidth) ? item.serialWidth as number : 1};
    });
    if (!text(order.vendor) || !items.length || items.some(item => !item.type)) throw Error(`Invalid Box Order ${legacyId}`);
    return {legacyId, date: text(order.date), vendor: text(order.vendor), items, originalOrderDate: text(order.originalOrderDate) || text(order.date),
      receivedDate: order.receivedDate ? text(order.receivedDate) : null, receivedAt: order.receivedAt ? new Date(text(order.receivedAt)) : null,
      editHistory: array(order.editHistory), version: 0, rawJson: JSON.stringify(order)};
  });
  const stock = object(management.stock);
  const hold = object(management.hold);
  const customers = array(management.customers).map(object);
  const rawUnits = array(management.units);
  const unverifiedSerialRanges = array(management.unverifiedSerialRanges).slice();
  const units: Raw[] = [];
  const ids = new Set<string>(), serials = new Set<string>();
  const add = (raw: Raw, fallbackId: string, synthetic = false) => {
    const legacyId = text(raw.uid) || fallbackId;
    const serial = text(raw.serial);
    if (!legacyId || ids.has(legacyId)) throw Error(`Duplicate Box unit ID ${legacyId}`);
    if (serial && serials.has(serial)) throw Error(`Duplicate Box serial ${serial}`);
    const location = text(raw.location), condition = text(raw.condition);
    if (!['stock', 'profile', 'customer', 'lost', 'archived'].includes(location) || !CONDITIONS.includes(condition as typeof CONDITIONS[number]))
      throw Error(`Box unit ${legacyId} has invalid location or condition`);
    ids.add(legacyId); if (serial) serials.add(serial);
    units.push({legacyId, type: text(raw.type), ...(serial ? {serial} : {}), boxNo: text(raw.boxNo ?? raw.boxNumber ?? raw.number),
      serialWidth: Number.isSafeInteger(raw.serialWidth) ? raw.serialWidth : 1, condition, location,
      profileLegacyId: text(raw.pid), customerLegacyId: text(raw.cid), receivedDate: text(raw.receivedDate),
      orderLegacyId: text(raw.orderId), lostDate: text(raw.lostDate), lostReturned: raw.lostReturned === true,
      lostReason: text(raw.lostReason), lostReturnDate: text(raw.lostReturnDate), legacySynthetic: synthetic || raw.legacy === true,
      version: 0, rawJson: JSON.stringify(raw)});
  };
  if (management.unitVersion === 1 && Array.isArray(management.units)) {
    rawUnits.forEach((value, index) => add(object(value), `BXU_${index + 1}`));
  } else if (fresh) {
    const allTypes = new Set([...array(management.types).map(text), ...Object.keys(stock),
      ...Object.values(hold).flatMap(value => Object.keys(object(value))), ...customers.flatMap(c => Object.keys(object(c.stock)))]);
    let counter = 0;
    const addCount = (type: string, condition: string, count: unknown, location: string, pid = '', cid = '') => {
      const n = positive(count ?? 0, `${location} ${type} ${condition}`);
      for (let i = 0; i < n; i++) add({uid: `BXU_LEGACY_${++counter}`, type, serial: '', condition, location, pid, cid, legacy: true}, `BXU_LEGACY_${counter}`, true);
    };
    for (const type of allTypes) {
      if (!type) continue;
      const received = orders.filter(order => order.receivedDate).flatMap(order => order.items.filter(item => item.type === type).map(item => ({item, order})));
      const held = Object.values(hold).reduce<number>((total, value) => total + Object.values(object(object(value)[type])).reduce<number>((n, x) => n + (Number(x) || 0), 0), 0)
        + customers.reduce<number>((total, c) => total + Object.values(object(object(c.stock)[type])).reduce<number>((n, x) => n + (Number(x) || 0), 0), 0);
      const aggregate = object(stock[type]);
      const purchased = received.reduce((n, r) => n + r.item.count, 0);
      const moved = array(management.moves).some(value => {
        const move = object(value);
        return move.action !== 'Purchase' && array(move.changes).some(change => object(change).t === type);
      });
      if (!moved && !held && Number(aggregate.Used ?? 0) === 0 && Number(aggregate.Damaged ?? 0) === 0 && Number(aggregate.Fresh ?? 0) === purchased) {
        for (const {item, order} of received) for (let j = 0; j < item.count; j++) {
          const serial = item.serialPrefix && item.serialStart != null ? item.serialPrefix + String(item.serialStart + j).padStart(item.serialWidth, '0') : '';
          add({uid: `BXU_LEGACY_${++counter}`, type, serial, serialWidth: item.serialWidth, condition: 'Fresh', location: 'stock',
            pid: '', cid: '', receivedDate: order.receivedDate, orderId: order.legacyId}, `BXU_LEGACY_${counter}`, true);
        }
      } else {
        for (const {item, order} of received) if (item.serialPrefix && item.serialStart != null && item.serialEnd != null)
          unverifiedSerialRanges.push({type, range: `${item.serialPrefix}${item.serialStart} – ${item.serialPrefix}${item.serialEnd}`, count: item.count, orderId: order.legacyId});
        for (const condition of CONDITIONS) {
          addCount(type, condition, aggregate[condition], 'stock');
          for (const [pid, values] of Object.entries(hold)) addCount(type, condition, object(object(values)[type])[condition], 'profile', pid);
          for (const customer of customers) addCount(type, condition, object(object(customer.stock)[type])[condition], 'customer', text(customer.pid), text(customer.id));
        }
      }
    }
  }
  const types = [...new Set([...array(management.types).map(text), ...units.map(unit => text(unit.type)), ...orders.flatMap(order => order.items.map(item => item.type))])].filter(Boolean);
  const configurations = array(management.boxSerialTypes).map(object);
  const boxTypes = types.map(name => {
    const conf = configurations.find(item => text(item.type) === name);
    return {name, serialPrefix: text(conf?.prefix), serialStart: Number.isSafeInteger(conf?.start) ? conf!.start : null,
      serialWidth: Number.isSafeInteger(conf?.width) ? conf!.width : 1, nextSerial: Number.isSafeInteger(conf?.next) ? conf!.next : null,
      rawJson: JSON.stringify(conf ?? {type: name})};
  });
  const vendors = [...new Set([...array(management.vendors).map(text), ...orders.map(order => order.vendor)])].filter(Boolean);
  return {boxUnits: units, boxOrders: orders, boxTypes,
    boxInventoryConfigs: [{_id: 'primary', vendors, unverifiedSerialRanges, serialFreshStartVersion: 1, unitVersion: 1}]};
}
