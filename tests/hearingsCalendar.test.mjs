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

const { CASE_TYPES, filterCaseTypes } = await import('../src/data/caseTypes.ts');
const {
  classifyHearingBucket,
  groupHearingsByIstDate,
  parseCaseReference,
} = await import('../src/lib/caseParsing.ts');
const {
  handleCreateCase,
  handleListHearings,
  handleUpdateHearing,
} = await import('../src/lib/caseHearingHandlers.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createFakeDb(initial = {}) {
  const state = {
    profiles: [...(initial.profiles || [])],
    matters: [...(initial.matters || [])],
    cases: [...(initial.cases || [])],
    hearings: [...(initial.hearings || [])],
    organizations: [...(initial.organizations || [])],
    organization_members: [...(initial.organization_members || [])],
  };
  let counter = 1;

  function from(table) {
    let op = 'select';
    let payload = null;
    const filters = [];

    const api = {
      select() {
        return this;
      },
      eq(field, value) {
        filters.push({ op: 'eq', field, value });
        return this;
      },
      is(field, value) {
        filters.push({ op: 'is', field, value });
        return this;
      },
      order() {
        return this;
      },
      insert(value) {
        op = 'insert';
        payload = value;
        return this;
      },
      update(value) {
        op = 'update';
        payload = value;
        return this;
      },
      delete() {
        op = 'delete';
        return this;
      },
      _matches(row) {
        return filters.every((f) => {
          if (f.op === 'is') return row[f.field] == null && f.value === null;
          return row[f.field] === f.value;
        });
      },
      async maybeSingle() {
        const list = (state[table] || []).filter((row) => this._matches(row));
        return { data: list[0] || null, error: null };
      },
      async single() {
        if (op === 'insert') {
          const row = { id: `${table}-${counter++}`, ...payload };
          state[table].push(row);
          return { data: row, error: null };
        }
        if (op === 'update') {
          const target = state[table].find((row) => this._matches(row));
          if (!target) return { data: null, error: { message: 'Not found' } };
          Object.assign(target, payload);
          return { data: target, error: null };
        }
        const list = (state[table] || []).filter((row) => this._matches(row));
        return { data: list[0] || null, error: null };
      },
      then(resolve) {
        if (op === 'delete') {
          state[table] = state[table].filter((row) => !this._matches(row));
          return resolve({ data: null, error: null });
        }
        const data = (state[table] || []).filter((row) => this._matches(row));
        return resolve({ data, error: null });
      },
    };

    return api;
  }

  return { state, from };
}

test('parseCaseReference splits combined case strings like "CS 531/2026"', () => {
  assert.deepEqual(parseCaseReference('CS 531/2026'), {
    caseTypeCode: 'CS',
    caseNumber: '531',
    caseYear: '2026',
  });

  assert.deepEqual(parseCaseReference('WP_C 1042/2025'), {
    caseTypeCode: 'WP_C',
    caseNumber: '1042',
    caseYear: '2025',
  });

  assert.deepEqual(parseCaseReference('aba 88-2026'), {
    caseTypeCode: 'ABA',
    caseNumber: '88',
    caseYear: '2026',
  });
});

test('case type search matches by code and by name and keeps OTHER last', () => {
  assert.ok(CASE_TYPES.length >= 130);
  assert.equal(CASE_TYPES[CASE_TYPES.length - 1].code, 'OTHER');

  const byCode = filterCaseTypes('CS');
  assert.ok(byCode.some((item) => item.code === 'CS' && item.name === 'Civil Suit'));
  assert.equal(byCode[byCode.length - 1].code, 'OTHER');

  const byName = filterCaseTypes('Anticipatory Bail');
  assert.ok(byName.some((item) => item.code === 'ABA'));
  assert.equal(byName[byName.length - 1].code, 'OTHER');
});

test('hearing grouping respects IST day boundaries (18:29 UTC vs 18:30 UTC)', () => {
  // 2026-12-17T18:29:00Z is 2026-12-17 23:59 IST
  const beforeIstMidnight = new Date('2026-12-17T18:29:00.000Z');
  assert.equal(classifyHearingBucket('2026-12-17', beforeIstMidnight), 'Today');
  assert.equal(classifyHearingBucket('2026-12-18', beforeIstMidnight), 'Tomorrow');
  assert.equal(classifyHearingBucket('2026-12-16', beforeIstMidnight), 'Overdue');
  assert.equal(classifyHearingBucket('2026-12-22', beforeIstMidnight), 'This week');
  assert.equal(classifyHearingBucket('2026-12-29', beforeIstMidnight), 'Later');

  // 2026-12-17T18:30:00Z is 2026-12-18 00:00 IST
  const afterIstMidnight = new Date('2026-12-17T18:30:00.000Z');
  assert.equal(classifyHearingBucket('2026-12-17', afterIstMidnight), 'Overdue');
  assert.equal(classifyHearingBucket('2026-12-18', afterIstMidnight), 'Today');
  assert.equal(classifyHearingBucket('2026-12-19', afterIstMidnight), 'Tomorrow');

  const grouped = groupHearingsByIstDate(
    [
      { id: '1', hearing_date: '2026-12-17' },
      { id: '2', hearing_date: '2026-12-18' },
      { id: '3', hearing_date: '2026-12-19' },
      { id: '4', hearing_date: '2026-12-24' },
      { id: '5', hearing_date: '2027-01-10' },
    ],
    afterIstMidnight,
  );
  assert.equal(grouped.Overdue.length, 1);
  assert.equal(grouped.Today.length, 1);
  assert.equal(grouped.Tomorrow.length, 1);
  assert.equal(grouped['This week'].length, 1);
  assert.equal(grouped.Later.length, 1);
});

test('unauthenticated requests to case and hearing handlers are rejected with 401', async () => {
  const deps = {
    requireUser: async () => {
      throw new Error('No token provided');
    },
    adminDb: () => createFakeDb(),
  };

  const listRes = await handleListHearings(new Request('http://localhost/api/hearings'), deps);
  assert.equal(listRes.status, 401);

  const createRes = await handleCreateCase(
    new Request('http://localhost/api/cases', { method: 'POST', body: '{}' }),
    deps,
  );
  assert.equal(createRes.status, 401);

  const updateRes = await handleUpdateHearing(
    new Request('http://localhost/api/hearings/h-1', { method: 'PATCH', body: '{"status":"confirmed"}' }),
    'h-1',
    deps,
  );
  assert.equal(updateRes.status, 401);
});

test('cases and hearings enforce cross-user isolation and server-owned fields', async () => {
  const db = createFakeDb({
    profiles: [
      { id: 'user-a', org_id: null, plan: 'free' },
      { id: 'user-b', org_id: null, plan: 'free' },
    ],
  });

  const makeDeps = (userId) => ({
    requireUser: async () => ({ id: userId }),
    adminDb: () => db,
  });

  // User A creates a case with an initial hearing
  const createRes = await handleCreateCase(
    new Request('http://localhost/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        courtCategory: 'High Court',
        state: 'Delhi',
        caseTypeCode: 'WP_C',
        caseNumber: '123',
        caseYear: 2026,
        petitionerName: 'Party One',
        respondentName: 'State of Delhi',
        nextHearingDate: '2026-12-20',
        nextHearingTime: '10:30',
        status: 'tentative',
        provider: 'untrusted-client-value',
      }),
    }),
    makeDeps('user-a'),
  );
  assert.equal(createRes.status, 201);
  const createdBody = await createRes.json();
  assert.ok(createdBody.id);
  assert.ok(createdBody.hearingId);
  assert.equal(db.state.cases[0].provider, 'manual');
  assert.equal(db.state.cases[0].user_id, 'user-a');

  // User B cannot see User A's hearings
  const listB = await handleListHearings(new Request('http://localhost/api/hearings'), makeDeps('user-b'));
  assert.equal(listB.status, 200);
  const listBBody = await listB.json();
  assert.equal(listBBody.hearings.length, 0);

  // User B cannot confirm/reschedule User A's hearing
  const patchB = await handleUpdateHearing(
    new Request(`http://localhost/api/hearings/${createdBody.hearingId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    }),
    createdBody.hearingId,
    makeDeps('user-b'),
  );
  assert.equal(patchB.status, 404);

  // User A can list and confirm their own hearing
  const patchA = await handleUpdateHearing(
    new Request(`http://localhost/api/hearings/${createdBody.hearingId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    }),
    createdBody.hearingId,
    makeDeps('user-a'),
  );
  assert.equal(patchA.status, 200);

  const listA = await handleListHearings(new Request('http://localhost/api/hearings'), makeDeps('user-a'));
  const listABody = await listA.json();
  assert.equal(listABody.hearings.length, 1);
  assert.equal(listABody.hearings[0].status, 'confirmed');
  assert.equal(listABody.hearings[0].caseTitle, 'Party One v State of Delhi');
});

test('SQL migration enables owner-only RLS on cases and revokes dangerous grants', () => {
  const migration = read('supabase/migrations/20261217160000_hearings_case_calendar.sql');
  assert.match(migration, /ALTER TABLE public\.cases ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.cases FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public\.cases FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /CREATE POLICY "Users can view own personal cases"/);
  assert.match(migration, /auth\.uid\(\) = user_id AND org_id IS NULL AND created_by IS NULL/);
  assert.match(migration, /-- Non-destructive rollback:/);
});

test('tapping Hearings on Home links to /hearings instead of /matters or Add Matter', () => {
  const dashboard = read('src/components/Dashboard.tsx');
  assert.match(dashboard, /<Link href="\/hearings"[^>]*>[\s\S]*?Hearings/);
  assert.doesNotMatch(dashboard, /<Link href="\/matters"[^>]*>[\s\S]*?Hearings/);
  assert.doesNotMatch(dashboard, /AddMatterModal/);

  const hearingsPage = read('src/components/HearingsPage.tsx');
  assert.match(hearingsPage, /Add your first case/);
  assert.match(hearingsPage, /href="\/hearings\/new"/);

  const addCasePage = read('src/components/AddCasePage.tsx');
  assert.match(addCasePage, /CaseTypePicker/);
  assert.doesNotMatch(addCasePage, /search by CNR/i);
  assert.doesNotMatch(addCasePage, /search by advocate/i);
});
