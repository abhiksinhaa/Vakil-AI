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

const { DRAFT_TYPES, MATTER_SUBTYPES, MATTERS } = await import('../src/data/legalDraftTypes.ts');
const { LEGAL_DOCUMENT_CATALOG, LEGAL_DOCUMENT_CATEGORIES } = await import('../src/data/legalDocumentLibrary.ts');
const { DYNAMIC_DOCUMENTS, normalizeDocumentName } = await import('../src/lib/legal-documents/registry.ts');
const {
  COURT_LEVELS,
  DRAFT_LANGUAGE_OPTIONS,
  DRAFT_LANGUAGE_SCRIPT_INSTRUCTIONS,
  DYNAMIC_DRAFT_OPTIONS,
  INDIAN_STATES,
  LIBRARY_CATEGORY_MATTERS,
  SELECTABLE_MATTERS,
  getMatterDraftOptions,
  resolveFirmDraftSelection,
} = await import('../src/lib/legalDraftingCatalog.ts');
const { handleGenerateFirmDraft, handleMutateFirmDraft } = await import('../src/lib/firm/draftingHandlers.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createMockFirmDb() {
  const future = new Date(Date.now() + 86400_000).toISOString();
  const past = new Date(Date.now() - 86400_000).toISOString();
  const tables = {
    organizations: [
      {
        id: 'firm-a',
        name: 'Sharma Legal LLP',
        owner_id: 'partner-a',
        status: 'active',
        seats_total: 5,
        drafts_limit: 500,
        plan_started_at: past,
        plan_expires_at: future,
        refunded_at: null,
        ai_instructions: 'Use formal Indian court formatting.',
      },
    ],
    organization_roles: [
      { id: 'role-partner', org_id: 'firm-a', slug: 'partner', name: 'Partner' },
      { id: 'role-junior', org_id: 'firm-a', slug: 'junior_associate', name: 'Junior Associate' },
    ],
    organization_role_permissions: [
      { role_id: 'role-partner', org_id: 'firm-a', permission_key: 'drafts.view' },
      { role_id: 'role-partner', org_id: 'firm-a', permission_key: 'drafts.generate' },
      { role_id: 'role-partner', org_id: 'firm-a', permission_key: 'drafts.edit' },
      { role_id: 'role-partner', org_id: 'firm-a', permission_key: 'drafts.review' },
      { role_id: 'role-partner', org_id: 'firm-a', permission_key: 'drafts.approve' },
      { role_id: 'role-junior', org_id: 'firm-a', permission_key: 'drafts.view' },
      { role_id: 'role-junior', org_id: 'firm-a', permission_key: 'drafts.generate' },
      { role_id: 'role-junior', org_id: 'firm-a', permission_key: 'drafts.edit' },
    ],
    organization_members: [
      { id: 'mem-p', org_id: 'firm-a', user_id: 'partner-a', role: 'partner', role_id: 'role-partner', status: 'active' },
      { id: 'mem-j', org_id: 'firm-a', user_id: 'junior-a', role: 'junior_associate', role_id: 'role-junior', status: 'active' },
    ],
    clients: [
      { id: 'cli-1', org_id: 'firm-a', full_name: 'Mehta Industries', city: 'Mumbai', state: 'Maharashtra' },
    ],
    matters: [
      {
        id: 'mat-open',
        org_id: 'firm-a',
        client_id: 'cli-1',
        title: 'Mehta vs Verma',
        practice_area: 'Civil',
        case_type: 'Recovery',
        court_name: 'Bombay High Court',
        state: 'Maharashtra',
        opposite_party: 'Verma Exports',
        access_scope: 'org',
        created_by: 'partner-a',
        assigned_partner: 'partner-a',
      },
    ],
    matter_members: [],
    ethical_walls: [],
    hearings: [],
    firm_templates: [],
    firm_knowledge_sources: [],
    firm_knowledge_chunks: [],
    drafts: [],
    firm_draft_versions: [],
    firm_draft_approvals: [],
    firm_usage_records: [],
    firm_audit_logs: [],
    notifications: [],
  };

  let seq = 1;
  const reserved = [];

  function from(table) {
    tables[table] ??= [];
    let op = 'select';
    let payload = null;
    let isHeadCount = false;
    const filters = [];

    const matches = (row) =>
      filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'gte') return String(row[f.col] ?? '') >= String(f.val);
        if (f.type === 'in') return f.val.includes(row[f.col]);
        return true;
      });

    const api = {
      select(_cols, opts) {
        if (opts?.head && opts?.count === 'exact') isHeadCount = true;
        return api;
      },
      eq(col, val) {
        filters.push({ type: 'eq', col, val });
        return api;
      },
      gte(col, val) {
        filters.push({ type: 'gte', col, val });
        return api;
      },
      in(col, val) {
        filters.push({ type: 'in', col, val });
        return api;
      },
      order() { return api; },
      limit() { return api; },
      insert(val) {
        op = 'insert';
        payload = val;
        return api;
      },
      update(val) {
        op = 'update';
        payload = val;
        return api;
      },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
      then(resolve, reject) { return Promise.resolve(run(false)).then(resolve, reject); },
    };

    function run(single) {
      const rows = tables[table];
      if (op === 'insert') {
        const items = (Array.isArray(payload) ? payload : [payload]).map((item) => ({
          id: item.id || `${table}-${seq++}`,
          ...item,
        }));
        rows.push(...items);
        return { data: single ? items[0] : items, error: null };
      }
      if (op === 'update') {
        const hit = rows.filter(matches);
        for (const r of hit) Object.assign(r, payload);
        return { data: single ? hit[0] ?? null : hit, error: null };
      }
      const found = rows.filter(matches).map((row) => {
        if (table === 'organization_members') {
          return {
            ...row,
            organizations: tables.organizations.find((o) => o.id === row.org_id) ?? null,
            organization_roles: tables.organization_roles.find((r) => r.id === row.role_id) ?? null,
          };
        }
        return { ...row };
      });
      if (isHeadCount) return { data: null, count: found.length, error: null };
      return { data: single ? found[0] ?? null : found, error: null };
    }

    return api;
  }

  return {
    tables,
    reserved,
    from,
    async rpc(name) {
      if (name === 'reserve_firm_draft') {
        const id = `res-${reserved.length + 1}`;
        reserved.push(id);
        return { data: [{ allowed: true, reservation_id: id }], error: null };
      }
      return { data: null, error: null };
    },
  };
}

function buildExpectedFromIndividualSelector() {
  const selectorSource = read('src/components/DraftTypeSelector.tsx');
  const mapMatch = selectorSource.match(/const LIBRARY_CATEGORY_MATTERS: Record<string, string> = \{([\s\S]*?)\};/);
  assert.ok(mapMatch, 'Could not find LIBRARY_CATEGORY_MATTERS in DraftTypeSelector.tsx');
  const parsedMap = Object.fromEntries(
    [...mapMatch[1].matchAll(/'([^']+)':\s*'([^']+)'/g)].map((m) => [m[1], m[2]]),
  );

  const libMatters = LEGAL_DOCUMENT_CATEGORIES.map((category) => ({
    id: parsedMap[category.name] ?? `library-${category.id.toLowerCase()}`,
    label: MATTERS.find((m) => m.id === parsedMap[category.name])?.label ?? category.name,
  }));
  const selectableMatters = [
    ...MATTERS,
    ...libMatters.filter((c) => !MATTERS.some((m) => m.id === c.id)),
  ];

  const existingDropdownNames = new Set(
    Object.entries(MATTER_SUBTYPES)
      .flatMap(([, ids]) =>
        ids.filter((id) => Boolean(DRAFT_TYPES[id])).flatMap((id) => [id, DRAFT_TYPES[id].label]),
      )
      .map(normalizeDocumentName),
  );
  const addedDynamicNames = new Set();
  const dynamicOptions = DYNAMIC_DOCUMENTS.flatMap((doc) => {
    const workflowNames = new Set([doc.name, ...doc.catalogueNames].map(normalizeDocumentName));
    const records = LEGAL_DOCUMENT_CATALOG.filter((record) =>
      [record.name, ...record.aliases].some((name) => workflowNames.has(normalizeDocumentName(name))),
    );
    const record = records.find((r) => r.category === doc.category) ?? records[0];
    if (!record) return [];
    const category = LEGAL_DOCUMENT_CATEGORIES.find((item) => item.name === record.category);
    if (!category) return [];
    const matterId = parsedMap[category.name] ?? `library-${category.id.toLowerCase()}`;
    const names = [doc.key, doc.baselineTypeKey, doc.schemaName, doc.name, ...doc.catalogueNames]
      .filter(Boolean)
      .map(normalizeDocumentName);
    if (names.some((n) => existingDropdownNames.has(n) || addedDynamicNames.has(n))) return [];
    names.forEach((n) => addedDynamicNames.add(n));
    return [{
      id: `dynamic:${doc.key}`,
      label: doc.name,
      matterId,
      subcategory: record.subcategory || 'Other documents',
    }];
  });

  return { parsedMap, selectableMatters, dynamicOptions };
}

test('1. Individual and Firm have identical Legal Matter catalogues', () => {
  const expected = buildExpectedFromIndividualSelector();
  assert.deepEqual(LIBRARY_CATEGORY_MATTERS, expected.parsedMap);
  assert.deepEqual(SELECTABLE_MATTERS, expected.selectableMatters);
  assert.equal(SELECTABLE_MATTERS.length, 13);

  const firmPage = read('src/components/firm/FirmDraftingPage.tsx');
  assert.match(firmPage, /import\s*\{[\s\S]*SELECTABLE_MATTERS[\s\S]*\}\s*from '\.\.\/\.\.\/lib\/legalDraftingCatalog'/);
  assert.match(firmPage, /SELECTABLE_MATTERS\.map\(/);
});

test('2. Individual and Firm have identical Specific Draft Type catalogues and matter relationships', () => {
  const expected = buildExpectedFromIndividualSelector();
  assert.equal(Object.keys(DRAFT_TYPES).length, 126);
  assert.equal(DYNAMIC_DRAFT_OPTIONS.length, 68);
  assert.deepEqual(
    DYNAMIC_DRAFT_OPTIONS.map(({ id, label, matterId, subcategory }) => ({ id, label, matterId, subcategory })),
    expected.dynamicOptions,
  );

  for (const matter of SELECTABLE_MATTERS) {
    const firmOpts = getMatterDraftOptions(matter.id);
    const expectedStaticIds = (MATTER_SUBTYPES[matter.id] || []).filter((id) => Boolean(DRAFT_TYPES[id]));
    const expectedDynamic = expected.dynamicOptions.filter((o) => o.matterId === matter.id);
    assert.deepEqual(firmOpts.staticOptions.map((o) => o.id), expectedStaticIds);
    assert.deepEqual(firmOpts.staticOptions.map((o) => o.label), expectedStaticIds.map((id) => DRAFT_TYPES[id].label));
    assert.deepEqual(
      firmOpts.dynamicOptions.map((o) => ({ id: o.id, label: o.label, subcategory: o.subcategory })),
      expectedDynamic.map(({ id, label, subcategory }) => ({ id, label, subcategory })),
    );
  }

  const totalStaticEntries = SELECTABLE_MATTERS.reduce(
    (sum, m) => sum + getMatterDraftOptions(m.id).staticOptions.length,
    0,
  );
  const totalDynamicEntries = SELECTABLE_MATTERS.reduce(
    (sum, m) => sum + getMatterDraftOptions(m.id).dynamicOptions.length,
    0,
  );
  assert.equal(totalStaticEntries, 160);
  assert.equal(totalDynamicEntries, 68);

  const firmPage = read('src/components/firm/FirmDraftingPage.tsx');
  assert.match(firmPage, /getMatterDraftOptions/);
  assert.match(firmPage, /getActiveFields/);
  assert.match(firmPage, /validateDynamicDocument/);
  assert.doesNotMatch(firmPage, /<input[^>]*value=\{documentType\}/);
});

test('3. Both editions share the exact same 11 languages, states, and court levels', () => {
  assert.deepEqual([...DRAFT_LANGUAGE_OPTIONS], [
    'English',
    'Hindi',
    'Bengali',
    'Tamil',
    'Telugu',
    'Marathi',
    'Gujarati',
    'Kannada',
    'Malayalam',
    'Odia',
    'Assamese',
  ]);
  assert.equal(INDIAN_STATES.length, 37);
  assert.equal(COURT_LEVELS.length, 9);

  for (const lang of DRAFT_LANGUAGE_OPTIONS) {
    assert.ok(DRAFT_LANGUAGE_SCRIPT_INSTRUCTIONS[lang]?.trim(), `Missing script instruction for ${lang}`);
  }

  assert.match(read('src/components/DraftGenerator.tsx'), /DRAFT_LANGUAGE_OPTIONS as LANGUAGE_OPTIONS/);
  assert.match(read('src/components/DynamicDocumentForm.tsx'), /DRAFT_LANGUAGE_OPTIONS as LANGUAGES/);
  const firmPage = read('src/components/firm/FirmDraftingPage.tsx');
  assert.match(firmPage, /DRAFT_LANGUAGE_OPTIONS\.map\(/);
  assert.doesNotMatch(firmPage, /<option value="Hindi">Hindi<\/option>/);
});

test('4. Firm backend accepts the full 228-entry catalogue and rejects unsupported options without fallback', async () => {
  // Verify every single static (160) and dynamic (68) matter->draft-type pair resolves cleanly
  let staticVerified = 0;
  let dynamicVerified = 0;
  for (const matter of SELECTABLE_MATTERS) {
    const opts = getMatterDraftOptions(matter.id);
    for (const s of opts.staticOptions) {
      const resolved = resolveFirmDraftSelection({
        legalMatterId: matter.id,
        draftTypeId: s.id,
        documentType: s.label,
      });
      assert.equal(resolved.ok, true, `Static ${matter.id}/${s.id} should be accepted`);
      assert.equal(resolved.documentType, s.label);
      staticVerified += 1;
    }
    for (const d of opts.dynamicOptions) {
      const resolved = resolveFirmDraftSelection({
        legalMatterId: matter.id,
        draftTypeId: d.id,
        dynamicDocumentKey: d.document.key,
        documentType: d.label,
      });
      assert.equal(resolved.ok, true, `Dynamic ${matter.id}/${d.id} should be accepted`);
      assert.equal(resolved.dynamicDocumentKey, d.document.key);
      dynamicVerified += 1;
    }
  }
  assert.equal(staticVerified, 160);
  assert.equal(dynamicVerified, 68);

  const db = createMockFirmDb();
  const juniorA = async () => ({ id: 'junior-a', email: 'j@firma.in' });
  const callDraft = (body) =>
    handleGenerateFirmDraft(
      new Request('https://draftee.test/api/firm/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId: 'firm-a', ...body }),
      }),
      {
        requireUser: juniorA,
        adminDb: () => db,
        generateText: async () => ({
          text: 'DRAFT TEXT [DATE]',
          model: 'mock',
          inputTokens: 10,
          outputTokens: 20,
        }),
      },
    );

  // Unsupported language, legal matter, draft type, documentType, and matter/type mismatch -> 400 with zero quota consumed
  const badLang = await callDraft({ language: 'French', legalMatterId: 'civil', draftTypeId: 'plaint', facts: 'Facts' });
  assert.equal(badLang.status, 400);
  const badMatter = await callDraft({ legalMatterId: 'unknown-matter', draftTypeId: 'plaint', facts: 'Facts' });
  assert.equal(badMatter.status, 400);
  const badType = await callDraft({ legalMatterId: 'civil', draftTypeId: 'non-existent-type', facts: 'Facts' });
  assert.equal(badType.status, 400);
  const badDocType = await callDraft({ documentType: 'Invented Document XYZ', facts: 'Facts' });
  assert.equal(badDocType.status, 400);
  const mismatched = await callDraft({ legalMatterId: 'criminal', draftTypeId: 'divorce-petition', facts: 'Facts' });
  assert.equal(mismatched.status, 400);
  assert.equal(db.reserved.length, 0);

  // Dynamic document validation: missing required fields rejected with 400; complete fields succeed
  const dynOption = DYNAMIC_DRAFT_OPTIONS.find((o) => o.matterId === 'library-tax');
  assert.ok(dynOption, 'Expected a dynamic document under library-tax');
  const dynMissing = await callDraft({
    legalMatterId: dynOption.matterId,
    draftTypeId: dynOption.id,
    dynamicDocumentKey: dynOption.document.key,
    documentType: dynOption.label,
    dynamicFields: {},
  });
  assert.equal(dynMissing.status, 400);

  const validDynamicFields = Object.fromEntries(
    dynOption.document.fields
      .filter((f) => f.required && !f.showWhen)
      .map((f) => [
        f.id,
        f.type === 'number'
          ? '1000'
          : f.type === 'date'
            ? '2026-06-01'
            : f.type === 'select'
              ? f.options?.[0] || 'Option'
              : 'Provided detail for test',
      ]),
  );
  const dynOk = await callDraft({
    legalMatterId: dynOption.matterId,
    draftTypeId: dynOption.id,
    dynamicDocumentKey: dynOption.document.key,
    documentType: dynOption.label,
    dynamicFields: validDynamicFields,
    language: 'Bengali',
  });
  assert.equal(dynOk.status, 201);
  const dynJson = await dynOk.json();
  assert.equal(dynJson.draft.document_type, dynOption.label);
  assert.equal(dynJson.draft.generation_metadata.dynamicDocumentKey, dynOption.document.key);
  assert.equal(dynJson.draft.generation_metadata.language, 'Bengali');
});

test('5. All 11 languages pass language name and script instructions into AI generation prompts', async () => {
  const db = createMockFirmDb();
  const juniorA = async () => ({ id: 'junior-a', email: 'j@firma.in' });

  for (const language of DRAFT_LANGUAGE_OPTIONS) {
    let captured = null;
    const res = await handleGenerateFirmDraft(
      new Request('https://draftee.test/api/firm/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: 'firm-a',
          legalMatterId: 'criminal',
          draftTypeId: 'anticipatory-bail',
          documentType: 'Anticipatory Bail',
          language,
          incidentTiming: 'before',
          facts: 'Apprehension of arrest in a disputed transaction.',
        }),
      }),
      {
        requireUser: juniorA,
        adminDb: () => db,
        generateText: async (params) => {
          captured = params;
          return { text: `GENERATED IN ${language} [DATE]`, model: 'mock', inputTokens: 15, outputTokens: 25 };
        },
      },
    );
    assert.equal(res.status, 201, `Expected 201 for language ${language}`);
    assert.ok(captured.systemPrompt.includes(language), `systemPrompt missing ${language}`);
    assert.ok(
      captured.systemPrompt.includes(DRAFT_LANGUAGE_SCRIPT_INSTRUCTIONS[language]),
      `systemPrompt missing script instruction for ${language}`,
    );
    assert.ok(captured.userPrompt.includes(language), `userPrompt missing ${language}`);
    assert.ok(captured.userPrompt.includes('IPC, CrPC, and Indian Evidence Act'));
    const json = await res.json();
    assert.equal(json.draft.generation_metadata.language, language);
  }
});

test('6. Existing Firm matter association, approval workflow, and version invalidation remain functional', async () => {
  const db = createMockFirmDb();
  const juniorA = async () => ({ id: 'junior-a', email: 'j@firma.in' });
  const partnerA = async () => ({ id: 'partner-a', email: 'p@firma.in' });

  let captured = null;
  const genRes = await handleGenerateFirmDraft(
    new Request('https://draftee.test/api/firm/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: 'firm-a',
        title: 'Civil Plaint - Mehta vs Verma',
        legalMatterId: 'civil',
        draftTypeId: 'plaint',
        mode: 'matter_context',
        matterId: 'mat-open',
        language: 'Marathi',
        state: 'Maharashtra',
        courtLevel: 'High Court',
        incidentTiming: 'after',
        facts: 'Commercial recovery claim for unpaid invoice dated 2025-02-10.',
      }),
    }),
    {
      requireUser: juniorA,
      adminDb: () => db,
      generateText: async (params) => {
        captured = params;
        return { text: 'PLAINT DRAFT [COURT NAME]', model: 'mock', inputTokens: 30, outputTokens: 60 };
      },
    },
  );
  assert.equal(genRes.status, 201);
  assert.ok(captured.userPrompt.includes('Mehta vs Verma'));
  assert.ok(captured.userPrompt.includes('Jurisdiction State: Maharashtra'));
  assert.ok(captured.userPrompt.includes('Court Level: High Court'));
  assert.ok(captured.userPrompt.includes('REQUIRED STRUCTURE:'));
  assert.ok(captured.userPrompt.includes('Plaintiff particulars'));

  const genJson = await genRes.json();
  assert.equal(genJson.draft.org_id, 'firm-a');
  assert.equal(genJson.draft.matter_id, 'mat-open');
  assert.equal(genJson.draft.approval_status, 'DRAFT');
  assert.equal(genJson.draft.document_type, 'Plaint');
  assert.equal(genJson.draft.generation_metadata.legalMatterId, 'civil');
  assert.equal(genJson.draft.generation_metadata.draftTypeId, 'plaint');
  assert.equal(genJson.draft.generation_metadata.language, 'Marathi');

  const draftId = genJson.draft.id;
  const submitRes = await handleMutateFirmDraft(
    new Request(`https://draftee.test/api/firm/drafts/${draftId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', action: 'submit_review', reviewerId: 'partner-a' }),
    }),
    draftId,
    { requireUser: juniorA, adminDb: () => db },
  );
  assert.equal((await submitRes.json()).draft.approval_status, 'IN_REVIEW');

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

  const editedRes = await handleMutateFirmDraft(
    new Request(`https://draftee.test/api/firm/drafts/${draftId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'firm-a', action: 'save_version', content: 'Updated plaint v2' }),
    }),
    draftId,
    { requireUser: juniorA, adminDb: () => db },
  );
  const edited = await editedRes.json();
  assert.equal(edited.draft.current_version, 2);
  assert.equal(edited.draft.approval_status, 'DRAFT');
});
