import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { Document, Packer, Paragraph, TextRun } from 'docx';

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

const { handleMutateFirmKnowledge } = await import('../src/lib/firm/knowledgeHandlers.ts');
const nextConfig = (await import('../next.config.mjs')).default;

/**
 * Generates a valid, self-contained PDF 1.4 buffer with exact xref byte offsets
 * so PDF ingestion tests run deterministically in any Linux/macOS/Windows CI
 * environment without relying on external files on a developer machine.
 */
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

function createKbDb() {
  const org = {
    id: 'org-1',
    name: 'Test Chambers',
    owner_id: 'owner-1',
    organization_type: 'law_firm',
    firm_tier: 'law_firm',
    seats_total: 5,
    drafts_limit: 500,
    status: 'active',
    plan_started_at: '2026-01-01T00:00:00.000Z',
    plan_expires_at: '2099-01-01T00:00:00.000Z',
    refunded_at: null,
  };

  const tables = {
    organizations: [org],
    organization_members: [
      {
        id: 'om-1',
        org_id: 'org-1',
        user_id: 'owner-1',
        role: 'owner',
        role_id: null,
        status: 'active',
        organizations: org,
      },
    ],
    organization_roles: [],
    organization_role_permissions: [],
    knowledge_sources: [],
    knowledge_chunks: [],
    firm_audit_logs: [],
  };

  let seq = 1;
  return {
    tables,
    from(table) {
      tables[table] ??= [];
      let op = 'select';
      let payload = null;
      const filters = [];

      const match = (row) =>
        filters.every((f) => {
          if (f.type === 'eq') return row[f.col] === f.val;
          if (f.type === 'in') return f.val.includes(row[f.col]);
          return true;
        });

      const api = {
        select() { return api; },
        eq(col, val) { filters.push({ type: 'eq', col, val }); return api; },
        in(col, val) { filters.push({ type: 'in', col, val }); return api; },
        order() { return api; },
        insert(v) { op = 'insert'; payload = v; return api; },
        single() { return Promise.resolve(run(true)); },
        maybeSingle() { return Promise.resolve(run(true)); },
        then(res, rej) { return Promise.resolve(run(false)).then(res, rej); },
      };

      function run(single) {
        const rows = tables[table];
        if (op === 'insert') {
          const items = Array.isArray(payload) ? payload : [payload];
          const inserted = items.map((item) => {
            const rec = { id: item.id ?? `${table}-${seq++}`, ...item };
            rows.push(rec);
            return rec;
          });
          return { data: single ? inserted[0] : inserted, error: null };
        }
        const matched = rows.filter(match);
        return { data: single ? (matched[0] ?? null) : matched, error: null };
      }

      return api;
    },
  };
}

test('next.config.mjs externalizes pdf-parse stack, traces serverless routes, and keeps redirects', async () => {
  assert.deepEqual(nextConfig.serverExternalPackages, ['pdf-parse', 'pdfjs-dist', '@napi-rs/canvas']);
  assert.equal(nextConfig.reactStrictMode, true);

  for (const route of ['/api/document-ai', '/api/document-upload', '/api/firm/kb']) {
    const traced = nextConfig.outputFileTracingIncludes?.[route];
    assert.ok(Array.isArray(traced), `Missing outputFileTracingIncludes for ${route}`);
    assert.ok(traced.includes('node_modules/@napi-rs/canvas/**/*'));
    assert.ok(traced.includes('node_modules/@napi-rs/canvas-linux-*/**/*'));
    assert.ok(traced.includes('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'));
  }

  const redirects = await nextConfig.redirects();
  assert.deepEqual(redirects, [
    { source: '/resources/:path*', destination: '/', permanent: true },
  ]);
});

test('Firm KB ingests real DOCX files (including Devanagari and Bengali text) via mammoth and rejects tiny or unsupported files', async () => {
  const db = createKbDb();
  const deps = { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db };

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [
              new TextRun(
                'Standard indemnity clause for Indian commercial agreements requiring advocate review prior to execution and verification against applicable statutory provisions.',
              ),
            ],
          }),
          new Paragraph({
            children: [new TextRun('हिंदी परीक्षण: यह शपथपत्र केवल सत्यापन और समीक्षा के लिए है।')],
          }),
          new Paragraph({
            children: [new TextRun('বাংলা পরীক্ষা: এই হলফনামা কেবল যাচাই ও পর্যালোচনার জন্য প্রস্তুত।')],
          }),
        ],
      },
    ],
  });
  const docxBuffer = await Packer.toBuffer(doc);
  const docxForm = new FormData();
  docxForm.set('orgId', 'org-1');
  docxForm.set('action', 'ingest_source');
  docxForm.set('title', 'Indemnity Clause Template');
  docxForm.set(
    'file',
    new File([docxBuffer], 'indemnity.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
  );

  const okRes = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', { method: 'POST', body: docxForm }),
    deps,
  );
  assert.equal(okRes.status, 201);
  assert.equal(db.tables.knowledge_sources.length, 1);
  assert.ok(db.tables.knowledge_chunks.length >= 1);
  const combinedText = db.tables.knowledge_chunks.map((c) => c.chunk_content).join('\n');
  assert.match(combinedText, /Standard indemnity clause/i);
  assert.match(combinedText, /शपथपत्र/);
  assert.match(combinedText, /হলফনামা/);

  const tinyDoc = new Document({
    sections: [{ children: [new Paragraph({ children: [new TextRun('Too short')] })] }],
  });
  const tinyForm = new FormData();
  tinyForm.set('orgId', 'org-1');
  tinyForm.set('action', 'ingest_source');
  tinyForm.set('title', 'Short DOCX');
  tinyForm.set(
    'file',
    new File([await Packer.toBuffer(tinyDoc)], 'short.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
  );
  const tinyRes = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', { method: 'POST', body: tinyForm }),
    deps,
  );
  assert.equal(tinyRes.status, 400);

  const badForm = new FormData();
  badForm.set('orgId', 'org-1');
  badForm.set('action', 'ingest_source');
  badForm.set('title', 'Bad File');
  badForm.set('file', new File([Buffer.from('binary')], 'script.exe', { type: 'application/octet-stream' }));
  const badRes = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', { method: 'POST', body: badForm }),
    deps,
  );
  assert.equal(badRes.status, 400);
});

test('Firm KB ingests programmatic PDF via pdf-parse and rejects scanned/empty-text PDFs', async () => {
  const db = createKbDb();
  const deps = { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db };

  const readablePdf = buildSyntheticPdf([
    'IN THE MATTER OF: Synthetic Legal Precedent Fixture',
    'Arbitration notice and reply clause for CI portability verification.',
    'Advocate review is mandatory prior to filing before any court or tribunal.',
  ]);
  const readableForm = new FormData();
  readableForm.set('orgId', 'org-1');
  readableForm.set('action', 'ingest_source');
  readableForm.set('title', 'Synthetic Precedent PDF');
  readableForm.set('file', new File([readablePdf], 'synthetic_precedent.pdf', { type: 'application/pdf' }));

  const okRes = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', { method: 'POST', body: readableForm }),
    deps,
  );
  assert.equal(okRes.status, 201);
  assert.ok(db.tables.knowledge_chunks.length >= 1);
  assert.match(db.tables.knowledge_chunks[0].chunk_content, /Synthetic Legal Precedent Fixture/i);

  const emptyTextPdf = buildSyntheticPdf([]);
  const scannedForm = new FormData();
  scannedForm.set('orgId', 'org-1');
  scannedForm.set('action', 'ingest_source');
  scannedForm.set('title', 'Scanned Empty PDF');
  scannedForm.set('file', new File([emptyTextPdf], 'scanned_empty.pdf', { type: 'application/pdf' }));

  const scannedRes = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', { method: 'POST', body: scannedForm }),
    deps,
  );
  assert.equal(scannedRes.status, 400);
  const payload = await scannedRes.json();
  assert.match(payload.error, /OCR/i);
});
