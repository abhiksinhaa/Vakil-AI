import { stripMarkdown } from './stripMarkdown';
import { MIN_EXTRACTED_DOCUMENT_CHARACTERS } from './documentAiConfig';

export type IssueSeverity = 'High' | 'Medium' | 'Low';
export type IssueMatchStatus = 'anchored' | 'not_found' | 'ambiguous' | 'overlapping';

export interface AnalyzedIssue {
  id: string;
  original_text: string;
  problem: string;
  suggested_replacement_text: string;
  severity: IssueSeverity;
  start: number | null;
  end: number | null;
  matchStatus: IssueMatchStatus;
  anchored: boolean;
}

export interface SelectedIssueForRegeneration {
  id: string;
  original_text: string;
  problem?: string;
  suggested_replacement_text?: string;
}

export interface DiffLine {
  type: 'unchanged' | 'removed' | 'added';
  text: string;
  lineNumberOriginal?: number;
  lineNumberRevised?: number;
}

export const DISCLAIMER = 'Drafting assistant. Advocate review required.';
export const UNREADABLE_PDF_ERROR =
  'This PDF contains no readable text. Scanned or image-only PDFs require OCR.';

const MAX_DIFF_LINES = 1500;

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

function normalizeSeverity(value: unknown): IssueSeverity {
  return value === 'High' || value === 'Low' ? value : 'Medium';
}

export function locateIssuesInText(
  extractedText: string,
  rawIssues: Array<{
    id?: unknown;
    original_text?: unknown;
    problem?: unknown;
    suggested_replacement_text?: unknown;
    severity?: unknown;
  }>,
): AnalyzedIssue[] {
  const candidates = rawIssues.map((raw, index) => {
    const id = typeof raw.id === 'string' && raw.id.trim() ? sanitizePlainText(raw.id) : `issue-${index + 1}`;
    const original_text = typeof raw.original_text === 'string' ? raw.original_text : '';
    const problem = sanitizePlainText(raw.problem);
    const suggested_replacement_text = sanitizePlainText(raw.suggested_replacement_text);
    const severity = normalizeSeverity(raw.severity);

    if (!original_text.trim()) {
      return {
        index,
        id,
        original_text,
        problem,
        suggested_replacement_text,
        severity,
        start: null as number | null,
        end: null as number | null,
        matchStatus: 'not_found' as IssueMatchStatus,
        anchored: false,
      };
    }

    const first = extractedText.indexOf(original_text);
    if (first === -1) {
      return {
        index,
        id,
        original_text,
        problem,
        suggested_replacement_text,
        severity,
        start: null,
        end: null,
        matchStatus: 'not_found' as IssueMatchStatus,
        anchored: false,
      };
    }

    if (extractedText.indexOf(original_text, first + 1) !== -1) {
      return {
        index,
        id,
        original_text,
        problem,
        suggested_replacement_text,
        severity,
        start: null,
        end: null,
        matchStatus: 'ambiguous' as IssueMatchStatus,
        anchored: false,
      };
    }

    return {
      index,
      id,
      original_text,
      problem,
      suggested_replacement_text,
      severity,
      start: first,
      end: first + original_text.length,
      matchStatus: 'anchored' as IssueMatchStatus,
      anchored: true,
    };
  });

  // Resolve overlapping uniquely matched spans deterministically so underlines & diff guards never overlap.
  const uniqueMatches = candidates
    .filter((item) => item.anchored && item.start !== null && item.end !== null)
    .sort((a, b) => (a.start! - b.start!) || (b.end! - a.end!));

  let occupiedEnd = -1;
  for (const match of uniqueMatches) {
    if (match.start! < occupiedEnd) {
      match.start = null;
      match.end = null;
      match.matchStatus = 'overlapping';
      match.anchored = false;
    } else {
      occupiedEnd = match.end!;
    }
  }

  return candidates.map(({ index: _index, ...issue }) => issue);
}

export function verifyUnchangedPartsPreserved(
  extractedText: string,
  selectedIssues: SelectedIssueForRegeneration[],
  candidateDraft: string,
): { ok: boolean; reason?: string } {
  const source = extractedText.replace(/\r\n/g, '\n');
  const candidate = String(candidateDraft ?? '').replace(/\r\n/g, '\n').trim();
  if (!candidate) {
    return { ok: false, reason: 'Regenerated draft was empty.' };
  }

  if (selectedIssues.length === 0) {
    return { ok: false, reason: 'At least one anchored issue must be selected.' };
  }

  const located = locateIssuesInText(
    source,
    selectedIssues.map((issue) => ({
      id: issue.id,
      original_text: issue.original_text.replace(/\r\n/g, '\n'),
      problem: issue.problem ?? '',
      suggested_replacement_text: issue.suggested_replacement_text ?? '',
      severity: 'Medium',
    })),
  );

  const invalid = located.find((item) => !item.anchored || item.start === null || item.end === null);
  if (invalid) {
    return { ok: false, reason: `Issue ${invalid.id} could not be uniquely matched (${invalid.matchStatus}).` };
  }

  const spans = [...located].sort((a, b) => a.start! - b.start!);
  const segments: Array<{ text: string; isStart: boolean; isEnd: boolean }> = [];

  let prevEnd = 0;
  for (let i = 0; i < spans.length; i++) {
    const rawSeg = source.slice(prevEnd, spans[i].start!).trim();
    if (rawSeg.length > 0) {
      segments.push({ text: rawSeg, isStart: i === 0, isEnd: false });
    }
    prevEnd = spans[i].end!;
  }
  const trailingRaw = source.slice(prevEnd).trim();
  if (trailingRaw.length > 0) {
    segments.push({ text: trailingRaw, isStart: false, isEnd: true });
  }

  const hasLeadUnchanged = source.slice(0, spans[0].start!).trim().length > 0;
  const hasTailUnchanged = trailingRaw.length > 0;

  let cursor = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isFinalTrailingSegment = i === segments.length - 1 && hasTailUnchanged;
    const matchIndex = isFinalTrailingSegment
      ? candidate.lastIndexOf(seg.text)
      : candidate.indexOf(seg.text, cursor);

    if (matchIndex === -1 || matchIndex < cursor) {
      return { ok: false, reason: 'Unselected text in the document was modified.' };
    }

    if (i === 0 && hasLeadUnchanged && candidate.slice(0, matchIndex).trim().length > 0) {
      return { ok: false, reason: 'Unselected text before the first issue was modified.' };
    }

    if (isFinalTrailingSegment && candidate.slice(matchIndex + seg.text.length).trim().length > 0) {
      return { ok: false, reason: 'Unselected text after the last issue was modified.' };
    }

    cursor = matchIndex + seg.text.length;
  }

  return { ok: true };
}

export function stripUiDisclaimerFromText(text: string): string {
  const escaped = DISCLAIMER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text ?? '')
    .replace(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*$`, 'i'), '')
    .trim();
}

export function sanitizeRegeneratedDraftText(text: string, sourceText: string): string {
  // Preserve multi-underscore blank lines (e.g., "____") that literally came from the source PDF.
  const preservedTokens: Array<{ token: string; value: string }> = [];
  let masked = String(text ?? '');
  const sourceUnderscores = Array.from(new Set(sourceText.match(/_{3,}/g) ?? [])).sort(
    (a, b) => b.length - a.length,
  );
  sourceUnderscores.forEach((seq, idx) => {
    const token = `DRAFTBLANKSENTINEL${idx}END`;
    if (masked.includes(seq)) {
      masked = masked.split(seq).join(token);
      preservedTokens.push({ token, value: seq });
    }
  });

  let cleaned = sanitizePlainText(masked);
  for (const entry of preservedTokens) {
    cleaned = cleaned.split(entry.token).join(entry.value);
  }
  return stripUiDisclaimerFromText(cleaned);
}

export function buildRevisedDraftTitle(filename: string | null | undefined): string {
  const base = sanitizePlainText(filename || 'Document').replace(/[\r\n]+/g, ' ').trim() || 'Document';
  const prefix = 'Revised: ';
  const maxBaseLength = 200 - prefix.length;
  return `${prefix}${base.slice(0, maxBaseLength)}`;
}

export function computeLineDiff(originalText: string, revisedText: string): DiffLine[] {
  const a = String(originalText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(revisedText ?? '').replace(/\r\n/g, '\n').split('\n');

  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    // Prefix/suffix greedy fallback keeps memory O(n) on huge documents.
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix++;
    }
    const lines: DiffLine[] = [];
    for (let i = 0; i < prefix; i++) {
      lines.push({ type: 'unchanged', text: a[i], lineNumberOriginal: i + 1, lineNumberRevised: i + 1 });
    }
    for (let i = prefix; i < a.length - suffix; i++) {
      lines.push({ type: 'removed', text: a[i], lineNumberOriginal: i + 1 });
    }
    for (let j = prefix; j < b.length - suffix; j++) {
      lines.push({ type: 'added', text: b[j], lineNumberRevised: j + 1 });
    }
    for (let k = 0; k < suffix; k++) {
      const oi = a.length - suffix + k;
      const ri = b.length - suffix + k;
      lines.push({ type: 'unchanged', text: a[oi], lineNumberOriginal: oi + 1, lineNumberRevised: ri + 1 });
    }
    return lines;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      diff.push({ type: 'unchanged', text: a[i], lineNumberOriginal: i + 1, lineNumberRevised: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'removed', text: a[i], lineNumberOriginal: i + 1 });
      i++;
    } else {
      diff.push({ type: 'added', text: b[j], lineNumberRevised: j + 1 });
      j++;
    }
  }
  while (i < m) {
    diff.push({ type: 'removed', text: a[i], lineNumberOriginal: i + 1 });
    i++;
  }
  while (j < n) {
    diff.push({ type: 'added', text: b[j], lineNumberRevised: j + 1 });
    j++;
  }
  return diff;
}

export function shouldShowRegenerateButton(state: {
  issuesCount: number;
  noIssuesFound: boolean;
  isReviewOpen: boolean;
  hasReviewedOnce: boolean;
}): boolean {
  return (
    !state.noIssuesFound &&
    state.issuesCount > 0 &&
    !state.isReviewOpen &&
    state.hasReviewedOnce
  );
}

export function filterSelectedAnchoredIssues(
  issues: AnalyzedIssue[],
  selectedIds: string[],
): AnalyzedIssue[] {
  return issues.filter((issue) => issue.anchored && selectedIds.includes(issue.id));
}
