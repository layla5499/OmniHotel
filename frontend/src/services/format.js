// Date + money helpers. Dates are ISO 'YYYY-MM-DD' strings. "Today" and timestamps follow the HOTEL's time zone
// (sent by the API), not the browser's, so the UI and the server agree on arrival/departure dates.
// Money is handled as integer minor units (cents) to avoid floating-point errors.

const pad = (n) => String(n).padStart(2, '0');

export function toISO(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
let hotelTimeZone; // e.g. 'Africa/Nairobi'; undefined → browser time zone
let todayFmt = null;
export function setTimeZone(tz) {
  try {
    todayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    hotelTimeZone = tz;
    dtFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz });
  } catch {
    todayFmt = null; // unknown zone: fall back to the browser's
  }
}
export const getTimeZone = () => hotelTimeZone;
export function todayISO() {
  return todayFmt ? todayFmt.format(new Date()) : toISO(new Date());
}
/** Current hour (0–23) in the hotel's time zone. */
export function hotelHour() {
  if (!hotelTimeZone) return new Date().getHours();
  return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: hotelTimeZone }).format(new Date()));
}
/** Calendar day (hotel time zone) of an ISO timestamp. */
export function dayOf(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return todayFmt ? todayFmt.format(d) : toISO(d);
}
export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}
export function diffDays(fromIso, toIso) {
  return Math.round((parseISO(toIso) - parseISO(fromIso)) / 86400000);
}
/** Half-open interval overlap: [aStart, aEnd) ∩ [bStart, bEnd) ≠ ∅ */
export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}
export function isValidISO(iso) {
  return typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(parseISO(iso).getTime());
}
export function eachDay(fromIso, toIsoExclusive) {
  const out = [];
  for (let d = fromIso; d < toIsoExclusive; d = addDays(d, 1)) out.push(d);
  return out;
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' });
let dtFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const dowFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });

export const fmtDate = (iso) => (iso ? dateFmt.format(parseISO(iso)) : '—');
export const fmtShort = (iso) => (iso ? shortFmt.format(parseISO(iso)) : '—');
export const fmtDow = (iso) => dowFmt.format(parseISO(iso));
export const fmtDateTime = (ts) => (ts ? dtFmt.format(new Date(ts)) : '—');

export function fmtMoney(cents, currency = 'KES') {
  const n = Number(cents || 0) / 100;
  return `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function fmtMoneyShort(cents, currency = 'KES') {
  const n = Number(cents || 0) / 100;
  if (Math.abs(n) >= 1_000_000) return `${currency} ${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `${currency} ${(n / 1000).toFixed(1)}K`;
  return fmtMoney(cents, currency);
}
/** Parse a user-entered amount like "1,250.50" into integer cents; returns NaN if invalid. */
export function toCents(value) {
  const s = String(value ?? '').replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
export const centsToInput = (cents) => (Number(cents || 0) / 100).toFixed(2);

/** Percentage of integer cents using integer math (rounded half up). */
export function pctOf(cents, pct) {
  return Math.round((cents * pct) / 100);
}

export const fmtPct = (v) => `${(Number.isFinite(v) ? v : 0).toFixed(1)}%`;
export const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const initials = (name) =>
  String(name || '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
