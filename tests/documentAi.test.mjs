import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return { url: 'data:text/javascript,', shortCircuit: true };
    }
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
  DISCLAIMER,
  sanitizeStrings,
  sanitizePlainText,
  parseJsonObject,
  applyTargetedPatches,
  prepareExtractedPdfText,
  locateIssuesInText,
  verifyUnchangedPartsPreserved,
  computeLineDiff,
  buildRevisedDraftTitle,
  shouldShowRegenerateButton,
  filterSelectedAnchoredIssues,
  stripUiDisclaimerFromText,
  sanitizeRegeneratedDraftText,
  UNREADABLE_PDF_ERROR,
} = await import('../src/lib/documentAi.ts');
const { handleDocumentAiPost, computeDocumentHash } = await import('../src/lib/documentAiHandlers.ts');
const { handleCreateRecord } = await import('../src/lib/firmRecordHandlers.ts');
const { buildDraftEmailSubject, openEmailDraft, openWhatsAppShare } = await import('../src/lib/shareDraft.ts');
const { stripMarkdown } = await import('../src/lib/stripMarkdown.ts');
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

function buildSyntheticPdf(lines) {
  const escapePdfText = (s) =>
    String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const contentLines = lines.length
    ? [
        'BT',
        '/F1 12 Tf',
        '72 720 Td',
        '16 TL',
        ...lines.map((line, i) => (i === 0 ? `(${escapePdfText(line)}) Tj` : `T* (${escapePdfText(line)}) Tj`)),
        'ET',
      ]
    : ['q', 'Q'];
  const stream = contentLines.join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const chunks = [header];
  const offsets = [0];
  let cursor = Buffer.byteLength(header, 'utf8');

  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += Buffer.byteLength(obj, 'utf8');
  }

  const xrefOffset = cursor;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i += 1) {
    chunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return Buffer.from(chunks.join(''), 'utf8');
}

test('real PDF parser extracts synthetic English, table, and rejects scanned/page-marker PDFs', async () => {
  const { PDFParse } = await import('pdf-parse');
  const samples = [
    {
      label: 'English legal petition',
      buffer: buildSyntheticPdf([
        'IN THE HIGH COURT TEST BENCH',
        'WRIT PETITION (CIVIL) NO. 101 OF 2026',
        'An application under Article 226 of the Constitution of India.',
        'Advocate review is mandatory before filing any court submission.',
      ]),
      expectReadable: true,
      expectSubstring: 'WRIT PETITION (CIVIL)',
    },
    {
      label: 'Table rows',
      buffer: buildSyntheticPdf([
        'Name Date Amount Remarks',
        'Party A 05-11-2026 10000 Advance paid',
        'Party B 12-11-2026 25500 Pending balance',
      ]),
      expectReadable: true,
      expectSubstring: 'Pending balance',
    },
    {
      label: 'Scanned empty-text PDF',
      buffer: buildSyntheticPdf([]),
      expectReadable: false,
    },
    {
      label: 'Page-marker-only PDF',
      buffer: buildSyntheticPdf(['-- 1 of 1 --']),
      expectReadable: false,
    },
  ];

  for (const sample of samples) {
    const parser = new PDFParse({ data: sample.buffer });
    try {
      const info = await parser.getInfo();
      const text = await parser.getText();
      const preparedText = prepareExtractedPdfText(text.text);
      assert.equal(info.total, 1, `Expected 1 page for ${sample.label}`);
      if (sample.expectReadable) {
        assert.equal(preparedText.error, null, `Expected readable text for ${sample.label}`);
        assert.ok(!preparedText.text.includes('\uFFFD'), `Unexpected replacement char in ${sample.label}`);
        assert.ok(
          preparedText.text.includes(sample.expectSubstring),
          `Expected "${sample.expectSubstring}" in ${sample.label}`,
        );
      } else {
        assert.equal(preparedText.error, UNREADABLE_PDF_ERROR, `Expected OCR error for ${sample.label}`);
      }
    } finally {
      await parser.destroy();
    }
  }
});

function createMockDocumentDb({
  drafts = [],
  profiles = [{ id: 'user-1', org_id: null, plan: 'free' }],
  storageFiles = new Map(),
  firmMembers = [],
  missingResultsTable = false,
} = {}) {
  const insertedDrafts = [...drafts];
  const savedResults = [];
  let draftCounter = 100;

  return {
    insertedDrafts,
    savedResults,
    storage: {
      from(bucket) {
        return {
          async download(filePath) {
            assert.equal(bucket, 'documents');
            const buffer = storageFiles.get(filePath);
            if (!buffer) return { data: null, error: { message: 'Not found' } };
            return {
              data: {
                size: buffer.length,
                arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
              },
              error: null,
            };
          },
        };
      },
    },
    from(table) {
      const filters = [];
      let rowToInsert = null;
      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          rowToInsert = payload;
          return builder;
        },
        eq(col, val) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        is(col, val) {
          filters.push((row) => (row[col] ?? null) === val);
          return builder;
        },
        async maybeSingle() {
          if (table === 'drafts') {
            const found = insertedDrafts.find((r) => filters.every((fn) => fn(r))) ?? null;
            return { data: found, error: null };
          }
          if (table === 'profiles') {
            const found = profiles.find((r) => filters.every((fn) => fn(r))) ?? null;
            return { data: found, error: null };
          }
          if (table === 'org_members') {
            const found = firmMembers.find((r) => filters.every((fn) => fn(r))) ?? null;
            return { data: found, error: null };
          }
          return { data: null, error: null };
        },
        async single() {
          if (rowToInsert && table === 'drafts') {
            draftCounter++;
            const saved = { id: `revised-${draftCounter}`, ...rowToInsert };
            insertedDrafts.push(saved);
            return { data: { id: saved.id }, error: null };
          }
          return { data: null, error: { message: 'Not implemented' } };
        },
        then(resolve, reject) {
          if (rowToInsert && table === 'document_ai_results') {
            if (missingResultsTable) {
              return Promise.resolve({ data: null, error: { message: 'relation public.document_ai_results does not exist' } }).then(resolve, reject);
            }
            savedResults.push(rowToInsert);
            return Promise.resolve({ data: [rowToInsert], error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test('locateIssuesInText handles unique, zero, duplicate, and overlapping spans', () => {
  const source = 'Header clause.\nDate: 10 May 2025.\nDuplicate term.\nDuplicate term.\nAmount: Rs. 5000 only.';
  const located = locateIssuesInText(source, [
    { id: 'i1', original_text: 'Date: 10 May 2025.', problem: 'Verify **date**', suggested_replacement_text: 'Date: [DATE TO BE CONFIRMED].', severity: 'High' },
    { id: 'i2', original_text: 'Nonexistent text', problem: 'Missing span', suggested_replacement_text: 'Fix', severity: 'Low' },
    { id: 'i3', original_text: 'Duplicate term.', problem: 'Appears twice', suggested_replacement_text: 'Single term.', severity: 'Medium' },
    { id: 'i4', original_text: 'Rs. 5000 only.', problem: 'Check amount', suggested_replacement_text: 'Rs. [AMOUNT TO BE CONFIRMED] only.', severity: 'High' },
    { id: 'i5', original_text: 'Amount: Rs. 5000', problem: 'Overlaps i4', suggested_replacement_text: 'Amount: [AMOUNT TO BE CONFIRMED]', severity: 'Low' },
  ]);

  assert.equal(located[0].anchored, true);
  assert.equal(located[0].matchStatus, 'anchored');
  assert.equal(source.slice(located[0].start, located[0].end), 'Date: 10 May 2025.');
  assert.equal(located[0].problem, 'Verify date'); // markdown stripped

  assert.equal(located[1].anchored, false);
  assert.equal(located[1].matchStatus, 'not_found');

  assert.equal(located[2].anchored, false);
  assert.equal(located[2].matchStatus, 'ambiguous');

  // i5 starts earlier than i4, so sorting by start anchors i5 (or longer/earlier) and marks the overlapping one overlapping
  const anchoredIds = located.filter((i) => i.anchored).map((i) => i.id);
  assert.equal(anchoredIds.includes('i5'), true);
  assert.equal(located.find((i) => i.id === 'i4')?.matchStatus, 'overlapping');
});

test('verifyUnchangedPartsPreserved ensures only selected issues change and preserves unselected blanks', () => {
  const original = 'WRIT PETITION NO. ____ OF 2026\nPetitioner: Rohit Sharma.\nClause 1: Notice is dated unknown.\nClosing prayer remains intact.';
  const selected = [{ id: 'i1', original_text: 'Notice is dated unknown.' }];

  const valid = verifyUnchangedPartsPreserved(
    original,
    selected,
    'WRIT PETITION NO. ____ OF 2026\nPetitioner: Rohit Sharma.\nClause 1: Notice is dated [DATE TO BE CONFIRMED].\nClosing prayer remains intact.',
  );
  assert.equal(valid.ok, true);

  const alteredPetitioner = verifyUnchangedPartsPreserved(
    original,
    selected,
    'WRIT PETITION NO. ____ OF 2026\nPetitioner: Amit Kumar.\nClause 1: Notice is dated [DATE TO BE CONFIRMED].\nClosing prayer remains intact.',
  );
  assert.equal(alteredPetitioner.ok, false);

  const alteredClosing = verifyUnchangedPartsPreserved(
    original,
    selected,
    'WRIT PETITION NO. ____ OF 2026\nPetitioner: Rohit Sharma.\nClause 1: Notice is dated [DATE TO BE CONFIRMED].\nClosing prayer modified.',
  );
  assert.equal(alteredClosing.ok, false);
});

test('review workflow state helpers hide Regenerate on no-issues and show after closing review', () => {
  assert.equal(
    shouldShowRegenerateButton({
      issuesCount: 0,
      noIssuesFound: true,
      isReviewOpen: false,
      hasReviewedOnce: true,
    }),
    false,
  );
  assert.equal(
    shouldShowRegenerateButton({
      issuesCount: 2,
      noIssuesFound: false,
      isReviewOpen: true,
      hasReviewedOnce: false,
    }),
    false,
  );
  assert.equal(
    shouldShowRegenerateButton({
      issuesCount: 2,
      noIssuesFound: false,
      isReviewOpen: false,
      hasReviewedOnce: true,
    }),
    true,
  );

  const issues = locateIssuesInText('One problem here. Another problem there.', [
    { id: 'a1', original_text: 'One problem here.', problem: 'P1', suggested_replacement_text: 'F1', severity: 'High' },
    { id: 'a2', original_text: 'Missing', problem: 'P2', suggested_replacement_text: 'F2', severity: 'Low' },
    { id: 'a3', original_text: 'Another problem there.', problem: 'P3', suggested_replacement_text: 'F3', severity: 'Medium' },
  ]);
  const selected = filterSelectedAnchoredIssues(issues, ['a1', 'a2']);
  assert.deepEqual(selected.map((i) => i.id), ['a1']);
});

test('line-level diff highlights removed and added lines accurately', () => {
  const diff = computeLineDiff('Line 1\nOld clause line\nLine 3', 'Line 1\nRevised clause line\nLine 3');
  assert.deepEqual(
    diff.map((d) => ({ type: d.type, text: d.text })),
    [
      { type: 'unchanged', text: 'Line 1' },
      { type: 'removed', text: 'Old clause line' },
      { type: 'added', text: 'Revised clause line' },
      { type: 'unchanged', text: 'Line 3' },
    ],
  );
});

test('document-ai handler enforces auth, ownership, size limit, and full review/regenerate/save flow', async () => {
  const extractedSample =
    'IN THE COURT OF GUWAHATI\n1. Party One agrees to pay balance.\n2. Jurisdiction lies at Guwahati.\n3. Signed by Advocate.';
  const buffer = Buffer.from('%PDF-1.4\nfake-pdf-content');
  const db = createMockDocumentDb({
    drafts: [
      {
        id: 'doc-1',
        user_id: 'user-1',
        org_id: null,
        created_by: null,
        amount: 'user-1/doc-1.pdf',
        situation: 'application/pdf',
        party1_name: 'Legal Notice.pdf',
        matter_id: null,
      },
      {
        id: 'doc-other',
        user_id: 'user-2',
        org_id: null,
        created_by: null,
        amount: 'user-2/doc-other.pdf',
        situation: 'application/pdf',
        party1_name: 'Secret.pdf',
        matter_id: null,
      },
    ],
    profiles: [
      { id: 'user-1', org_id: null, plan: 'free' },
      { id: 'user-2', org_id: null, plan: 'free' },
    ],
    storageFiles: new Map([
      ['user-1/doc-1.pdf', buffer],
      ['user-2/doc-other.pdf', buffer],
    ]),
    missingResultsTable: true,
  });

  // 1. Reject unauthenticated request
  const unauthRes = await handleDocumentAiPost(
    new Request('http://localhost/api/document-ai', {
      method: 'POST',
      body: JSON.stringify({ draftId: 'doc-1', actionType: 'find_mistakes' }),
    }),
    {
      requireUser: async () => { throw new Error('No token provided'); },
      adminDb: () => db,
      checkDocumentAiRateLimit: async () => ({ allowed: true, hourCount: 1, dayCount: 1, retryAfterSeconds: 0 }),
      handleCreateRecord,
      apiKey: 'test-key',
    },
  );
  assert.equal(unauthRes.status, 401);

  // 2. Reject cross-user access
  const otherUserRes = await handleDocumentAiPost(
    new Request('http://localhost/api/document-ai', {
      method: 'POST',
      body: JSON.stringify({ draftId: 'doc-other', actionType: 'find_mistakes' }),
    }),
    {
      requireUser: async () => ({ id: 'user-1' }),
      adminDb: () => db,
      checkDocumentAiRateLimit: async () => ({ allowed: true, hourCount: 1, dayCount: 1, retryAfterSeconds: 0 }),
      handleCreateRecord,
      apiKey: 'test-key',
      extractPdf: async () => ({ totalPages: 1, rawText: extractedSample }),
    },
  );
  assert.equal(otherUserRes.status, 404);

  // 3. Enforce >= 4 MB size limit server-side
  const largeDb = createMockDocumentDb({
    drafts: [{
      id: 'doc-big',
      user_id: 'user-1',
      amount: 'user-1/big.pdf',
      situation: 'application/pdf',
      party1_name: 'Big.pdf',
    }],
    storageFiles: new Map([['user-1/big.pdf', Buffer.alloc(MAX_DOCUMENT_UPLOAD_BYTES)]]),
  });
  const bigRes = await handleDocumentAiPost(
    new Request('http://localhost/api/document-ai', {
      method: 'POST',
      body: JSON.stringify({ draftId: 'doc-big', actionType: 'find_mistakes' }),
    }),
    {
      requireUser: async () => ({ id: 'user-1' }),
      adminDb: () => largeDb,
      checkDocumentAiRateLimit: async () => ({ allowed: true, hourCount: 1, dayCount: 1, retryAfterSeconds: 0 }),
      handleCreateRecord,
      apiKey: 'test-key',
    },
  );
  assert.equal(bigRes.status, 413);

  // 4. find_mistakes anchors exact spans, strips markdown from AI strings, fails soft on missing table
  const findRes = await handleDocumentAiPost(
    new Request('http://localhost/api/document-ai', {
      method: 'POST',
      body: JSON.stringify({ draftId: 'doc-1', actionType: 'find_mistakes' }),
    }),
    {
      requireUser: async () => ({ id: 'user-1' }),
      adminDb: () => db,
      checkDocumentAiRateLimit: async () => ({ allowed: true, hourCount: 1, dayCount: 1, retryAfterSeconds: 0 }),
      handleCreateRecord,
      apiKey: 'test-key',
      extractPdf: async () => ({ totalPages: 1, rawText: extractedSample }),
      fetchImpl: async () => new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                summary: '**One** amount detail missing.',
                issues: [
                  {
                    id: 'iss-1',
                    original_text: '1. Party One agrees to pay balance.',
                    problem: '**Amount** is missing from clause.',
                    suggested_replacement_text: '1. Party One agrees to pay [AMOUNT TO BE CONFIRMED] within [NUMBER] days.',
                    severity: 'High',
                  },
                  {
                    id: 'iss-2',
                    original_text: 'Nonexistent sentence',
                    problem: '# Heading issue',
                    suggested_replacement_text: 'Fix',
                    severity: 'Low',
                  },
                ],
                disclaimer: DISCLAIMER,
              }),
            }],
          },
        }],
      }), { status: 200 }),
    },
  );
  assert.equal(findRes.status, 200);
  const findBody = await findRes.json();
  assert.equal(findBody.result.summary, 'One amount detail missing.');
  assert.equal(findBody.result.issues[0].anchored, true);
  assert.equal(findBody.result.issues[0].problem, 'Amount is missing from clause.');
  assert.equal(findBody.result.issues[1].anchored, false);
  assert.equal(findBody.result.issues[1].problem, 'Heading issue');

  // 5. regenerate_draft rejects unselected modification first attempt and succeeds on strict retry, saving owned draft
  let geminiCallCount = 0;
  let capturedPromptText = '';
  const regenRes = await handleDocumentAiPost(
    new Request('http://localhost/api/document-ai', {
      method: 'POST',
      headers: { Authorization: 'Bearer fake-token' },
      body: JSON.stringify({
        draftId: 'doc-1',
        actionType: 'regenerate_draft',
        documentHash: computeDocumentHash(extractedSample),
        selectedIssues: [findBody.result.issues[0]],
      }),
    }),
    {
      requireUser: async () => ({ id: 'user-1' }),
      adminDb: () => db,
      checkDocumentAiRateLimit: async () => ({ allowed: true, hourCount: 2, dayCount: 2, retryAfterSeconds: 0 }),
      handleCreateRecord,
      apiKey: 'test-key',
      extractPdf: async () => ({ totalPages: 1, rawText: extractedSample }),
      fetchImpl: async (_url, init) => {
        geminiCallCount++;
        const reqPayload = JSON.parse(init.body);
        capturedPromptText = reqPayload.contents[0].parts[1].text;
        const text = geminiCallCount === 1
          ? JSON.stringify({
              revised_draft:
                'IN THE COURT OF GUWAHATI\n1. Party One agrees to pay [AMOUNT TO BE CONFIRMED].\n2. Jurisdiction lies at Delhi.\n3. Signed by Advocate.',
            })
          : JSON.stringify({
              revised_draft:
                `IN THE COURT OF GUWAHATI\n1. Party One agrees to pay [AMOUNT TO BE CONFIRMED].\n2. Jurisdiction lies at Guwahati.\n3. Signed by Advocate.\n${DISCLAIMER}`,
            });
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
      },
    },
  );
  assert.equal(regenRes.status, 200);
  assert.equal(geminiCallCount, 2); // retried after attempt 1 altered jurisdiction!
  assert.equal(capturedPromptText.includes('iss-1'), true);
  assert.equal(capturedPromptText.includes('iss-2'), false); // unselected/unanchored issue never sent!

  const regenBody = await regenRes.json();
  assert.equal(regenBody.result.title, 'Revised: Legal Notice.pdf');
  assert.equal(regenBody.result.revised_draft.includes(DISCLAIMER), false);
  assert.equal(regenBody.result.disclaimer, DISCLAIMER);

  const savedDraftRow = db.insertedDrafts.find((d) => d.id === regenBody.result.draft_id);
  assert.ok(savedDraftRow);
  assert.equal(savedDraftRow.user_id, 'user-1');
  assert.equal(savedDraftRow.draft_type, 'Revised: Legal Notice.pdf');
  assert.equal(savedDraftRow.document_type, 'Revised: Legal Notice.pdf');
  assert.equal(savedDraftRow.generated_draft.includes(DISCLAIMER), false);

  // 6. Rate-limit rejection returns 429
  const rateLimitRes = await handleDocumentAiPost(
    new Request('http://localhost/api/document-ai', {
      method: 'POST',
      body: JSON.stringify({ draftId: 'doc-1', actionType: 'find_mistakes' }),
    }),
    {
      requireUser: async () => ({ id: 'user-1' }),
      adminDb: () => db,
      checkDocumentAiRateLimit: async () => ({ allowed: false, hourCount: 20, dayCount: 20, retryAfterSeconds: 120 }),
      handleCreateRecord,
      apiKey: 'test-key',
    },
  );
  assert.equal(rateLimitRes.status, 429);
});

test('DraftPreview export, share, and DocumentWorkspace flow contracts match revised drafts', () => {
  const title = buildRevisedDraftTitle('Notice_Final.pdf');
  assert.equal(title, 'Revised: Notice_Final.pdf');

  const cleaned = sanitizeRegeneratedDraftText(
    `**Heading**\n- Clause 1\nWRIT NO. ____ OF 2026\n${DISCLAIMER}`,
    'WRIT NO. ____ OF 2026',
  );
  assert.equal(stripMarkdown(cleaned).includes('Heading'), true);
  assert.equal(cleaned.includes('____'), true);
  assert.equal(cleaned.includes('**'), false);
  assert.equal(cleaned.includes(DISCLAIMER), false);

  // Verify shareDraft helpers (WhatsApp / Email) handle revised draft body & title
  let openedUrl = '';
  let mailtoHref = '';
  globalThis.window = {
    open(url) {
      openedUrl = url;
    },
    location: {
      set href(val) {
        mailtoHref = val;
      },
      get href() {
        return mailtoHref;
      },
    },
  };
  try {
    openWhatsAppShare(cleaned);
    openEmailDraft({ body: cleaned, draftType: title });
    assert.ok(openedUrl.startsWith('https://wa.me/?text='));
    assert.ok(mailtoHref.startsWith('mailto:?subject='));
    assert.ok(buildDraftEmailSubject(title).includes('Revised%3A%20Notice_Final.pdf') || buildDraftEmailSubject(title).includes('Revised: Notice_Final.pdf'));
  } finally {
    delete globalThis.window;
  }

  // Verify UI & route files uphold workspace & upload invariants
  const workspaceSource = fs.readFileSync(new URL('../src/components/DocumentWorkspace.tsx', import.meta.url), 'utf8');
  assert.ok(workspaceSource.includes('Create new draft from this document'));
  assert.ok(workspaceSource.includes('Regenerate with AI'));
  assert.ok(workspaceSource.includes('Compare with original'));
  assert.ok(workspaceSource.includes('<DraftPreview'));
  assert.ok(workspaceSource.includes('<DocumentReviewOverlay'));
  assert.ok(workspaceSource.includes('No issues found in this document.'));

  const uploadSource = fs.readFileSync(new URL('../src/components/UploadDocument.tsx', import.meta.url), 'utf8');
  assert.ok(uploadSource.includes('createRecord('));
  assert.ok(uploadSource.includes('MAX_DOCUMENT_UPLOAD_BYTES'));

  const recordsRouteSource = fs.readFileSync(new URL('../app/api/records/route.ts', import.meta.url), 'utf8');
  assert.ok(recordsRouteSource.includes('MAX_DOCUMENT_UPLOAD_BYTES'));

  const exportPdfSource = fs.readFileSync(new URL('../src/lib/exportDraftPdf.ts', import.meta.url), 'utf8');
  assert.ok(exportPdfSource.includes('Noto Serif Devanagari'));
  if (fs.existsSync(new URL('../public/fonts/NotoSerifBengali-Regular.ttf', import.meta.url))) {
    assert.ok(exportPdfSource.includes('Noto Serif Bengali'));
  }
});
