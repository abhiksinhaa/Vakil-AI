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

const { runExpirePlansCron } = await import('../src/lib/planExpiryCron.ts');
const { handleListFirmHearings, handleMutateFirmHearing, handleListFirmTasks, handleMutateFirmTask } =
  await import('../src/lib/firm/hearingTaskHandlers.ts');
const { handleListFirmDrafts, handleGenerateFirmDraft } =
  await import('../src/lib/firm/draftingHandlers.ts');
const { handleListFirmDocuments, handleListFirmDocumentVersions, handleUploadFirmDocumentVersion } =
  await import('../src/lib/firm/documentHandlers.ts');
const { handleListFirmKnowledge, handleMutateFirmKnowledge } =
  await import('../src/lib/firm/knowledgeHandlers.ts');
const { handleGetFirmBilling, handleMutateFirmBilling, handleGetFirmReports } =
  await import('../src/lib/firm/billingReportsHandlers.ts');
const { handleMutateFirmTeam } =
  await import('../src/lib/firm/teamHandlers.ts');
const { handleFirmAdminDashboard, handleFirmAdminDraftPdf } =
  await import('../src/lib/firmAdminHandlers.ts');
const { processCapturedPaymentWebhook } =
  await import('../src/lib/razorpayExpiryHandlers.ts');
const { processRefundWebhookEvent } =
  await import('../src/lib/razorpayRefundHandlers.ts');
const { retrieveFirmKnowledge } =
  await import('../src/lib/firm/rag.ts');
const { FIRM_PRICING_VERSION } =
  await import('../src/lib/firm/pricing.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createDb(seed = {}, options = {}) {
  const tables = {
    profiles: [],
    subscriptions: [],
    payments: [],
    razorpay_webhook_events: [],
    organizations: [],
    organization_members: [],
    organization_roles: [],
    organization_role_permissions: [],
    organization_invitations: [],
    firm_subscriptions: [],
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

  let idSeq = 1;
  const rpcCalls = [];

  function parseOrCondition(orExpr, row) {
    const clauses = String(orExpr).split(',').map((s) => s.trim()).filter(Boolean);
    return clauses.some((clause) => {
      const m = clause.match(/^([^.]+)\.([^.]+)\.(.+)$/);
      if (!m) return false;
      const [, col, op, rawVal] = m;
      const val = row[col];
      if (op === 'lte') return val != null && String(val) <= rawVal;
      if (op === 'not' && rawVal === 'is.null') return val != null;
      return false;
    });
  }

  function applyFilters(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'neq') return row[f.col] !== f.val;
        if (f.type === 'in') return f.val.includes(row[f.col]);
        if (f.type === 'gte') return row[f.col] != null && String(row[f.col]) >= String(f.val);
        if (f.type === 'lte') return row[f.col] != null && String(row[f.col]) <= String(f.val);
        if (f.type === 'gt') return row[f.col] != null && String(row[f.col]) > String(f.val);
        if (f.type === 'is') return f.val === null ? row[f.col] == null : row[f.col] === f.val;
        if (f.type === 'not') {
          if (f.op === 'is' && f.val === null) return row[f.col] != null;
          return true;
        }
        if (f.type === 'or') return parseOrCondition(f.expr, row);
        return true;
      }),
    );
  }

  function from(table) {
    tables[table] ??= [];
    let op = 'select';
    let payload = null;
    let countMode = null;
    let headOnly = false;
    let orderCol = null;
    let orderAsc = true;
    let limitCount = null;
    const filters = [];

    const api = {
      select(_cols, opts = {}) {
        countMode = opts.count ?? null;
        headOnly = Boolean(opts.head);
        return api;
      },
      eq(col, val) { filters.push({ type: 'eq', col, val }); return api; },
      neq(col, val) { filters.push({ type: 'neq', col, val }); return api; },
      in(col, val) { filters.push({ type: 'in', col, val }); return api; },
      gte(col, val) { filters.push({ type: 'gte', col, val }); return api; },
      lte(col, val) { filters.push({ type: 'lte', col, val }); return api; },
      gt(col, val) { filters.push({ type: 'gt', col, val }); return api; },
      is(col, val) { filters.push({ type: 'is', col, val }); return api; },
      not(col, innerOp, val) { filters.push({ type: 'not', col, op: innerOp, val }); return api; },
      or(expr) { filters.push({ type: 'or', expr }); return api; },
      order(col, opts = {}) { orderCol = col; orderAsc = opts.ascending !== false; return api; },
      limit(n) { limitCount = n; return api; },
      range(start, end) { api._range = [start, end]; return api; },
      insert(v) { op = 'insert'; payload = v; return api; },
      upsert(v) { op = 'insert'; payload = v; return api; },
      update(v) { op = 'update'; payload = v; return api; },
      delete() { op = 'delete'; return api; },
      single() { return Promise.resolve(run(true, true)); },
      maybeSingle() { return Promise.resolve(run(true, false)); },
      then(res, rej) { return Promise.resolve(run(false, false)).then(res, rej); },
    };

    function run(single, required) {
      const rows = tables[table];
      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => {
          const rec = { id: item.id ?? `${table}-${idSeq++}`, ...item };
          if (table === 'firm_subscriptions' && rows.some((r) => r.razorpay_payment_id && r.razorpay_payment_id === rec.razorpay_payment_id)) {
            const dup = new Error('duplicate key');
            dup.code = '23505';
            throw dup;
          }
          rows.push(rec);
          return rec;
        });
        if (single) return { data: inserted[0], error: null };
        return { data: inserted, error: null };
      }

      if (op === 'update') {
        const matched = applyFilters(rows, filters);
        for (const r of matched) Object.assign(r, payload);
        if (single) {
          if (!matched.length && required) return { data: null, error: { message: 'Row not found' } };
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      }

      if (op === 'delete') {
        const matched = new Set(applyFilters(rows, filters));
        tables[table] = rows.filter((r) => !matched.has(r));
        return { data: Array.from(matched), error: null };
      }

      let matched = applyFilters(rows, filters);
      if (table === 'organization_members') {
        matched = matched.map((m) => ({
          ...m,
          organizations: m.organizations ?? tables.organizations.find((o) => o.id === m.org_id) ?? null,
          organization_roles:
            m.organization_roles ?? (m.role_id ? tables.organization_roles.find((r) => r.id === m.role_id) ?? null : null),
        }));
      }
      if (orderCol) {
        matched = [...matched].sort((a, b) => {
          const av = String(a[orderCol] ?? '');
          const bv = String(b[orderCol] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      const total = matched.length;
      if (api._range) matched = matched.slice(api._range[0], api._range[1] + 1);
      if (limitCount != null) matched = matched.slice(0, limitCount);
      if (single) return { data: matched[0] ?? null, error: null };
      return {
        data: headOnly ? null : matched,
        count: countMode === 'exact' ? total : undefined,
        error: null,
      };
    }

    return api;
  }

  return {
    tables,
    rpcCalls,
    from,
    rpc: options.rpc
      ? async (name, args) => {
          rpcCalls.push({ name, args });
          return options.rpc(name, args, tables);
        }
      : undefined,
    storage: {
      from() {
        return {
          async upload() { return { error: null }; },
          async remove() { return { error: null }; },
          async download() { return { data: new Blob(['%PDF-1.7']), error: null }; },
          async createSignedUrl(p) { return { data: { signedUrl: `https://signed.local/${p}` }, error: null }; },
        };
      },
    },
  };
}

const ACTIVE_ORG = {
  id: 'org-1',
  name: 'Alpha Law Chambers',
  owner_id: 'owner-1',
  organization_type: 'law_firm',
  firm_tier: 'law_firm',
  seats_total: 2,
  drafts_limit: 500,
  status: 'active',
  plan_started_at: '2026-01-01T00:00:00.000Z',
  plan_expires_at: '2099-01-01T00:00:00.000Z',
  refunded_at: null,
};

const baseRoleSeed = {
  organizations: [{ ...ACTIVE_ORG }],
  organization_members: [
    { id: 'om-owner', org_id: 'org-1', user_id: 'owner-1', role: 'owner', role_id: null, status: 'active', joined_at: '2026-01-01T00:00:00.000Z', invited_email: 'owner@alpha.in' },
    { id: 'om-clerk', org_id: 'org-1', user_id: 'recept-1', role: 'receptionist', role_id: null, status: 'active', joined_at: '2026-01-01T00:00:00.000Z', invited_email: 'desk@alpha.in' },
    { id: 'om-fin', org_id: 'org-1', user_id: 'fin-1', role: 'finance_accountant', role_id: null, status: 'active', joined_at: '2026-01-01T00:00:00.000Z', invited_email: 'fin@alpha.in' },
    { id: 'om-assoc', org_id: 'org-1', user_id: 'assoc-1', role: 'associate_advocate', role_id: null, status: 'active', joined_at: '2026-01-01T00:00:00.000Z', invited_email: 'assoc@alpha.in' },
  ],
  clients: [
    { id: 'cl-1', org_id: 'org-1', full_name: 'Client One' },
    { id: 'cl-other', org_id: 'org-2', full_name: 'Other Org Client' },
  ],
  matters: [
    { id: 'm-open', org_id: 'org-1', title: 'Open Matter', access_scope: 'all_firm', client_id: 'cl-1', created_by: 'assoc-1' },
    { id: 'm-secret', org_id: 'org-1', title: 'Confidential Restricted Matter', access_scope: 'restricted', client_id: 'cl-1', created_by: 'assoc-1' },
    { id: 'm-walled', org_id: 'org-1', title: 'Owner Walled Matter', access_scope: 'all_firm', client_id: 'cl-1', created_by: 'assoc-1' },
  ],
  ethical_walls: [
    { id: 'ew-1', org_id: 'org-1', matter_id: 'm-walled', user_id: 'owner-1' },
  ],
};

test('1. Firm expiry cron expires firm_subscriptions and preserves active Personal paid plans', async () => {
  const db = createDb({
    organizations: [
      { id: 'org-exp', owner_id: 'u-pro', plan_started_at: '2026-01-01T00:00:00.000Z', plan_expires_at: '2026-02-01T00:00:00.000Z', refunded_at: null },
    ],
    firm_subscriptions: [
      { id: 'fs-1', org_id: 'org-exp', status: 'active', current_period_end: '2026-02-01T00:00:00.000Z' },
    ],
    profiles: [
      { id: 'u-pro', plan: 'pro', org_id: 'org-exp', plan_expires_at: '2027-06-01T00:00:00.000Z', drafts_limit: 200 },
      { id: 'u-legacy-firm', plan: 'firm', org_id: 'org-exp', plan_expires_at: '2026-02-01T00:00:00.000Z', drafts_limit: 500 },
    ],
    subscriptions: [
      { id: 'u-pro', plan: 'pro' },
      { id: 'u-legacy-firm', plan: 'firm' },
    ],
  });

  await runExpirePlansCron(db, { now: new Date('2026-12-26T00:00:00.000Z') });

  const proProfile = db.tables.profiles.find((p) => p.id === 'u-pro');
  const legacyProfile = db.tables.profiles.find((p) => p.id === 'u-legacy-firm');
  assert.equal(proProfile.plan, 'pro');
  assert.equal(proProfile.org_id, null);
  assert.equal(proProfile.drafts_limit, 200);
  assert.equal(legacyProfile.plan, 'free');
  assert.equal(legacyProfile.org_id, null);
  assert.equal(db.tables.firm_subscriptions[0].status, 'expired');
});

test('2. Direct API mutations on hearings/tasks linked to walled or restricted matters return 403 (including Firm Owner)', async () => {
  const db = createDb({
    ...baseRoleSeed,
    hearings: [
      { id: 'h-walled', org_id: 'org-1', matter_id: 'm-walled', hearing_date: '2026-12-30' },
      { id: 'h-open', org_id: 'org-1', matter_id: 'm-open', hearing_date: '2026-12-30' },
    ],
    tasks: [
      { id: 't-walled', org_id: 'org-1', matter_id: 'm-walled', title: 'Secret filing', status: 'pending' },
      { id: 't-open', org_id: 'org-1', matter_id: 'm-open', title: 'Open filing', status: 'pending' },
    ],
  });

  const deps = { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db };

  const patchWalledHearing = await handleMutateFirmHearing(
    new Request('https://test.local/api/firm/hearings', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'update', hearingId: 'h-walled', notes: 'Tampered' }),
    }),
    deps,
  );
  assert.equal(patchWalledHearing.status, 403);

  const reparentHearing = await handleMutateFirmHearing(
    new Request('https://test.local/api/firm/hearings', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'update', hearingId: 'h-open', matter_id: 'm-walled' }),
    }),
    deps,
  );
  assert.equal(reparentHearing.status, 403);

  const deleteWalledTask = await handleMutateFirmTask(
    new Request('https://test.local/api/firm/tasks', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'delete', taskId: 't-walled' }),
    }),
    deps,
  );
  assert.equal(deleteWalledTask.status, 403);
});

test('3. Non-matters.view roles cannot read child records on restricted matters', async () => {
  const db = createDb({
    ...baseRoleSeed,
    hearings: [
      { id: 'h-open', org_id: 'org-1', matter_id: 'm-open', hearing_date: '2026-12-30' },
      { id: 'h-secret', org_id: 'org-1', matter_id: 'm-secret', hearing_date: '2026-12-30' },
    ],
    tasks: [
      { id: 't-open', org_id: 'org-1', matter_id: 'm-open', title: 'Open' },
      { id: 't-secret', org_id: 'org-1', matter_id: 'm-secret', title: 'Secret' },
    ],
    firm_invoices: [
      { id: 'inv-open', org_id: 'org-1', client_id: 'cl-1', matter_id: 'm-open', invoice_number: 'INV-1', total_amount: 10000, paid_amount: 0, status: 'sent' },
      { id: 'inv-secret', org_id: 'org-1', client_id: 'cl-1', matter_id: 'm-secret', invoice_number: 'INV-2', total_amount: 50000, paid_amount: 0, status: 'sent' },
    ],
    firm_documents: [
      { id: 'd-open', org_id: 'org-1', matter_id: 'm-open', file_name: 'open.pdf', status: 'active' },
      { id: 'd-secret', org_id: 'org-1', matter_id: 'm-secret', file_name: 'secret.pdf', status: 'active' },
    ],
    drafts: [
      { id: 'dr-open', org_id: 'org-1', matter_id: 'm-open', title: 'Open Draft', draft_type: 'Notice', approval_status: 'DRAFT' },
      { id: 'dr-secret', org_id: 'org-1', matter_id: 'm-secret', title: 'Secret Draft', draft_type: 'Notice', approval_status: 'DRAFT' },
    ],
  });

  const receptDeps = { requireUser: async () => ({ id: 'recept-1' }), adminDb: () => db };
  const hRes = await (await handleListFirmHearings(new Request('https://test.local/api/firm/hearings?orgId=org-1'), receptDeps)).json();
  assert.deepEqual(hRes.hearings.map((r) => r.id), ['h-open']);

  const tRes = await (await handleListFirmTasks(new Request('https://test.local/api/firm/tasks?orgId=org-1'), receptDeps)).json();
  assert.deepEqual(tRes.tasks.map((r) => r.id), ['t-open']);

  const finDeps = { requireUser: async () => ({ id: 'fin-1' }), adminDb: () => db };
  const bRes = await (await handleGetFirmBilling(new Request('https://test.local/api/firm/billing?orgId=org-1'), finDeps)).json();
  assert.deepEqual(bRes.invoices.map((r) => r.id), ['inv-open']);
  assert.equal(bRes.summary.totalBilledPaise, 10000);
});

test('4. Knowledge handlers enforce ethical walls, filter restricted sources, and ingest uploaded files', async () => {
  const db = createDb({
    ...baseRoleSeed,
    knowledge_sources: [
      { id: 'ks-open', org_id: 'org-1', matter_id: 'm-open', title: 'Open Note', approval_status: 'approved', source_type: 'firm_precedent', chunk_count: 1 },
      { id: 'ks-walled', org_id: 'org-1', matter_id: 'm-walled', title: 'Walled Note', approval_status: 'approved', source_type: 'firm_precedent', chunk_count: 1 },
    ],
  });
  const ownerDeps = {
    requireUser: async () => ({ id: 'owner-1' }),
    adminDb: () => db,
    extractFileText: async () => 'Extracted legal precedent content exceeding thirty characters for RAG testing.',
  };

  const listJson = await (await handleListFirmKnowledge(new Request('https://test.local/api/firm/kb?orgId=org-1'), ownerDeps)).json();
  assert.deepEqual(listJson.sources.map((s) => s.id), ['ks-open']);

  const approveWalled = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'approve_source', sourceId: 'ks-walled' }),
    }),
    ownerDeps,
  );
  assert.equal(approveWalled.status, 403);

  const form = new FormData();
  form.set('orgId', 'org-1');
  form.set('action', 'ingest_source');
  form.set('title', 'Uploaded Precedent DOCX');
  form.set('file', new File([Buffer.from('dummy docx bytes')], 'precedent.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));

  const ingestRes = await handleMutateFirmKnowledge(
    new Request('https://test.local/api/firm/kb', { method: 'POST', body: form }),
    ownerDeps,
  );
  assert.equal(ingestRes.status, 201);
  assert.ok(db.tables.knowledge_chunks.length >= 1);
});

test('5. Billing enforces cross-org client/walled matter ownership and supports update_invoice_status', async () => {
  const db = createDb({
    ...baseRoleSeed,
    firm_invoices: [
      { id: 'inv-1', org_id: 'org-1', client_id: 'cl-1', matter_id: 'm-open', invoice_number: 'INV-1', total_amount: 10000, paid_amount: 0, status: 'draft' },
    ],
  });
  const ownerDeps = { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db };

  const crossOrg = await handleMutateFirmBilling(
    new Request('https://test.local/api/firm/billing', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'add_entry', clientId: 'cl-other', description: 'Bad', amountRupees: 1000 }),
    }),
    ownerDeps,
  );
  assert.equal(crossOrg.status, 400);

  const walledInvoice = await handleMutateFirmBilling(
    new Request('https://test.local/api/firm/billing', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'create_invoice', clientId: 'cl-1', matterId: 'm-walled', items: [{ description: 'Fee', unitAmountRupees: 100 }] }),
    }),
    ownerDeps,
  );
  assert.equal(walledInvoice.status, 403);

  const updateRes = await handleMutateFirmBilling(
    new Request('https://test.local/api/firm/billing', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'update_invoice_status', invoiceId: 'inv-1', status: 'sent' }),
    }),
    ownerDeps,
  );
  assert.equal(updateRes.status, 200);
  assert.equal(db.tables.firm_invoices[0].status, 'sent');

  const reports = await (await handleGetFirmReports(new Request('https://test.local/api/firm/reports?orgId=org-1'), ownerDeps)).json();
  assert.equal(reports.reports.totalRevenuePaise, 0);
  assert.equal(reports.reports.outstandingPaise, 10000);
});

test('6. Legacy /api/firm/admin dashboard and PDF routes block Firm Owner from walled matters', async () => {
  const db = createDb({
    ...baseRoleSeed,
    profiles: [{ id: 'owner-1', org_id: 'org-1', plan: 'firm' }],
    drafts: [
      { id: 'dr-open', org_id: 'org-1', user_id: 'assoc-1', created_by: 'assoc-1', matter_id: 'm-open', draft_type: 'Notice', created_at: '2026-06-01T00:00:00.000Z' },
      { id: 'dr-walled', org_id: 'org-1', user_id: 'assoc-1', created_by: 'assoc-1', matter_id: 'm-walled', draft_type: 'Notice', created_at: '2026-06-01T00:00:00.000Z' },
    ],
  });
  const deps = { requireUser: async () => ({ id: 'owner-1', email: 'owner@alpha.in' }), adminDb: () => db };

  const dash = await (await handleFirmAdminDashboard(new Request('https://test.local/api/firm/admin'), deps)).json();
  assert.deepEqual(dash.drafts.map((d) => d.id), ['dr-open']);

  const pdfRes = await handleFirmAdminDraftPdf(
    new Request('https://test.local/api/firm/admin/drafts/dr-walled/pdf?metadata=1'),
    'dr-walled',
    deps,
  );
  assert.equal(pdfRes.status, 403);
});

test('7. Firm Razorpay webhook capture and full refund isolate Personal profiles and stay idempotent', async () => {
  const db = createDb({
    profiles: [{ id: 'owner-1', plan: 'pro', drafts_limit: 200, plan_expires_at: '2028-01-01T00:00:00.000Z' }],
    organizations: [{ ...ACTIVE_ORG, plan_expires_at: '2026-12-01T00:00:00.000Z' }],
  });

  const order = {
    id: 'order_firm_1',
    amount: 199900,
    currency: 'INR',
    notes: {
      scope: 'firm_subscription',
      orgId: 'org-1',
      userId: 'owner-1',
      tier: 'law_firm',
      billingCycle: 'monthly',
      extraSeats: '0',
      pricingVersion: FIRM_PRICING_VERSION,
    },
  };

  const cap1 = await processCapturedPaymentWebhook(db, {
    paymentEntity: { id: 'pay_firm_1', order_id: 'order_firm_1', status: 'captured' },
    orderEntity: order,
    fetchOrder: async () => order,
    now: new Date('2026-12-26T00:00:00.000Z'),
  });
  assert.equal(cap1.status, 200);
  assert.equal(cap1.body.applied, true);
  assert.equal(db.tables.firm_subscriptions.length, 1);
  assert.equal(db.tables.profiles[0].plan, 'pro');

  const capDup = await processCapturedPaymentWebhook(db, {
    paymentEntity: { id: 'pay_firm_1', order_id: 'order_firm_1', status: 'captured' },
    orderEntity: order,
    fetchOrder: async () => order,
  });
  assert.equal(capDup.body.alreadyProcessed, true);
  assert.equal(db.tables.firm_subscriptions.length, 1);

  const partial = await processRefundWebhookEvent(db, {
    event: 'refund.processed',
    eventKey: 'evt-partial',
    payload: {
      payload: {
        payment: { entity: { id: 'pay_firm_1', amount: 199900, amount_refunded: 50000, status: 'captured' } },
        refund: { entity: { id: 'rf_1', payment_id: 'pay_firm_1', status: 'processed' } },
      },
    },
  });
  assert.equal(partial.body.partial, true);
  assert.equal(db.tables.firm_subscriptions[0].status, 'active');

  const fullRefund = await processRefundWebhookEvent(db, {
    event: 'refund.processed',
    eventKey: 'evt-full',
    payload: {
      payload: {
        payment: { entity: { id: 'pay_firm_1', amount: 199900, amount_refunded: 199900, status: 'refunded' } },
        refund: { entity: { id: 'rf_2', payment_id: 'pay_firm_1', status: 'processed' } },
      },
    },
  });
  assert.equal(fullRefund.status, 200);
  assert.equal(fullRefund.body.reverted, true);
  assert.equal(db.tables.firm_subscriptions[0].status, 'refunded');
  assert.ok(db.tables.organizations[0].refunded_at);
  assert.equal(db.tables.profiles[0].plan, 'pro');
});

test('8. Drafting uses transactional reserve/release/commit RPC and releases quota on empty AI output', async () => {
  const released = [];
  const committed = [];
  const db = createDb(
    { ...baseRoleSeed },
    {
      rpc: (name, args) => {
        if (name === 'reserve_firm_draft') return { data: [{ allowed: true, reservation_id: 'res-1' }], error: null };
        if (name === 'release_firm_draft_reservation') { released.push(args.p_reservation_id); return { data: null, error: null }; }
        if (name === 'commit_firm_draft_reservation') { committed.push(args.p_reservation_id); return { data: null, error: null }; }
        return { data: null, error: null };
      },
    },
  );

  const emptyRes = await handleGenerateFirmDraft(
    new Request('https://test.local/api/firm/drafts', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', facts: 'Facts for legal notice', mode: 'standard' }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      generateText: async () => ({ text: '   ', model: 'mock', inputTokens: 0, outputTokens: 0 }),
    },
  );
  assert.equal(emptyRes.status, 502);
  assert.deepEqual(released, ['res-1']);
  assert.deepEqual(committed, []);

  const okRes = await handleGenerateFirmDraft(
    new Request('https://test.local/api/firm/drafts', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', facts: 'Facts for legal notice', mode: 'standard' }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      generateText: async () => ({ text: 'LEGAL NOTICE BODY [DATE]', model: 'mock', inputTokens: 10, outputTokens: 20 }),
    },
  );
  assert.equal(okRes.status, 201);
  assert.deepEqual(committed, ['res-1']);
});

test('9. Team reactivation enforces seat limit and rejects when org is full', async () => {
  const db = createDb({
    organizations: [{ ...ACTIVE_ORG, seats_total: 2 }],
    organization_members: [
      { id: 'om-owner', org_id: 'org-1', user_id: 'owner-1', role: 'owner', status: 'active' },
      { id: 'om-a', org_id: 'org-1', user_id: 'a-1', role: 'associate_advocate', status: 'active' },
      { id: 'om-s', org_id: 'org-1', user_id: 's-1', role: 'associate_advocate', status: 'suspended' },
    ],
  });
  const res = await handleMutateFirmTeam(
    new Request('https://test.local/api/firm/team', {
      method: 'POST',
      body: JSON.stringify({ orgId: 'org-1', action: 'reactivate', memberId: 'om-s' }),
    }),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(res.status, 409);
  assert.equal(db.tables.organization_members.find((m) => m.id === 'om-s').status, 'suspended');
});

test('10. Document versioning enforces ethical walls and increments current_version', async () => {
  const db = createDb({
    ...baseRoleSeed,
    firm_documents: [
      { id: 'doc-open', org_id: 'org-1', matter_id: 'm-open', file_name: 'notice.pdf', current_version: 1, status: 'active' },
      { id: 'doc-walled', org_id: 'org-1', matter_id: 'm-walled', file_name: 'secret.pdf', current_version: 1, status: 'active' },
    ],
  });
  const deps = { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db };

  const blocked = await handleListFirmDocumentVersions(
    new Request('https://test.local/api/firm/documents/doc-walled?orgId=org-1'),
    'doc-walled',
    deps,
  );
  assert.equal(blocked.status, 403);

  const form = new FormData();
  form.set('orgId', 'org-1');
  form.set('file', new File([Buffer.from('v2 content')], 'notice_v2.pdf', { type: 'application/pdf' }));
  const uploadRes = await handleUploadFirmDocumentVersion(
    new Request('https://test.local/api/firm/documents/doc-open', { method: 'POST', body: form }),
    'doc-open',
    deps,
  );
  assert.equal(uploadRes.status, 201);
  assert.equal(db.tables.firm_documents[0].current_version, 2);
});

test('11. SQL migrations, AuthPage, FirmLayout, and Personal pages pass security regression checks', () => {
  const mig1 = read('supabase/migrations/20261226190000_draftee2_firm_foundation.sql');
  const mig2 = read('supabase/migrations/20261226193000_draftee2_firm_modules.sql');
  const authPage = read('src/components/AuthPage.tsx');
  const firmLayout = read('src/components/firm/FirmLayout.tsx');
  const dashboard = read('src/components/Dashboard.tsx');
  const mattersPage = read('src/components/MattersPage.tsx');
  const tasksPage = read('src/components/TasksPage.tsx');
  const libraryPage = read('src/components/LibraryPage.tsx');

  // Personal/Firm isolation in SQL functions (UPDATE public.profiles blocks must not touch org_id)
  const profileUpdates = mig1.match(/UPDATE\s+public\.profiles[\s\S]*?;/gi) ?? [];
  assert.ok(profileUpdates.length >= 2, 'Expected UPDATE public.profiles blocks in migration 1');
  for (const stmt of profileUpdates) {
    assert.doesNotMatch(stmt, /\borg_id\s*=\s*(?:v_org_id|COALESCE)/i);
  }
  assert.match(mig1, /CREATE OR REPLACE FUNCTION public\.reactivate_firm_member/);
  assert.match(mig1, /ethical_walls/);

  // Composite FKs + pgvector HNSW + RPC
  assert.doesNotMatch(mig2, /MATCH SIMPLE ON DELETE SET NULL/);
  assert.match(mig2, /knowledge_chunks_embedding_hnsw_idx/);
  assert.match(mig2, /CREATE OR REPLACE FUNCTION public\.match_firm_knowledge/);

  // UI guards
  assert.match(authPage, /data\?\.user && data\?\.session/);
  assert.doesNotMatch(firmLayout, /\|\|\s*activeFirm\?\.isOwner/);
  assert.match(dashboard, /\.is\('org_id',\s*null\)/);
  assert.match(mattersPage, /\.is\('org_id',\s*null\)/);
  assert.match(tasksPage, /\.is\('org_id',\s*null\)/);
  assert.match(libraryPage, /\.is\('org_id',\s*null\)/);
});

test('12. RAG fallback enforces ethical walls even when caller lacks matters.view', async () => {
  const db = createDb({
    ...baseRoleSeed,
    knowledge_sources: [
      { id: 'ks-open', org_id: 'org-1', matter_id: 'm-open', title: 'Open Precedent', source_type: 'firm_precedent', approval_status: 'approved' },
      { id: 'ks-secret', org_id: 'org-1', matter_id: 'm-secret', title: 'Secret Precedent', source_type: 'firm_precedent', approval_status: 'approved' },
    ],
    knowledge_chunks: [
      { id: 'kc-open', org_id: 'org-1', source_id: 'ks-open', matter_id: 'm-open', chunk_content: 'limitation notice reply clause', embedding: null },
      { id: 'kc-secret', org_id: 'org-1', source_id: 'ks-secret', matter_id: 'm-secret', chunk_content: 'limitation notice reply clause secret', embedding: null },
    ],
  });

  const hits = await retrieveFirmKnowledge({
    db,
    orgId: 'org-1',
    userId: 'recept-1',
    permissions: ['hearings.view', 'tasks.view'], // intentionally NO matters.view
    query: 'limitation notice',
    apiKey: '',
  });
  assert.deepEqual(hits.map((h) => h.chunkId), ['kc-open']);
});

test('13. UI/route separation, expired invite SQL guard, and legacy firm_seat retirement checks', () => {
  const mig1 = read('supabase/migrations/20261226190000_draftee2_firm_foundation.sql');
  const routeGuard = read('src/components/RouteGuard.tsx');
  const navbar = read('src/components/Navbar.tsx');
  const settingsPage = read('src/components/SettingsPage.tsx');
  const wsSelector = read('src/components/WorkspaceSelector.tsx');
  const bottomNav = read('src/components/BottomNav.jsx');
  const firmPricingRoute = read('app/firm/pricing/page.tsx');
  const pricingPage = read('src/components/PricingPage.tsx');
  const firmAdminPage = read('src/components/FirmAdminPage.tsx');

  assert.match(mig1, /AND status = 'pending'\s+AND expires_at > v_now;/);
  assert.match(routeGuard, /blockFirmUserOnPersonalRoute/);
  assert.match(routeGuard, /blockPersonalUserOnFirmRoute/);
  assert.match(routeGuard, /INVITE_JOIN_PREFIX = '\/firm\/join'/);
  assert.match(navbar, /canSeeFirmOnboarding &&/);
  assert.match(navbar, /isFirmExperience/);
  assert.match(settingsPage, /Manage Firm plan/);
  assert.match(wsSelector, /!isFirmOnly &&/);
  assert.match(bottomNav, /isFirmOnly \|\| profile\?\.account_track === 'firm'/);
  assert.match(firmPricingRoute, /<Protected>/);
  assert.match(pricingPage, /router\.replace\('\/firm\/pricing'\)/);
  assert.doesNotMatch(firmAdminPage, /plan:\s*'firm_seat'/);
});

test('14. Live Supabase compatibility: create_firm_organization sets invited_email and pgvector resolves under extensions schema', () => {
  const mig1 = read('supabase/migrations/20261226190000_draftee2_firm_foundation.sql');
  const mig2 = read('supabase/migrations/20261226193000_draftee2_firm_modules.sql');

  // Every INSERT INTO public.organization_members in migration 1 must supply invited_email (NOT NULL, no default in prod)
  const memberInserts = [...mig1.matchAll(/INSERT\s+INTO\s+public\.organization_members\s*\(([\s\S]*?)\)\s*VALUES\s*\(([\s\S]*?)\);/gi)];
  assert.equal(memberInserts.length, 2, 'Expected create_firm_organization and accept_firm_organization_invitation inserts');
  for (const [, cols, vals] of memberInserts) {
    assert.match(cols, /\binvited_email\b/);
    assert.doesNotMatch(vals, /''\s*,/);
  }
  assert.match(mig1, /FROM\s+auth\.users\s+u\s+WHERE\s+u\.id\s*=\s*p_owner_id;/);
  assert.match(mig1, /MESSAGE\s*=\s*'owner_email_required'/);
  // Existing firm seats_total and drafts_limit must be preserved during backfill
  assert.match(mig1, /COALESCE\(o\.seats_total,\s*5\)/);
  assert.match(mig1, /COALESCE\(o\.drafts_limit,\s*500\)/);
  assert.doesNotMatch(mig1, /autopay_subscriptions/i);

  // pgvector must install into extensions schema and remain schema-qualified under SET search_path = ''
  assert.match(mig2, /CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+vector\s+WITH\s+SCHEMA\s+extensions;/);
  assert.match(mig2, /embedding\s+extensions\.vector\(768\)/);
  assert.match(mig2, /USING\s+hnsw\s*\(embedding\s+extensions\.vector_cosine_ops\)/);
  assert.match(mig2, /p_query_embedding\s+extensions\.vector\(768\)/);
  assert.match(mig2, /SET\s+search_path\s*=\s*''/);
  const distanceOps = mig2.match(/OPERATOR\(extensions\.<=>\)/g) ?? [];
  assert.equal(distanceOps.length, 2, 'Expected both SELECT and ORDER BY to use OPERATOR(extensions.<=>)');
  assert.doesNotMatch(mig2, /embedding\s*<=>\s*p_query_embedding/);
  assert.match(mig2, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.match_firm_knowledge\(uuid,\s*uuid,\s*extensions\.vector,\s*uuid,\s*boolean,\s*integer\)/);
  assert.match(mig2, /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.match_firm_knowledge\(uuid,\s*uuid,\s*extensions\.vector,\s*uuid,\s*boolean,\s*integer\)/);
  assert.doesNotMatch(mig2, /autopay_subscriptions/i);
});

test('15. Pre-production hardening: M1 plan_started_at NULL guards, L1 explicit SELECT grant, and L5 safe rollback docs', () => {
  const mig1 = read('supabase/migrations/20261226190000_draftee2_firm_foundation.sql');
  const mig2 = read('supabase/migrations/20261226193000_draftee2_firm_modules.sql');

  // M1: both quota RPCs must guard plan_started_at IS NULL before plan_started_at > now_at
  const reserveFn = mig1.match(/CREATE OR REPLACE FUNCTION public\.reserve_firm_draft[\s\S]*?\$\$;/);
  const usageFn = mig1.match(/CREATE OR REPLACE FUNCTION public\.get_firm_draft_usage[\s\S]*?\$\$;/);
  assert.ok(reserveFn, 'reserve_firm_draft function missing');
  assert.ok(usageFn, 'get_firm_draft_usage function missing');
  assert.match(reserveFn[0], /OR\s+org_row\.plan_started_at\s+IS\s+NULL\s+OR\s+org_row\.plan_expires_at\s+IS\s+NULL\s+OR\s+org_row\.plan_expires_at\s*<=\s*now_at\s+OR\s+org_row\.plan_started_at\s*>\s*now_at/);
  assert.match(usageFn[0], /OR\s+org_row\.plan_started_at\s+IS\s+NULL\s+OR\s+org_row\.plan_expires_at\s+IS\s+NULL\s+OR\s+org_row\.plan_expires_at\s*<=\s*now_at\s+OR\s+org_row\.plan_started_at\s*>\s*now_at/);
  assert.match(reserveFn[0], /greatest\(1,\s*COALESCE\(org_row\.drafts_limit,\s*500\)\)/);
  assert.match(usageFn[0], /greatest\(1,\s*COALESCE\(org_row\.drafts_limit,\s*500\)\)/);

  // L1: minimum explicit SELECT grant on organization_members without granting writes
  assert.match(mig1, /GRANT\s+SELECT\s+ON\s+TABLE\s+public\.organization_members\s+TO\s+authenticated;/);
  assert.doesNotMatch(mig1, /GRANT\s+(?:ALL|INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)[^;]*organization_members/i);
  assert.doesNotMatch(mig2, /GRANT\s+(?:ALL|INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)[^;]*organization_members/i);
  assert.match(mig1, /CREATE\s+POLICY\s+"Users can view own organization memberships"\s+ON\s+public\.organization_members\s+FOR\s+SELECT\s+TO\s+authenticated\s+USING\s+\(user_id\s*=\s*auth\.uid\(\)\);/);

  // L5: rollback docs separate reversible steps from destructive teardown and include zero DROP TABLE/COLUMN/EXTENSION SQL
  for (const sql of [mig1, mig2]) {
    assert.match(sql, /REVERSIBLE\s*\/\s*NON-DESTRUCTIVE\s+ROLLBACK/i);
    assert.match(sql, /DESTRUCTIVE\s+TEARDOWN\s*\(NOT\s+PROVIDED\s+AS\s+ROLLBACK\s+SQL\)/i);
    assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
    assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i);
    assert.doesNotMatch(sql, /\bDROP\s+EXTENSION\b/i);
  }
  assert.match(mig1, /20261212233000_firm_features_phase_a\.sql/);
  assert.match(mig1, /20261212235000_firm_features_phase_b\.sql/);
  assert.match(mig1, /20261213000500_firm_admin_dashboard_pdfs\.sql/);
  assert.match(mig1, /20261217160000_hearings_case_calendar\.sql/);
  assert.match(mig2, /extensions\.vector/);
});

test('16. W1/W2 RLS hardening and SAFE_ORGANIZATION_EMBED replace organizations(*) in all browser queries', () => {
  const mig1 = read('supabase/migrations/20261226190000_draftee2_firm_foundation.sql');
  const planExpiry = read('src/lib/planExpiry.ts');
  const clientFiles = [
    'src/lib/userAccount.ts',
    'app/draft/[id]/DraftDetailContent.tsx',
    'app/research/ResearchContent.tsx',
    'src/components/DraftGenerator.tsx',
    'src/components/PricingPage.tsx',
    'src/components/ProfilePage.tsx',
  ];

  // W1: legacy {public} organization_members policy dropped, own-row authenticated SELECT kept
  assert.match(mig1, /DROP POLICY IF EXISTS "Users can view members of their org" ON public\.organization_members;/);
  assert.match(mig1, /CREATE POLICY "Users can view own organization memberships"\s+ON public\.organization_members FOR SELECT TO authenticated\s+USING \(user_id = auth\.uid\(\)\);/);

  // W2: legacy {public} organizations policy dropped, replaced with active-member + valid-subscription check
  assert.match(mig1, /DROP POLICY IF EXISTS "Org members can view their org" ON public\.organizations;/);
  assert.match(
    mig1,
    /CREATE POLICY "Active Firm members can view their active org"\s+ON public\.organizations FOR SELECT TO authenticated\s+USING \([\s\S]*?status = 'active'[\s\S]*?refunded_at IS NULL[\s\S]*?plan_started_at IS NOT NULL[\s\S]*?plan_started_at <= pg_catalog\.now\(\)[\s\S]*?plan_expires_at IS NOT NULL[\s\S]*?plan_expires_at > pg_catalog\.now\(\)[\s\S]*?FROM public\.organization_members m[\s\S]*?m\.org_id = organizations\.id[\s\S]*?m\.user_id = auth\.uid\(\)[\s\S]*?m\.status = 'active'[\s\S]*?\);/,
  );

  // Must NOT revoke SELECT on public.organizations in Migration 1 (keeps live afe610a safe during rollout)
  assert.doesNotMatch(mig1, /REVOKE\s+SELECT\s+ON\s+TABLE\s+public\.organizations\b/i);

  // Shared safe embed constant excludes sensitive metadata columns and disambiguates profiles.org_id
  assert.match(
    planExpiry,
    /export const SAFE_ORGANIZATION_EMBED\s*=\s*'organizations!org_id\(id, name, owner_id, seats_total, drafts_limit, plan_started_at, plan_expires_at, refunded_at\)'/,
  );
  assert.doesNotMatch(planExpiry, /SAFE_ORGANIZATION_EMBED[\s\S]*?(email|phone|address|settings_json|ai_instructions|plan_payment_id)/);

  // Every browser query site uses SAFE_ORGANIZATION_EMBED and contains zero organizations(*)
  for (const file of clientFiles) {
    const content = read(file);
    assert.match(content, /SAFE_ORGANIZATION_EMBED/, `Expected SAFE_ORGANIZATION_EMBED in ${file}`);
    assert.doesNotMatch(content, /organizations\(\*\)/, `Unexpected organizations(*) in ${file}`);
  }
});

test('17. All profiles -> organizations embeds disambiguate profiles.org_id (prevents PGRST201 after active_org_id FK)', () => {
  const embedSites = [
    'src/lib/accountSecurityHandlers.ts',
    'src/lib/planExpiry.ts',
    'src/lib/planExpiryServer.ts',
    'src/lib/planExpiryCron.ts',
    'app/api/gemini/route.ts',
  ];

  for (const file of embedSites) {
    const content = read(file);
    assert.match(content, /organizations!org_id\(/, `Expected organizations!org_id(...) in ${file}`);
    assert.doesNotMatch(content, /(?<![!\w])organizations\(/, `Ambiguous organizations(...) embed found in ${file}`);
  }
});
