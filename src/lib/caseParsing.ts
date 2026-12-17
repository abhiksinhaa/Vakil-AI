import { CASE_TYPES } from '../data/caseTypes';
import { getIstDateKey } from './plans';

export type HearingBucket = 'Overdue' | 'Today' | 'Tomorrow' | 'This week' | 'Later';

export const HEARING_BUCKETS: HearingBucket[] = [
  'Overdue',
  'Today',
  'Tomorrow',
  'This week',
  'Later',
];

export interface ParsedCaseReference {
  caseTypeCode: string | null;
  caseNumber: string;
  caseYear: string;
}

const KNOWN_CODES_BY_LENGTH = [...CASE_TYPES]
  .filter((item) => item.code !== 'OTHER')
  .sort((a, b) => b.code.length - a.code.length);

function normalizeCodeToken(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/**
 * Splits a combined Indian court case reference (such as "CS 531/2026" or
 * "WP(C) 1024/2025") into caseTypeCode, caseNumber, and 4-digit caseYear.
 */
export function parseCaseReference(input: string): ParsedCaseReference {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return { caseTypeCode: null, caseNumber: '', caseYear: '' };
  }

  let remainder = trimmed;
  let caseTypeCode: string | null = null;

  // Match an explicit known case type prefix first (handles underscores, parentheses, slashes like WP(C)).
  const prefixMatch = remainder.match(/^([A-Za-z][A-Za-z0-9_()/. -]{0,24}?)\s+(?=\d)/);
  if (prefixMatch) {
    const rawPrefix = prefixMatch[1].trim();
    const normalizedPrefix = normalizeCodeToken(rawPrefix);
    const matchedOption = KNOWN_CODES_BY_LENGTH.find(
      (item) =>
        item.code.toLowerCase() === rawPrefix.toLowerCase() ||
        normalizeCodeToken(item.code) === normalizedPrefix,
    );
    caseTypeCode = matchedOption ? matchedOption.code : rawPrefix;
    remainder = remainder.slice(prefixMatch[0].length).trim();
  }

  // Extract trailing 4-digit year separated by / or - or whitespace (e.g. "531/2026" or "531 of 2026").
  const yearMatch = remainder.match(/^(.+?)\s*(?:\/|-|\bof\b)\s*(\d{4})$/i);
  if (yearMatch) {
    return {
      caseTypeCode,
      caseNumber: yearMatch[1].trim(),
      caseYear: yearMatch[2],
    };
  }

  return {
    caseTypeCode,
    caseNumber: remainder,
    caseYear: '',
  };
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const utc = Date.UTC(year, month - 1, day + days);
  const next = new Date(utc);
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, '0');
  const d = String(next.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function classifyHearingBucket(
  hearingDate: string,
  now = new Date(),
): HearingBucket {
  const todayKey = getIstDateKey(now);
  if (hearingDate < todayKey) return 'Overdue';
  if (hearingDate === todayKey) return 'Today';

  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  if (hearingDate === tomorrowKey) return 'Tomorrow';

  const weekEndKey = addDaysToDateKey(todayKey, 7);
  if (hearingDate <= weekEndKey) return 'This week';

  return 'Later';
}

export function groupHearingsByIstDate<T extends { hearing_date: string }>(
  items: T[],
  now = new Date(),
): Record<HearingBucket, T[]> {
  const grouped: Record<HearingBucket, T[]> = {
    Overdue: [],
    Today: [],
    Tomorrow: [],
    'This week': [],
    Later: [],
  };

  for (const item of items) {
    if (!item.hearing_date) continue;
    const bucket = classifyHearingBucket(item.hearing_date, now);
    grouped[bucket].push(item);
  }

  return grouped;
}

export function formatIstDateLabel(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return date.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTime12h(timeStr?: string | null): string | null {
  if (!timeStr) return null;
  const match = timeStr.match(/^(\d{2}):(\d{2})/);
  if (!match) return timeStr;
  const hour = Number(match[1]);
  const minute = match[2];
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return timeStr;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${minute} ${suffix} IST`;
}
