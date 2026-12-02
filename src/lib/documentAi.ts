import { stripMarkdown } from './stripMarkdown';
import { MIN_EXTRACTED_DOCUMENT_CHARACTERS } from './documentAiConfig';

export const DISCLAIMER = 'Drafting assistant. Advocate review required.';
export const UNREADABLE_PDF_ERROR =
  'This PDF contains no readable text. Scanned or image-only PDFs require OCR.';

export function prepareExtractedPdfText(rawText: string): { text: string; error: string | null } {
  const text = String(rawText ?? '')
    .replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, '')
    .trim();
  const realCharacterCount = text.replace(/\s/g, '').length;
  return realCharacterCount < MIN_EXTRACTED_DOCUMENT_CHARACTERS
    ? { text: '', error: UNREADABLE_PDF_ERROR }
    : { text, error: null };
}

export function sanitizePlainText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return stripMarkdown(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

export function sanitizeStrings<T>(value: T): T {
  if (typeof value === 'string') return sanitizePlainText(value) as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeStrings(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, sanitizeStrings(item)]),
    ) as T;
  }
  return value;
}

export function parseJsonObject(text: string): Record<string, unknown> {
  const cleaned = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error('Gemini returned invalid JSON');
  }
  return sanitizeStrings(parsed);
}

export function applyTargetedPatches(
  originalText: string,
  patches: Array<{ id: string; original_text: string; replacement_text: string }>,
) {
  let output = originalText;
  const skipped: Array<{ id: string; reason: string }> = [];
  const accepted: Array<{ id: string; originalText: string; replacementText: string }> = [];

  for (const patch of patches) {
    const needle = patch.original_text;
    if (!needle) {
      skipped.push({ id: patch.id, reason: 'Empty original_text.' });
      continue;
    }
    const first = output.indexOf(needle);
    if (first === -1) {
      skipped.push({ id: patch.id, reason: 'original_text was not found.' });
      continue;
    }
    if (output.indexOf(needle, first + 1) !== -1) {
      skipped.push({ id: patch.id, reason: 'original_text matched more than once.' });
      continue;
    }
    output = `${output.slice(0, first)}${patch.replacement_text}${output.slice(first + needle.length)}`;
    accepted.push({ id: patch.id, originalText: needle, replacementText: patch.replacement_text });
  }

  return { output, accepted, skipped };
}
