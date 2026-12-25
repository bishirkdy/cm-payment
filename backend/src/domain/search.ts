import {Book, DigitalBook, Profile} from '../models.js';
import {profileSubData} from './profileSections.js';
import {departmentForProfile, type LeanDoc} from '../part02/views.js';
import type {Capability} from '../permissions/policy.js';

type SearchKind = 'location' | 'book' | 'leaf' | 'digital';

function norm(value: unknown): string {
  return String(value ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\bcalicut\b/g, 'kozhikode').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}
function bookNorm(value: unknown): string { return norm(value).replace(/\s+/g, '').replace(/^0+(?=\d)/, ''); }
function leafNum(value: unknown): number | null { const m = String(value ?? '').trim().match(/^\d+$/); return m ? Number(m[0]) : null; }

export async function searchRecords(kind: SearchKind, query: string, policy: {isAdmin: boolean; can: (nodeId: Capability, operation: 'view' | 'operate', record?: {profileId?: string; departmentId?: string}) => boolean}, limit = 100) {
  const q = String(query ?? '').trim();
  if (!q) return {kind, query: q, results: []};
  const profiles = await Profile.find({}).lean() as LeanDoc[];
  const profileByLegacy = new Map(profiles.map(p => [String(p.legacyId ?? ''), p]));
  const departmentCache = new Map<string, {id: string; name: string; category: string} | null>();
  async function dep(profile: LeanDoc) {
    const key = String(profile._id);
    if (!departmentCache.has(key)) departmentCache.set(key, await departmentForProfile(profile));
    return departmentCache.get(key) ?? null;
  }
  function visibleProfile(profile: LeanDoc, departmentId: string | null) {
    return policy.can('search', 'view', {profileId: profile.legacyId ?? String(profile._id), departmentId: departmentId ?? undefined});
  }
  const results: Array<Record<string, unknown>> = [];

  if (kind === 'location') {
    const needle = norm(q);
    for (const profile of profiles) {
      const department = await dep(profile);
      if (!visibleProfile(profile, department?.id ?? null)) continue;
      const sub = profileSubData(profile);
      const work = (sub.work && typeof sub.work === 'object') ? sub.work as Record<string, unknown> : {};
      const fields = ['workCountry', 'workState', 'workDistrict', 'workLocalBodyType', 'workLocalBody', 'workPinNumber', 'workWardOrDivision', 'workArea'] as const;
      for (const field of fields) {
        const values = String(work[field] ?? '').split(',').map(v => v.trim()).filter(Boolean);
        for (const value of values) {
          if (norm(value).includes(needle)) {
            results.push({type: 'location', field, matchedValue: value, profile: {name: profile.name, status: profile.status, legacyDepartmentLabel: profile.legacyDepartmentLabel ?? null, department: department?.name ?? null}});
          }
        }
      }
      if (results.length >= limit) break;
    }
    return {kind, query: q, results: results.slice(0, limit)};
  }

  if (kind === 'book' || kind === 'leaf') {
    const books = await Book.find({status: {$regex: /^(issued|partial)$/i}}).lean() as LeanDoc[];
    const n = bookNorm(q);
    const leaf = leafNum(q);
    for (const book of books) {
      let raw: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(String(book.rawJson ?? '{}'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
      } catch { /* A damaged legacy row cannot take down the entire search. */ }
      const number = String(book.bookNo ?? raw.number ?? raw.no ?? '');
      const serial = String(raw.serial ?? raw.serialNo ?? raw.bookSerial ?? '');
      const code = String(raw.code ?? '');
      const ranges = Array.isArray(raw.partialLeafRanges) ? raw.partialLeafRanges : (Array.isArray(raw.ranges) ? raw.ranges : (Array.isArray(raw.leafRanges) ? raw.leafRanges : []));
      const rangeText = String(raw.leafRange ?? '');
      const rangeMatch = rangeText.match(/(\d+)\s*[-–]\s*(\d+)/);
      let match = false;
      if (kind === 'book') match = !!n && [number, serial, code, `${serial}${number}`].some(v => bookNorm(v) === n || (!!bookNorm(v) && bookNorm(v).includes(n)));
      else {
        match = leaf !== null && ((rangeMatch ? leaf >= +rangeMatch[1] && leaf <= +rangeMatch[2] : false) || ranges.some((r: any) => leaf >= Number(r.start ?? r.from) && leaf <= Number(r.end ?? r.to)));
      }
      if (!match) continue;
      const owner = book.issuedToLegacyId ? profileByLegacy.get(String(book.issuedToLegacyId)) : undefined;
      const department = owner ? await dep(owner) : null;
      if (owner && !visibleProfile(owner, department?.id ?? null)) continue;
      if (!owner && !policy.isAdmin) continue;
      results.push({type: 'physical-book', book: {bookNo: number, type: String(book.type ?? raw.type ?? ''), serial, leafRange: rangeMatchOrRaw(raw, rangeText, ranges), status: book.status ?? ''}, owner: owner ? {name: owner.name, status: owner.status, department: department?.name ?? null} : null});
      if (results.length >= limit) break;
    }
    return {kind, query: q, results};
  }

  if (kind === 'digital') {
    const n = bookNorm(q);
    const leaf = leafNum(q);
    const digital = await DigitalBook.find({}).lean() as LeanDoc[];
    for (const book of digital) {
      const bookNo = String(book.bookNo ?? '');
      const type = String(book.type ?? '');
      const isLeaf = leaf !== null && book.firstLeaf != null && book.lastLeaf != null && leaf >= Number(book.firstLeaf) && leaf <= Number(book.lastLeaf);
      const isBook = !!n && (bookNorm(bookNo).includes(n) || norm(type).includes(norm(q)));
      if (!isLeaf && !isBook) continue;
      const owner = book.profileLegacyId ? profileByLegacy.get(String(book.profileLegacyId)) : undefined;
      const department = owner ? await dep(owner) : null;
      if (owner && !visibleProfile(owner, department?.id ?? null)) continue;
      if (!owner && !policy.isAdmin) continue;
      results.push({type: 'digital-book', book: {bookNo, type, firstLeaf: book.firstLeaf ?? null, lastLeaf: book.lastLeaf ?? null, status: book.status ?? ''}, owner: owner ? {name: owner.name, status: owner.status, department: department?.name ?? null} : null});
      if (results.length >= limit) break;
    }
    return {kind, query: q, results};
  }

  return {kind, query: q, results: []};
}

function rangeMatchOrRaw(raw: any, rangeText: string, ranges: any[]): string {
  if (rangeText) return rangeText;
  if (Array.isArray(ranges) && ranges.length) return ranges.map((r: any) => `${r.start ?? r.from}-${r.end ?? r.to}`).join(', ');
  return String(raw.collectedLeaves ? '' : '');
}
