import {BookTypeIssueBalance} from '../models.js';
import {BookIssueError} from './bookIssues.js';

export function normalizeBookType(type: unknown) {
  return String(type ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}
export function bookTypeLabel(type: unknown) {
  return String(type ?? '').trim() || 'Book';
}
export async function ensureOtherIssueAllowed(profileLegacyId: string, issueDate: string, items: Array<{type: string; number?: string; bookLegacyId: string}>, session: any) {
  const byType = new Map<string, {type: string; count: number; numbers: string[]}>();
  for (const item of items) {
    const normalized = normalizeBookType(item.type);
    const key = normalized || '__missing__';
    const row = byType.get(key) ?? {type: bookTypeLabel(item.type), count: 0, numbers: []};
    row.count++; row.numbers.push(item.number || item.bookLegacyId);
    byType.set(key, row);
  }
  for (const [normalized, row] of byType) {
    if (!normalized || normalized === '__missing__') throw new BookIssueError('BOOK_TYPE_REQUIRED', 'Book Type is required for Other Department Issue.');
    const balance = await BookTypeIssueBalance.findOne({profileLegacyId, normalizedBookType: normalized}).session(session).lean();
    if (!balance || !balance.initialIssued) continue; // initial issue allowed
    if (row.count > Number(balance.replacementBalance ?? 0)) {
      throw new BookIssueError('REPLACEMENT_BALANCE_EXCEEDED', `Replacement quantity exceeds available ${row.type} replacement credit. Requested ${row.count}, available ${Number(balance.replacementBalance ?? 0)}.`, {bookType: row.type, requested: row.count, available: Number(balance.replacementBalance ?? 0)});
    }
  }
}
export async function applyOtherIssue(profileLegacyId: string, issueDate: string, items: Array<{type: string; number?: string; bookLegacyId: string}>, session: any) {
  const byType = new Map<string, {type: string; normalized: string; count: number}>();
  for (const item of items) {
    const normalized = normalizeBookType(item.type);
    if (!normalized) throw new BookIssueError('BOOK_TYPE_REQUIRED', 'Book Type is required for Other Department Issue.');
    const row = byType.get(normalized) ?? {type: bookTypeLabel(item.type), normalized, count: 0};
    row.count++; byType.set(normalized, row);
  }
  for (const row of byType.values()) {
    const existing = await BookTypeIssueBalance.findOne({profileLegacyId, normalizedBookType: row.normalized}).session(session);
    if (!existing) {
      await BookTypeIssueBalance.create([{profileLegacyId, bookType: row.type, normalizedBookType: row.normalized, initialIssued: true,
        initialIssueQty: row.count, initialIssueDate: issueDate, issuedCount: row.count, returnedCount: 0, replacementBalance: 0, version: 0}], {session});
      continue;
    }
    if (!existing.initialIssued) {
      const updated = await BookTypeIssueBalance.updateOne({_id: existing._id, version: existing.version},
        {$set: {initialIssued: true, initialIssueQty: row.count, initialIssueDate: issueDate, bookType: row.type}, $inc: {issuedCount: row.count, version: 1}}, {session});
      if (!updated.modifiedCount) throw new BookIssueError('CONCURRENT_UPDATE', 'Book Type balance changed during Issue. Reload and retry.');
      continue;
    }
    if (row.count > Number(existing.replacementBalance ?? 0)) {
      throw new BookIssueError('REPLACEMENT_BALANCE_EXCEEDED', `Replacement quantity exceeds available ${existing.bookType || row.type} replacement credit. Requested ${row.count}, available ${Number(existing.replacementBalance ?? 0)}.`, {bookType: existing.bookType || row.type, requested: row.count, available: Number(existing.replacementBalance ?? 0)});
    }
    const updated = await BookTypeIssueBalance.updateOne({_id: existing._id, version: existing.version, replacementBalance: {$gte: row.count}},
      {$inc: {replacementBalance: -row.count, issuedCount: row.count, version: 1}, $set: {bookType: existing.bookType || row.type}}, {session});
    if (!updated.modifiedCount) throw new BookIssueError('REPLACEMENT_BALANCE_EXCEEDED', `Replacement quantity exceeds available ${existing.bookType || row.type} replacement credit.`);
  }
}
export async function applyOtherReturn(profileLegacyId: string, items: Array<{type: string; bookLegacyId: string; itemKey?: string}>, session: any) {
  const byType = new Map<string, {type: string; normalized: string; count: number}>();
  for (const item of items) {
    const normalized = normalizeBookType(item.type);
    if (!normalized) continue;
    const row = byType.get(normalized) ?? {type: bookTypeLabel(item.type), normalized, count: 0};
    row.count++; byType.set(normalized, row);
  }
  for (const row of byType.values()) {
    const existing = await BookTypeIssueBalance.findOne({profileLegacyId, normalizedBookType: row.normalized}).session(session);
    if (!existing) {
      await BookTypeIssueBalance.create([{profileLegacyId, bookType: row.type, normalizedBookType: row.normalized, initialIssued: false,
        initialIssueQty: 0, initialIssueDate: null, issuedCount: 0, returnedCount: row.count, replacementBalance: row.count, version: 0}], {session});
      continue;
    }
    const updated = await BookTypeIssueBalance.updateOne({_id: existing._id, version: existing.version},
      {$inc: {returnedCount: row.count, replacementBalance: row.count, version: 1}, $set: {bookType: existing.bookType || row.type}}, {session});
    if (!updated.modifiedCount) throw new BookIssueError('CONCURRENT_UPDATE', 'Book Type balance changed during Return. Reload and retry.');
  }
}
