import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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

const { handleCreateRecord } = await import('../src/lib/firmRecordHandlers.ts');
const {
  handleFirmAdminDashboard,
  handleFirmAdminDraftPdf,
  handleUserDocumentPdf,
} = await import('../src/lib/firmAdminHandlers.ts');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function fakeDatabase({ profile, organization, membership, draft } = {}) {
  const writes = [];
  const downloads = [];
  const rows = { profiles: profile, organizations: organization, organization_members: membership, drafts: draft };

  function from(table) {
    let operation = 'select';
    let inserted;
    const filters = [];
    const query = {
      select() { return this; },
      eq(field, value) { filters.push({ field, value, operator: 'eq' }); return this; },
      gte(field, value) { filters.push({ field, value, operator: 'gte' }); return this; },
      order() { return this; },
      matches(row) {
        return row && filters.every(({ field, value, operator }) =>
          operator === 'gte' ? row[field] >= value : row[field] === value,
        );
      },
      maybeSingle: async () => {
        const row = rows[table];
        return { data: query.matches(row) ? row : null, error: null };
      },
      insert(value) { operation = 'insert'; inserted = value; return this; },
      single: async () => {
        assert.equal(operation, 'insert');
        const row = { ...inserted, id: 'record-1' };
        writes.push({ table, row });
        return { data: { id: row.id }, error: null };
      },
      then(resolve, reject) {
        const row = rows[table];
        return Promise.resolve({
          data: query.matches(row) ? (Array.isArray(row) ? row : [row]) : [],
          error: null,
        }).then(resolve, reject);
      },
    };
    return query;
  }

  return {
    writes,
    downloads,
    from,
    storage: {
      from(bucket) {
        return {
          async download(filePath) {
            downloads.push({ bucket, filePath });
            return { data: new Blob(['%PDF-1.7\nfile']), error: null };
          },
        };
      },
    },
  };
}

function firmFixtures(overrides = {}) {
  return {
    profile: { id: 'member-1', org_id: 'org-1', plan: 'firm' },
    organization: {
      id: 'org-1',
      owner_id: 'owner-1',
      plan_started_at: '2026-01-01T00:00:00.000Z',
      plan_expires_at: '2099-01-01T00:00:00.000Z',
      refunded_at: null,
      seats_total: 3,
    },
    membership: { id: 'member-row', org_id: 'org-1', user_id: 'member-1', status: 'active' },
    ...overrides,
  };
}

test('Firm record creation derives organization and creator from verified membership', async () => {
  const db = fakeDatabase(firmFixtures());
  const response = await handleCreateRecord(
    new Request('https://example.test/api/records', {
      method: 'POST',
      headers: { Authorization: 'Bearer verified-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'task',
        title: 'File response',
        user_id: 'attacker',
        org_id: 'another-firm',
        created_by: 'attacker',
      }),
    }),
    {
      requireUser: async (req) => {
        assert.equal(req.headers.get('authorization'), 'Bearer verified-token');
        return { id: 'member-1' };
      },
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 201);
  assert.deepEqual(db.writes[0], {
    table: 'tasks',
    row: {
      title: 'File response',
      matter_id: null,
      due_date: null,
      priority: 'normal',
      status: 'pending',
      user_id: 'member-1',
      org_id: 'org-1',
      created_by: 'member-1',
      created_at: db.writes[0].row.created_at,
      id: 'record-1',
    },
  });
  assert.equal(Number.isNaN(Date.parse(db.writes[0].row.created_at)), false);
});

test('inactive Firm members cannot create tagged records', async () => {
  const db = fakeDatabase(firmFixtures({
    membership: { id: 'member-row', org_id: 'org-1', user_id: 'member-1', status: 'inactive' },
  }));
  const response = await handleCreateRecord(
    new Request('https://example.test/api/records', {
      method: 'POST',
      headers: { Authorization: 'Bearer verified-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'matter', title: 'Private matter' }),
    }),
    {
      requireUser: async () => ({ id: 'member-1' }),
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 403);
  assert.deepEqual(db.writes, []);
});

test('private document PDF route authenticates before reading Storage', async () => {
  const db = fakeDatabase({
    draft: {
      id: 'draft-1',
      user_id: 'member-1',
      org_id: 'org-1',
      created_by: 'member-1',
      draft_type: '_TMP_UPLOAD_',
      party1_name: 'evidence.pdf',
      amount: 'member-1/00000000-0000-4000-8000-000000000001.pdf',
    },
    ...firmFixtures(),
  });
  const response = await handleUserDocumentPdf(
    new Request('https://example.test/api/documents/draft-1/pdf'),
    'draft-1',
    {
      requireUser: async () => { throw new Error('Unauthorized'); },
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 401);
  assert.deepEqual(db.downloads, []);
});

test('active Firm creator can stream only their private uploaded PDF', async () => {
  const db = fakeDatabase({
    draft: {
      id: 'draft-1',
      user_id: 'member-1',
      org_id: 'org-1',
      created_by: 'member-1',
      draft_type: '_TMP_UPLOAD_',
      party1_name: 'evidence.pdf',
      amount: 'member-1/00000000-0000-4000-8000-000000000001.pdf',
    },
    ...firmFixtures(),
  });
  const response = await handleUserDocumentPdf(
    new Request('https://example.test/api/documents/draft-1/pdf'),
    'draft-1',
    {
      requireUser: async () => ({ id: 'member-1' }),
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.deepEqual(db.downloads, [{
    bucket: 'documents',
    filePath: 'member-1/00000000-0000-4000-8000-000000000001.pdf',
  }]);
  assert.match(await response.text(), /^%PDF-1\.7/);
});

test('owner PDF route rechecks ownership and membership scope on each request', async () => {
  const db = fakeDatabase({
    profile: { id: 'owner-1', org_id: 'org-1' },
    organization: {
      id: 'org-1',
      owner_id: 'owner-1',
      name: 'Example Firm',
      seats_total: 3,
      drafts_limit: 500,
      plan_started_at: '2026-01-01T00:00:00.000Z',
      plan_expires_at: '2027-01-01T00:00:00.000Z',
      refunded_at: null,
    },
    membership: {
      id: 'owner-membership',
      org_id: 'org-1',
      user_id: 'owner-1',
      status: 'active',
      joined_at: '2026-01-01T00:00:00.000Z',
      created_at: '2026-01-01T00:00:00.000Z',
    },
    draft: {
      id: 'draft-1',
      org_id: 'org-1',
      user_id: 'member-1',
      created_by: 'member-1',
      created_at: '2026-02-01T00:00:00.000Z',
      draft_type: '_TMP_UPLOAD_',
      party1_name: 'evidence.pdf',
      amount: 'member-1/00000000-0000-4000-8000-000000000001.pdf',
    },
  });
  const response = await handleFirmAdminDraftPdf(
    new Request('https://example.test/api/firm/admin/drafts/draft-1/pdf'),
    'draft-1',
    {
      requireUser: async () => ({ id: 'owner-1', email: 'owner@example.test' }),
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(db.downloads, [{
    bucket: 'documents',
    filePath: 'member-1/00000000-0000-4000-8000-000000000001.pdf',
  }]);
});

test('owner PDF metadata endpoint returns generated content only after owner authorization', async () => {
  const db = fakeDatabase({
    profile: { id: 'owner-1', org_id: 'org-1' },
    organization: {
      id: 'org-1',
      owner_id: 'owner-1',
      name: 'Example Firm',
      seats_total: 3,
      drafts_limit: 500,
      plan_started_at: '2026-01-01T00:00:00.000Z',
      plan_expires_at: '2027-01-01T00:00:00.000Z',
      refunded_at: null,
    },
    membership: {
      id: 'owner-membership',
      org_id: 'org-1',
      user_id: 'owner-1',
      status: 'active',
      joined_at: '2026-01-01T00:00:00.000Z',
      created_at: '2026-01-01T00:00:00.000Z',
    },
    draft: {
      id: 'generated-1',
      org_id: 'org-1',
      user_id: 'member-1',
      created_by: 'member-1',
      created_at: '2026-02-01T00:00:00.000Z',
      draft_type: 'Legal Notice',
      document_type: 'Legal Notice',
      party1_name: 'Applicant',
      party2_name: 'Respondent',
      generated_draft: 'Draft content',
    },
  });
  const response = await handleFirmAdminDraftPdf(
    new Request('https://example.test/api/firm/admin/drafts/generated-1/pdf?metadata=1'),
    'generated-1',
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    generatedDraft: 'Draft content',
    draftType: 'Legal Notice',
    party1Name: 'Applicant',
    party2Name: 'Respondent',
  });
  assert.deepEqual(db.downloads, []);
});

test('Firm admin access check reveals owner status without member dashboard data', async () => {
  const db = fakeDatabase({
    profile: { id: 'owner-1', org_id: 'org-1' },
    organization: {
      id: 'org-1',
      owner_id: 'owner-1',
      plan_started_at: '2026-01-01T00:00:00.000Z',
      plan_expires_at: '2027-01-01T00:00:00.000Z',
      refunded_at: null,
    },
    membership: {
      id: 'owner-membership',
      user_id: 'owner-1',
      status: 'active',
      joined_at: '2026-01-01T00:00:00.000Z',
      created_at: '2026-01-01T00:00:00.000Z',
    },
  });
  const response = await handleFirmAdminDashboard(
    new Request('https://example.test/api/firm/admin?access=1'),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { isOwner: true });

  const memberResponse = await handleFirmAdminDashboard(
    new Request('https://example.test/api/firm/admin?access=1'),
    {
      requireUser: async () => ({ id: 'member-1' }),
      adminDb: () => db,
    },
  );
  assert.equal(memberResponse.status, 403);
});

test('private Firm PDFs require active creator membership and stream without signed URLs', () => {
  const page = read('src/components/DocumentWorkspace.tsx');
  const handler = read('src/lib/firmAdminHandlers.ts');
  const migration = read('supabase/migrations/20261213000500_firm_admin_dashboard_pdfs.sql');
  assert.doesNotMatch(page, /createSignedUrl/);
  assert.match(page, /fetchAuthenticatedBlob\(`\/api\/documents\//);
  assert.match(handler, /await deps\.requireUser\(req\)/);
  assert.match(handler, /draft\.created_by !== user\.id/);
  assert.match(handler, /db\.storage\.from\('documents'\)\.download\(storagePath\)/);
  assert.match(migration, /SET public = false/);
  assert.match(migration, /FOR SELECT TO anon, authenticated\s+USING \(bucket_id <> 'documents'\)/);
  assert.doesNotMatch(migration, /ALTER TABLE storage\.objects ENABLE ROW LEVEL SECURITY/);
});

test('generated draft PDFs contain only draft text and browser print hides page chrome', () => {
  const pdfExporter = read('src/lib/exportDraftPdf.ts');
  const draftPage = read('app/draft/[id]/DraftDetailContent.tsx');
  assert.doesNotMatch(
    pdfExporter,
    /Draftee|Legal Draft Generator|Document:|Date:|Party 1:|Party 2:|Generated by/,
  );
  assert.doesNotMatch(
    pdfExporter,
    /isPremium|draftee-pdf-header|draftee-pdf-footer|draftee-pdf-meta/,
  );
  assert.match(pdfExporter, /stripMarkdown\(draft\)/);
  assert.match(draftPage, /window\.print\(\)/);
  assert.match(draftPage, /@media print/);
  assert.match(draftPage, /body \* \{\s*visibility: hidden/);
  assert.match(draftPage, /return \(\s*<div\s+className="draft-detail-print-root"\s+style=\{\{/);
  assert.match(draftPage, /className="draft-detail-print-content"/);
});

test('Firm admin dashboard lists records, creator labels, counts, and PDF actions', () => {
  const page = read('src/components/FirmAdminPage.tsx');
  const handler = read('src/lib/firmAdminHandlers.ts');
  const navbar = read('src/components/Navbar.tsx');
  const appContext = read('src/context/AppContext.tsx');
  const pricingPage = read('src/components/PricingPage.tsx');
  assert.match(handler, /organization\.owner_id !== user\.id/);
  assert.match(handler, /\.gte\('created_at', scope\.joinedAt\)/);
  assert.match(handler, /creator: creatorLabel/);
  for (const label of ['Firm drafts', 'My Tasks', 'Hearings', 'Deadlines', 'View PDF', 'Download']) {
    assert.ok(page.includes(label), `dashboard should show ${label}`);
  }
  assert.match(page, /request timed out/);
  assert.match(page, /account details could not be loaded/);
  assert.match(page, /loadedForUserId\.current === userId/);
  assert.match(page, /else if \(!hasLoadedDashboard\.current\) setLoading\(true\)/);
  assert.match(appContext, /const userId = user\?\.id/);
  assert.match(appContext, /\}, \[userId, applyTheme, applyFontSize\]\);/);
  assert.match(appContext, /\}, \[userId, authLoading\]\);/);
  assert.match(pricingPage, /\[session\?\.user\?\.id\]\); \/\/ Only run when the authenticated user changes/);
  assert.match(navbar, /label: 'Admin Dashboard', firmOwnerOnly: true/);
  assert.match(navbar, /\/api\/firm\/admin\?access=1/);
  assert.match(navbar, /!firmOwnerOnly \|\| isFirmOwner/);
});
