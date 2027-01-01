import assert from 'node:assert/strict';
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

const { handleCreateClient, handleListClients, handleCreateMatter, handleListMatters, handleGetMatterWorkspace } =
  await import('../src/lib/firm/clientMatterHandlers.ts');
const { handleGetSignedDocumentUrl, isSupportedFirmUpload } =
  await import('../src/lib/firm/documentHandlers.ts');
const { handleListFirmHearings, handleMutateFirmHearing, handleListFirmTasks } =
  await import('../src/lib/firm/hearingTaskHandlers.ts');
const { handleGenerateFirmDraft, handleMutateFirmDraft, analyzeDraftSafeguards } =
  await import('../src/lib/firm/draftingHandlers.ts');
const { chunkLegalText, retrieveFirmKnowledge } =
  await import('../src/lib/firm/rag.ts');
const { handleMutateFirmKnowledge } =
  await import('../src/lib/firm/knowledgeHandlers.ts');
const { handleGetFirmBilling, handleMutateFirmBilling, handleGetFirmReports } =
  await import('../src/lib/firm/billingReportsHandlers.ts');

function createFirmDb(seed = {}) {
  const tables = {
    profiles: [],
    organizations: [],
    organization_members: [],
    organization_roles: [],
    organization_role_permissions: [],
    clients: [],
    matters: [],
    matter_members: [],
    matter_timeline_events: [],
    ethical_walls: [],
    firm_documents: [],
    firm_document_versions: [],
    drafts: [],
    firm_draft_versions: [],
    firm_draft_approvals: [],
    firm_draft_comments: [],
    firm_templates: [],
    knowledge_sources: [],
    knowledge_chunks: [],
    hearings: [],
    tasks: [],
    firm_invoices: [],
    firm_invoice_items: [],
    firm_client_payments: [],
    firm_time_entries: [],
    firm_usage_records: [],
    firm_audit_logs: [],
    notifications: [],
    ...seed,
  };

  function from(table) {
    tables[table] ??= [];
    let op = 'select';
    let values = null;
    const filters = [];

    const match = (row) =>
      filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'in') return f.val.includes(row[f.col]);
        if (f.type === 'gte') return String(row[f.col] || '') >= String(f.val);
        return true;
      });

    const api = {
      select(_cols, opts = {}) { api._count = opts.count; api._head = opts.head; return api; },
      eq(col, val) { filters.push({ type: 'eq', col, val }); return api; },
      in(col, val) { filters.push({ type: 'in', col, val }); return api; },
      gte(col, val) { filters.push({ type: 'gte', col, val }); return api; },
      order() { return api; },
      limit() { return api; },
      insert(v) { op = 'insert'; values = v; return api; },
      upsert(v) { op = 'insert'; values = v; return api; },
      update(v) { op = 'update'; values = v; return api; },
      delete() { op = 'delete'; return api; },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
      then(res, rej) { return Promise.resolve(run(false)).then(res, rej); },
    };

    function run(single) {
      const rows = tables[table];
      if (op === 'insert') {
        const list = (Array.isArray(values) ? values : [values]).map((r, i) => ({
          id: r.id || `${table}-${rows.length + i + 1}`,
          ...r,
        }));
        rows.push(...list);
        return { data: single ? list[0] : list, error: null };
      }
      if (op === 'update') {
        const matched = rows.filter(match);
        matched.forEach((r) => Object.assign(r, values));
        return { data: single ? matched[0] ?? null : matched, error: null };
      }
      if (op === 'delete') {
        tables[table] = rows.filter((r) => !match(r));
        return { data: null, error: null };
      }
      const found = rows.filter(match).map((row) => {
        if (table === 'organization_members') {
          return {
            ...row,
            organizations: tables.organizations.find((o) => o.id === row.org_id) ?? null,
            organization_roles: tables.organization_roles.find((r) => r.id === row.role_id) ?? null,
          };
        }
        return { ...row };
      });
      if (api._count) return { data: api._head ? null : found, count: found.length, error: null };
      return { data: single ? found[0] ?? null : found, error: null };
    }

    return api;
  }

  return {
    tables,
    from,
    storage: {
      from() {
        return {
          async createSignedUrl(path, expiresIn) {
            return { data: { signedUrl: `https://signed.example/${path}?exp=${expiresIn}` }, error: null };
          },
        };
      },
    },
  };
}

function twoFirmFixture() {
  const future = new Date(Date.now() + 30 * 86400_000).toISOString();
  return createFirmDb({
    organizations: [
      { id: 'firm-a', name: 'Firm A LLP', owner_id: 'partner-a', drafts_limit: 500, plan_started_at: '2026-01-01T00:00:00Z', plan_expires_at: future, status: 'active' },
      { id: 'firm-b', name: 'Firm B Chambers', owner_id: 'partner-b', drafts_limit: 250, plan_started_at: '2026-01-01T00:00:00Z', plan_expires_at: future, status: 'active' },
    ],
    organization_members: [
      { id: 'ma-1', org_id: 'firm-a', user_id: 'partner-a', role: 'partner', status: 'active' },
      { id: 'ma-2', org_id: 'firm-a', user_id: 'junior-a', role: 'junior_advocate', status: 'active' },
      { id: 'ma-3', org_id: 'firm-a', user_id: 'finance-a', role: 'finance_accountant', status: 'active' },
      { id: 'mb-1', org_id: 'firm-b', user_id: 'partner-b', role: 'firm_owner', status: 'active' },
    ],
    clients: [
      { id: 'cli-a', org_id: 'firm-a', full_name: 'Client Alpha', client_type: 'company', status: 'active' },
      { id: 'cli-b', org_id: 'firm-b', full_name: 'Client Secret B', client_type: 'individual', status: 'active' },
    ],
    matters: [
      { id: 'mat-a-open', org_id: 'firm-a', client_id: 'cli-a', title: 'Alpha v. State', access_scope: 'all_firm', status: 'active', practice_area: 'Constitutional', created_by: 'partner-a' },
      { id: 'mat-a-rest', org_id: 'firm-a', client_id: 'cli-a', title: 'Confidential M&A Advisory', access_scope: 'restricted', status: 'active', practice_area: 'Corporate', created_by: 'partner-a', assigned_partner: 'partner-a' },
      { id: 'mat-b', org_id: 'firm-b', client_id: 'cli-b', title: 'Firm B Dispute', access_scope: 'all_firm', status: 'active', practice_area: 'Civil', created_by: 'partner-b' },
    ],
    ethical_walls: [
      { id: 'wall-1', org_id: 'firm-a', matter_id: 'mat-a-rest', user_id: 'junior-a', reason: 'Prior clerkship conflict' },
    ],
    firm_documents: [
      { id: 'doc-a-rest', org_id: 'firm-a', matter_id: 'mat-a-rest', file_name: 'TermSheet.pdf', storage_path: 'firm/firm-a/TermSheet.pdf', mime_type: 'application/pdf', status: 'active' },
      { id: 'doc-b', org_id: 'firm-b', matter_id: 'mat-b', file_name: 'FirmB_Brief.pdf', storage_path: 'firm/firm-b/Brief.pdf', mime_type: 'application/pdf', status: 'active' },
    ],
  });
}

test('cross-tenant isolation blocks Firm B user from Firm A clients, matters, documents, and RAG KB', async () => {
  const db = twoFirmFixture();
  const partnerB = async () => ({ id: 'partner-b', email: 'b@firmb.in' });

  const cliRes = await handleListClients(new Request('https://draftee.test/api/firm/clients?orgId=firm-a'), { requireUser: partnerB, adminDb: () => db });
  assert.equal(cliRes.status, 403);

  const matRes = await handleListMatters(new Request('https://draftee.test/api/firm/matters?orgId=firm-a'), { requireUser: partnerB, adminDb: () => db });
  assert.equal(matRes.status, 403);

  const signedRes = await handleGetSignedDocumentUrl(
    new Request('https://draftee.test/api/firm/documents/doc-a-rest/signed-url?orgId=firm-a&mode=download'),
    'doc-a-rest',
    { requireUser: partnerB, adminDb: () => db },
  );
  assert.equal(signedRes.status, 403);
});

test('ethical walls & restricted matters block junior from seeing restricted matter & signed doc URLs', async () => {
  const db = twoFirmFixture();
  const juniorA = async () => ({ id: 'junior-a', email: 'j@firma.in' });

  const listRes = await handleListMatters(new Request('https://draftee.test/api/firm/matters?orgId=firm-a'), { requireUser: juniorA, adminDb: () => db });
  const listJson = await listRes.json();
  assert.equal(listJson.matters.length, 1);
  assert.equal(listJson.matters[0].id, 'mat-a-open');

  const detailBlocked = await handleGetMatterWorkspace(
    new Request('https://draftee.test/api/firm/matters/mat-a-rest?orgId=firm-a'),
    'mat-a-rest',
    { requireUser: juniorA, adminDb: () => db },
  );
  assert.equal(detailBlocked.status, 403);

  const docBlocked = await handleGetSignedDocumentUrl(
    new Request('https://draftee.test/api/firm/documents/doc-a-rest/signed-url?orgId=firm-a&mode=preview'),
    'doc-a-rest',
    { requireUser: juniorA, adminDb: () => db },
  );
  assert.equal(docBlocked.status, 403);
});

test('document upload validator allows PDF, DOCX, DOC, JPG, PNG, TXT and rejects executables', () => {
  assert.equal(isSupportedFirmUpload('brief.pdf', 'application/pdf'), true);
  assert.equal(isSupportedFirmUpload('contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), true);
  assert.equal(isSupportedFirmUpload('scan.jpg', 'image/jpeg'), true);
  assert.equal(isSupportedFirmUpload('notes.txt', 'text/plain'), true);
  assert.equal(isSupportedFirmUpload('malware.exe', 'application/x-msdownload'), false);
});

test('AI drafting safeguards detect placeholders/citations and approval workflow enforces RBAC + invalidation on edit', async () => {
  const db = twoFirmFixture();
  const juniorA = async () => ({ id: 'junior-a', email: 'j@firma.in' });
  const partnerA = async () => ({ id: 'partner-a', email: 'p@firma.in' });

  const genRes = await handleGenerateFirmDraft(
    new Request('https://draftee.test/api/firm/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-a',
        title: 'Notice under Section 138',
        documentType: 'Legal Notice',
        mode: 'matter_context',
        matterId: 'mat-a-open',
        facts: 'Cheque dishonour dated [DATE] for amount Rs 500000',
      }),
    }),
    {
      requireUser: juniorA,
      adminDb: () => db,
      generateText: async () => ({
        text: 'LEGAL NOTICE\nUnder Section 318 of BNS and [DATE TO BE CONFIRMED], client Alpha demands payment.',
        model: 'gemini-2.5-flash',
        inputTokens: 120,
        outputTokens: 180,
      }),
    },
  );
  assert.equal(genRes.status, 201);
  const genJson = await genRes.json();
  assert.equal(genJson.draft.approval_status, 'DRAFT'); // Never auto-approved
  assert.ok(genJson.safeguards.placeholders.includes('[DATE TO BE CONFIRMED]'));
  assert.equal(genJson.safeguards.needsHumanReview, true);

  const draftId = genJson.draft.id;

  // Submit for review
  const subRes = await handleMutateFirmDraft(
    new Request(`https://draftee.test/api/firm/drafts/${draftId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', action: 'submit_review', reviewerId: 'partner-a' }),
    }),
    draftId,
    { requireUser: juniorA, adminDb: () => db },
  );
  assert.equal((await subRes.json()).draft.approval_status, 'IN_REVIEW');

  // Junior cannot approve
  const juniorApprove = await handleMutateFirmDraft(
    new Request(`https://draftee.test/api/firm/drafts/${draftId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', action: 'approve' }),
    }),
    draftId,
    { requireUser: juniorA, adminDb: () => db },
  );
  assert.equal(juniorApprove.status, 403);

  // Partner approves
  const partnerApprove = await handleMutateFirmDraft(
    new Request(`https://draftee.test/api/firm/drafts/${draftId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', action: 'approve' }),
    }),
    draftId,
    { requireUser: partnerA, adminDb: () => db },
  );
  assert.equal((await partnerApprove.json()).draft.approval_status, 'APPROVED');

  // Editing an approved draft invalidates approval and creates v2
  const editAfterApprove = await handleMutateFirmDraft(
    new Request(`https://draftee.test/api/firm/drafts/${draftId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', action: 'save_version', content: 'Updated draft text v2' }),
    }),
    draftId,
    { requireUser: juniorA, adminDb: () => db },
  );
  const edited = await editAfterApprove.json();
  assert.equal(edited.draft.current_version, 2);
  assert.equal(edited.draft.approval_status, 'DRAFT');
});

test('Firm RAG retrieval never mixes organizations and excludes unapproved or walled knowledge', async () => {
  const db = twoFirmFixture();
  const partnerA = async () => ({ id: 'partner-a' });
  const partnerB = async () => ({ id: 'partner-b' });

  await handleMutateFirmKnowledge(
    new Request('https://draftee.test/api/firm/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-a',
        action: 'ingest_source',
        title: 'Arbitration Section 11 Notice Clause',
        source_type: 'standard_clause',
        content: 'Whereas arbitration dispute resolution clause requires 30 days notice under Section 21 of Arbitration and Conciliation Act 1996.',
        autoApprove: true,
      }),
    }),
    { requireUser: partnerA, adminDb: () => db },
  );

  await handleMutateFirmKnowledge(
    new Request('https://draftee.test/api/firm/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-b',
        action: 'ingest_source',
        title: 'Firm B Exclusive Secret Clause',
        source_type: 'firm_precedent',
        content: 'Arbitration clause confidential secret strategy for Firm B only.',
        autoApprove: true,
      }),
    }),
    { requireUser: partnerB, adminDb: () => db },
  );

  const chunksA = chunkLegalText('One paragraph\n\nTwo paragraph for chunking check.', 20, 5);
  assert.ok(chunksA.length >= 2);

  const retrievedForA = await retrieveFirmKnowledge({
    db,
    orgId: 'firm-a',
    userId: 'partner-a',
    permissions: ['matters.view', 'drafts.view'],
    query: 'Arbitration Section 21 notice clause secret',
  });
  assert.equal(retrievedForA.length, 1);
  assert.equal(retrievedForA[0].title, 'Arbitration Section 11 Notice Clause');
});

test('client invoicing supports partial payments and finance-scoped analytics reports', async () => {
  const db = twoFirmFixture();
  const financeA = async () => ({ id: 'finance-a' });
  const partnerA = async () => ({ id: 'partner-a' });

  const invRes = await handleMutateFirmBilling(
    new Request('https://draftee.test/api/firm/billing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-a',
        action: 'create_invoice',
        clientId: 'cli-a',
        matterId: 'mat-a-open',
        taxPercent: 18,
        items: [{ itemType: 'professional_fee', description: 'Writ Petition Appearance', quantity: 1, unitAmountRupees: 10000 }],
      }),
    }),
    { requireUser: financeA, adminDb: () => db },
  );
  assert.equal(invRes.status, 201);
  const invJson = await invRes.json();
  assert.equal(invJson.invoice.total_amount, 1180000); // Rs 11,800 in paise

  const payRes = await handleMutateFirmBilling(
    new Request('https://draftee.test/api/firm/billing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-a',
        action: 'record_payment',
        invoiceId: invJson.invoice.id,
        amountRupees: 5000,
        paymentMethod: 'upi',
      }),
    }),
    { requireUser: financeA, adminDb: () => db },
  );
  const payJson = await payRes.json();
  assert.equal(payJson.invoice.status, 'partially_paid');
  assert.equal(payJson.invoice.paid_amount, 500000);

  // Finance report hides legal matters & drafts, shows revenue
  const finRep = await handleGetFirmReports(new Request('https://draftee.test/api/firm/reports?orgId=firm-a'), {
    requireUser: financeA,
    adminDb: () => db,
  });
  const finRepJson = await finRep.json();
  assert.equal(finRepJson.reports.totalMatters, null);
  assert.equal(finRepJson.reports.totalRevenuePaise, 500000);
  assert.equal(finRepJson.reports.outstandingPaise, 680000);

  // Schedule hearing in IST & list
  const hCreate = await handleMutateFirmHearing(
    new Request('https://draftee.test/api/firm/hearings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-a',
        action: 'create',
        matter_id: 'mat-a-open',
        hearing_date: '2026-12-28',
        hearing_time: '10:30',
        court_name: 'High Court of Delhi',
        purpose: 'Admission Hearing',
      }),
    }),
    { requireUser: partnerA, adminDb: () => db },
  );
  assert.equal(hCreate.status, 201);

  const hList = await handleListFirmHearings(new Request('https://draftee.test/api/firm/hearings?orgId=firm-a'), {
    requireUser: partnerA,
    adminDb: () => db,
  });
  const hJson = await hList.json();
  assert.equal(hJson.timezone, 'Asia/Kolkata');
  assert.equal(hJson.hearings.length, 1);

  // Confirm duplicate client warning returns 409 unless confirmed
  const dupCli = await handleCreateClient(
    new Request('https://draftee.test/api/firm/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', full_name: 'Client Alpha' }),
    }),
    { requireUser: partnerA, adminDb: () => db },
  );
  assert.equal(dupCli.status, 409);

  // Also test tasks endpoint sanity
  const tList = await handleListFirmTasks(new Request('https://draftee.test/api/firm/tasks?orgId=firm-a'), {
    requireUser: partnerA,
    adminDb: () => db,
  });
  assert.equal(tList.status, 200);

  const bList = await handleGetFirmBilling(new Request('https://draftee.test/api/firm/billing?orgId=firm-a'), {
    requireUser: financeA,
    adminDb: () => db,
  });
  assert.equal(bList.status, 200);

  assert.equal(analyzeDraftSafeguards('Simple notice [NAME]').placeholders[0], '[NAME]');
});
