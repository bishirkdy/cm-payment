export type SlrScheduleType = 'Day' | 'Week' | 'Month' | 'Year';
export const slrScheduleTypes: SlrScheduleType[] = ['Day', 'Week', 'Month', 'Year'];

export function validIsoDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseLegacyDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (validIsoDate(text)) return text;
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return validIsoDate(iso) ? iso : null;
}

export function toLegacyDate(iso: string): string {
  return validIsoDate(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;
}

export function todayIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function localTime(value: unknown): string {
  if (typeof value === 'string' && /^\d{2}:\d{2}(?::\d{2})?$/.test(value)) return value;
  const date = value instanceof Date ? value : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}).format(date);
}

export function addDays(dateIso: string, days: number): string {
  if (!validIsoDate(dateIso)) throw new Error('Invalid date');
  const [year, month, day] = dateIso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/** Mirrors the legacy slrNext calendar arithmetic (Month/Year clamp day). */
export function addSchedule(dateIso: string, n: number, type: SlrScheduleType): string {
  if (!validIsoDate(dateIso)) throw new Error('Invalid date');
  if (!Number.isInteger(n) || n <= 0) throw new Error('Invalid schedule interval');
  const [year, month, day] = dateIso.split('-').map(Number);
  if (type === 'Month' || type === 'Year') {
    const totalMonths = (year * 12 + (month - 1)) + n * (type === 'Year' ? 12 : 1);
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay))).toISOString().slice(0, 10);
  }
  return addDays(dateIso, n * (type === 'Week' ? 7 : 1));
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}
