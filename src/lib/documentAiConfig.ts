export const DOCUMENT_AI_MODEL =
  process.env.GEMINI_DOCUMENT_MODEL || 'gemini-2.5-flash-lite';

export const MIN_EXTRACTED_DOCUMENT_CHARACTERS = readPositiveInteger(
  process.env.DOCUMENT_AI_MIN_EXTRACTED_CHARS,
  50,
);

function readPositiveInteger(value: string | undefined, fallback: number): number {
  const configured = Number.parseInt(value || '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : fallback;
}

export function documentAiHourlyLimit(): number {
  const configured = Number.parseInt(process.env.DOCUMENT_AI_HOUR_LIMIT || '20', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 20;
}

export function documentAiDailyLimit(): number {
  const configured = Number.parseInt(process.env.DOCUMENT_AI_DAY_LIMIT || '100', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 100;
}
