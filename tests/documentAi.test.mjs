import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  sanitizeStrings,
  sanitizePlainText,
  parseJsonObject,
  applyTargetedPatches,
  prepareExtractedPdfText,
  UNREADABLE_PDF_ERROR,
} = await import('../src/lib/documentAi.ts');
const { documentAiHourlyLimit, documentAiDailyLimit } = await import('../src/lib/documentAiConfig.ts');
const { currentUtcWindows, checkDocumentAiRateLimit } = await import('../src/lib/documentAiRateLimit.ts');
const { MAX_DOCUMENT_UPLOAD_BYTES, DOCUMENT_UPLOAD_SIZE_ERROR } = await import('../src/lib/documentUploadConfig.ts');

test('sanitizer removes markdown symbols without damaging legal text', () => {
  assert.equal(sanitizePlainText('**Clause 12** and __Section 3.2__'), 'Clause 12 and Section 3.2');
  assert.equal(sanitizePlainText('- Keep ₹50,000 and [DATE TO BE CONFIRMED]'), 'Keep ₹50,000 and [DATE TO BE CONFIRMED]');
  assert.equal(sanitizePlainText('`Section 44A`'), 'Section 44A');
});

test('page-marker-only extraction is rejected as unreadable', () => {
  const result = prepareExtractedPdfText('-- 1 of 1 --\n-- 2 of 2 --');
  assert.equal(result.text, '');
  assert.equal(result.error, UNREADABLE_PDF_ERROR);
});

test('JSON parser sanitizes every nested string', () => {
  const result = parseJsonObject(JSON.stringify({
    summary: '**Bad summary**',
    risks: [{ title: '# Risk', explanation: '- Important' }],
  }));
  assert.equal(result.summary, 'Bad summary');
  assert.equal(result.risks[0].title, 'Risk');
  assert.equal(result.risks[0].explanation, 'Important');
});

test('targeted patches apply only exact unique matches', () => {
  const original = 'Opening text.\nThe notice period is 30 days.\nClosing text.';
  const result = applyTargetedPatches(original, [
    { id: 'p1', original_text: '30 days', replacement_text: '15 days' },
  ]);
  assert.equal(result.output, 'Opening text.\nThe notice period is 15 days.\nClosing text.');
  assert.equal(result.accepted.length, 1);
  assert.equal(result.skipped.length, 0);

  const skipped = applyTargetedPatches(original, [
    { id: 'p2', original_text: 'missing', replacement_text: 'new' },
  ]);
  assert.equal(skipped.output, original);
  assert.equal(skipped.skipped[0].reason, 'original_text was not found.');
});

test('duplicate matches are skipped and all unrelated text stays identical', () => {
  const original = 'Same term. Same term. End.';
  const result = applyTargetedPatches(original, [
    { id: 'p1', original_text: 'Same term.', replacement_text: 'Changed term.' },
  ]);
  assert.equal(result.output, original);
  assert.equal(result.skipped[0].reason, 'original_text matched more than once.');
});

test('document AI limits default to 20 per hour and 100 per day', () => {
  const previousHour = process.env.DOCUMENT_AI_HOUR_LIMIT;
  const previousDay = process.env.DOCUMENT_AI_DAY_LIMIT;
  delete process.env.DOCUMENT_AI_HOUR_LIMIT;
  delete process.env.DOCUMENT_AI_DAY_LIMIT;
  assert.equal(documentAiHourlyLimit(), 20);
  assert.equal(documentAiDailyLimit(), 100);
  if (previousHour !== undefined) process.env.DOCUMENT_AI_HOUR_LIMIT = previousHour;
  if (previousDay !== undefined) process.env.DOCUMENT_AI_DAY_LIMIT = previousDay;
});

test('document upload size has a shared 4 MB limit and message', () => {
  assert.equal(MAX_DOCUMENT_UPLOAD_BYTES, 4 * 1024 * 1024);
  assert.equal(DOCUMENT_UPLOAD_SIZE_ERROR, 'PDF must be under 4 MB for now');
});

test('UTC rate-limit windows align to hour and day boundaries', () => {
  const windows = currentUtcWindows(new Date('2026-12-01T10:28:47.383Z'));
  assert.equal(windows.hourStart, '2026-12-01T10:00:00.000Z');
  assert.equal(windows.dayStart, '2026-12-01T00:00:00.000Z');
});

test('missing rate-limit RPC fails open', async () => {
  const result = await checkDocumentAiRateLimit({
    rpc: async () => ({ data: null, error: { message: 'relation document_ai_usage does not exist' } }),
  }, 'user-1', 20, 100);
  assert.equal(result.allowed, true);
});

test('real external PDF parser samples', async (t) => {
  const sampleDir = process.env.SAMPLE_PDF_DIR || 'D:\\sample';
  const samples = [
    { file: 'IN THE GAUHATI HIGH COURT AT GUWAHATI.pdf', label: 'English' },
    { file: 'Name.pdf', label: 'Possible table' },
    { file: 'scanned.pdf', label: 'Scanned' },
    { file: 'मैं.pdf', label: 'Hindi', expectedScript: /[\u0900-\u097F]/ },
    { file: 'আমি.pdf', label: 'Bengali', expectedScript: /[\u0980-\u09FF]/ },
  ];
  if (!fs.existsSync(sampleDir)) {
    t.skip(`${sampleDir} is not present`);
    return;
  }

  const { PDFParse } = await import('pdf-parse');
  for (const sample of samples) {
    const filePath = `${sampleDir}\\${sample.file}`;
    if (!fs.existsSync(filePath)) {
      t.diagnostic(`${sample.file} (${sample.label}): not provided`);
      continue;
    }
    const parser = new PDFParse({ data: fs.readFileSync(filePath) });
    try {
      const info = await parser.getInfo();
      const text = await parser.getText();
      const preparedText = prepareExtractedPdfText(text.text);
      const extracted = preparedText.text;
      const preview = extracted.slice(0, 300);
      const isGarbled = extracted.includes('\uFFFD')
        || Boolean(sample.expectedScript && extracted && !sample.expectedScript.test(extracted));
      const readability = !extracted
        ? 'no readable text'
        : isGarbled
          ? 'possibly garbled'
          : 'readable';
      const userError = preparedText.error || 'none';
      if (sample.label === 'Scanned') {
        assert.equal(preparedText.error, UNREADABLE_PDF_ERROR);
      }
      t.diagnostic(
        `${sample.file} (${sample.label}): pages=${info.total}; readability=${readability}; userError=${userError}\nFirst 300 characters:\n${preview || '[empty extraction]'}`,
      );
    } catch (error) {
      t.diagnostic(`${sample.file} (${sample.label}): extraction failed: ${error?.message || 'Unknown error'}`);
    } finally {
      await parser.destroy();
    }
  }
});
