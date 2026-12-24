import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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
  buildTaskReminderSummary,
  handleAdminSendNotification,
  handleDailyTaskReminderCron,
  handleDeletePushSubscription,
  handleGetNotificationPreferences,
  handleListNotifications,
  handleMarkNotificationsRead,
  handleUpdateNotificationPreferences,
  handleUpsertPushSubscription,
  sendNotificationAndPush,
} = await import('../src/lib/notificationsServer.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createNotificationsMockDb({
  notifications = [],
  notification_reads = [],
  push_subscriptions = [],
  notification_preferences = [],
  tasks = [],
} = {}) {
  const tables = {
    notifications: [...notifications],
    notification_reads: [...notification_reads],
    push_subscriptions: [...push_subscriptions],
    notification_preferences: [...notification_preferences],
    tasks: [...tasks],
  };
  let idSeq = 1;

  function applyFilters(rows, filters) {
    return rows.filter((row) => filters.every((fn) => fn(row)));
  }

  return {
    tables,
    from(table) {
      const filters = [];
      let orderCol = null;
      let orderAsc = true;
      let limitCount = null;
      let mode = 'select';
      let insertPayload = null;
      let updatePayload = null;

      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          mode = 'insert';
          insertPayload = payload;
          return builder;
        },
        upsert(payload) {
          mode = 'upsert';
          insertPayload = payload;
          return builder;
        },
        update(payload) {
          mode = 'update';
          updatePayload = payload;
          return builder;
        },
        delete() {
          mode = 'delete';
          return builder;
        },
        eq(col, val) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        in(col, vals) {
          const set = new Set(vals);
          filters.push((row) => set.has(row[col]));
          return builder;
        },
        not(col, op, val) {
          if (op === 'is' && val === null) {
            filters.push((row) => row[col] != null);
          }
          return builder;
        },
        or(expr) {
          if (expr.includes('user_id.is.null')) {
            const match = expr.match(/user_id\.eq\.([^,]+)/);
            const uid = match ? match[1] : null;
            filters.push((row) => row.user_id === null || (uid && row.user_id === uid));
          }
          return builder;
        },
        order(col, opts = {}) {
          orderCol = col;
          orderAsc = opts.ascending !== false;
          return builder;
        },
        limit(count) {
          limitCount = count;
          return builder;
        },
        async maybeSingle() {
          const rows = applyFilters(tables[table] || [], filters);
          return { data: rows[0] ?? null, error: null };
        },
        async single() {
          const res = await exec();
          const row = Array.isArray(res.data) ? res.data[0] : res.data;
          return { data: row ?? null, error: res.error };
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        },
      };

      async function exec() {
        const rows = tables[table];
        if (!rows) return { data: [], error: null };

        if (mode === 'insert') {
          const items = Array.isArray(insertPayload) ? insertPayload : [insertPayload];
          const saved = [];
          for (const item of items) {
            if (table === 'notifications' && item.dedupe_key && item.user_id) {
              const dup = rows.find(
                (r) => r.user_id === item.user_id && r.dedupe_key === item.dedupe_key,
              );
              if (dup) return { data: null, error: { code: '23505', message: 'duplicate key' } };
            }
            const next = { id: item.id || `${table}-${idSeq++}`, ...item };
            rows.push(next);
            saved.push(next);
          }
          return { data: saved, error: null };
        }

        if (mode === 'upsert') {
          const items = Array.isArray(insertPayload) ? insertPayload : [insertPayload];
          const saved = [];
          for (const item of items) {
            let idx = -1;
            if (table === 'notification_reads') {
              idx = rows.findIndex(
                (r) => r.notification_id === item.notification_id && r.user_id === item.user_id,
              );
            } else if (table === 'notification_preferences') {
              idx = rows.findIndex((r) => r.user_id === item.user_id);
            } else if (table === 'push_subscriptions') {
              idx = rows.findIndex((r) => r.endpoint === item.endpoint);
            }
            if (idx >= 0) {
              rows[idx] = { ...rows[idx], ...item };
              saved.push(rows[idx]);
            } else {
              const next = { id: item.id || `${table}-${idSeq++}`, ...item };
              rows.push(next);
              saved.push(next);
            }
          }
          return { data: saved, error: null };
        }

        if (mode === 'update') {
          const matched = applyFilters(rows, filters);
          for (const item of matched) Object.assign(item, updatePayload);
          return { data: matched, error: null };
        }

        if (mode === 'delete') {
          const remaining = [];
          const removed = [];
          for (const row of rows) {
            if (filters.every((fn) => fn(row))) removed.push(row);
            else remaining.push(row);
          }
          tables[table] = remaining;
          return { data: removed, error: null };
        }

        let out = applyFilters(rows, filters);
        if (orderCol) {
          out = [...out].sort((a, b) => {
            const cmp = String(a[orderCol] ?? '').localeCompare(String(b[orderCol] ?? ''));
            return orderAsc ? cmp : -cmp;
          });
        }
        if (typeof limitCount === 'number') {
          out = out.slice(0, limitCount);
        }
        return { data: out, error: null };
      }

      return builder;
    },
  };
}

test('notification API handlers return 401 when unauthenticated and 403 for non-admin', async () => {
  const db = createNotificationsMockDb();
  const rejectUser = async () => {
    throw new Error('Unauthorized');
  };

  assert.equal((await handleListNotifications(new Request('http://localhost/api/notifications'), { requireUser: rejectUser, adminDb: () => db })).status, 401);
  assert.equal((await handleMarkNotificationsRead(new Request('http://localhost/api/notifications/read', { method: 'POST', body: '{}' }), { requireUser: rejectUser, adminDb: () => db })).status, 401);
  assert.equal((await handleGetNotificationPreferences(new Request('http://localhost/api/notifications/preferences'), { requireUser: rejectUser, adminDb: () => db })).status, 401);
  assert.equal((await handleUpdateNotificationPreferences(new Request('http://localhost/api/notifications/preferences', { method: 'PATCH', body: '{}' }), { requireUser: rejectUser, adminDb: () => db })).status, 401);
  assert.equal((await handleUpsertPushSubscription(new Request('http://localhost/api/push/subscribe', { method: 'POST', body: '{}' }), { requireUser: rejectUser, adminDb: () => db })).status, 401);
  assert.equal((await handleDeletePushSubscription(new Request('http://localhost/api/push/subscribe', { method: 'DELETE', body: '{}' }), { requireUser: rejectUser, adminDb: () => db })).status, 401);
  assert.equal((await handleAdminSendNotification(new Request('http://localhost/api/admin/notifications', { method: 'POST', body: '{}' }), { requireUser: rejectUser, adminDb: () => db })).status, 401);

  const nonAdminRes = await handleAdminSendNotification(
    new Request('http://localhost/api/admin/notifications', {
      method: 'POST',
      body: JSON.stringify({ title: 'Offer', body: 'Test', category: 'offer' }),
    }),
    {
      requireUser: async () => ({ id: 'user-a', email: 'lawyer@example.com' }),
      adminDb: () => db,
      adminEmails: ['admin@draftee.in'],
    },
  );
  assert.equal(nonAdminRes.status, 403);
});

test('notifications enforce cross-user isolation on listing, read receipts, and subscription deletion', async () => {
  const db = createNotificationsMockDb({
    notifications: [
      { id: 'n-alice', user_id: 'alice', category: 'task_reminder', title: 'Alice Task', body: 'Due today', link: '/tasks', created_at: '2026-12-24T04:00:00.000Z' },
      { id: 'n-bob', user_id: 'bob', category: 'task_reminder', title: 'Bob Secret Task', body: 'Private', link: '/tasks', created_at: '2026-12-24T04:01:00.000Z' },
      { id: 'n-all', user_id: null, category: 'product_update', title: 'All Users Update', body: 'Whats new', link: '/dashboard', created_at: '2026-12-24T04:02:00.000Z' },
    ],
    push_subscriptions: [
      { id: 'sub-bob', user_id: 'bob', endpoint: 'https://push.example/bob', p256dh: 'b'.repeat(24), auth: 'a'.repeat(12) },
    ],
  });

  const aliceListRes = await handleListNotifications(
    new Request('http://localhost/api/notifications'),
    { requireUser: async () => ({ id: 'alice' }), adminDb: () => db },
  );
  assert.equal(aliceListRes.status, 200);
  const aliceBody = await aliceListRes.json();
  assert.deepEqual(aliceBody.notifications.map((n) => n.id), ['n-all', 'n-alice']);
  assert.equal(aliceBody.unreadCount, 2);

  // Alice cannot mark Bob's notification read
  const crossReadRes = await handleMarkNotificationsRead(
    new Request('http://localhost/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify({ notificationId: 'n-bob' }),
    }),
    { requireUser: async () => ({ id: 'alice' }), adminDb: () => db },
  );
  assert.equal(crossReadRes.status, 404);
  assert.equal(db.tables.notification_reads.length, 0);

  // Alice cannot delete Bob's push subscription
  const crossDeleteSub = await handleDeletePushSubscription(
    new Request('http://localhost/api/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint: 'https://push.example/bob' }),
    }),
    { requireUser: async () => ({ id: 'alice' }), adminDb: () => db },
  );
  assert.equal(crossDeleteSub.status, 200);
  assert.equal(db.tables.push_subscriptions.length, 1);
});

test('cron endpoint rejects missing/wrong CRON_SECRET and sends one deduplicated summary per user', async () => {
  const db = createNotificationsMockDb({
    tasks: [
      { id: 't1', user_id: 'user-1', title: 'File affidavit', due_date: '2026-12-23', status: 'pending' },
      { id: 't2', user_id: 'user-1', title: 'Draft reply', due_date: '2026-12-26', status: 'pending' },
      { id: 't3', user_id: 'user-2', title: 'Muted task', due_date: '2026-12-24', status: 'pending' },
    ],
    notification_preferences: [
      { user_id: 'user-1', task_reminders: true, product_updates: false },
      { user_id: 'user-2', task_reminders: false, product_updates: true },
    ],
    push_subscriptions: [
      { id: 's1', user_id: 'user-1', endpoint: 'https://push.example/u1', p256dh: 'p'.repeat(24), auth: 'k'.repeat(12) },
      { id: 's2', user_id: 'user-2', endpoint: 'https://push.example/u2', p256dh: 'q'.repeat(24), auth: 'm'.repeat(12) },
    ],
  });

  const pushedEndpoints = [];
  const deps = {
    adminDb: () => db,
    cronSecret: 'super-secret-cron-token',
    vapidPublicKey: 'pub',
    vapidPrivateKey: 'priv',
    now: () => new Date('2026-12-24T03:30:00.000Z'), // 09:00 IST on 2026-12-24
    sendPush: async (sub) => {
      pushedEndpoints.push(sub.endpoint);
    },
  };

  assert.equal((await handleDailyTaskReminderCron(new Request('http://localhost/api/cron/task-reminders'), deps)).status, 401);
  assert.equal((await handleDailyTaskReminderCron(new Request('http://localhost/api/cron/task-reminders', { headers: { Authorization: 'Bearer wrong' } }), deps)).status, 401);

  const firstRun = await handleDailyTaskReminderCron(
    new Request('http://localhost/api/cron/task-reminders', {
      headers: { Authorization: 'Bearer super-secret-cron-token' },
    }),
    deps,
  );
  assert.equal(firstRun.status, 200);
  const firstBody = await firstRun.json();
  assert.equal(firstBody.dateIst, '2026-12-24');
  assert.equal(firstBody.createdCount, 1);
  assert.equal(firstBody.pushedCount, 1);
  assert.deepEqual(pushedEndpoints, ['https://push.example/u1']);
  assert.match(db.tables.notifications[0].title, /Pending tasks reminder \(2\)/);
  assert.match(db.tables.notifications[0].body, /1 overdue, 1 upcoming \(2 days left\)/);

  // Second run same day produces no duplicate notification or push
  const secondRun = await handleDailyTaskReminderCron(
    new Request('http://localhost/api/cron/task-reminders', {
      headers: { Authorization: 'Bearer super-secret-cron-token' },
    }),
    deps,
  );
  assert.equal(secondRun.status, 200);
  const secondBody = await secondRun.json();
  assert.equal(secondBody.createdCount, 0);
  assert.equal(secondBody.skippedDuplicateCount, 1);
  assert.equal(db.tables.notifications.length, 1);
});

test('sendNotificationAndPush batches pushes, enforces product_updates opt-in, and deletes expired subscriptions', async () => {
  const db = createNotificationsMockDb({
    notification_preferences: [
      { user_id: 'opted-in-1', task_reminders: true, product_updates: true },
      { user_id: 'opted-in-2', task_reminders: true, product_updates: true },
      { user_id: 'default-off', task_reminders: true, product_updates: false },
    ],
    push_subscriptions: [
      { id: 'sub-1', user_id: 'opted-in-1', endpoint: 'https://push.example/1', p256dh: '1'.repeat(24), auth: 'a'.repeat(12) },
      { id: 'sub-2', user_id: 'opted-in-2', endpoint: 'https://push.example/2', p256dh: '2'.repeat(24), auth: 'b'.repeat(12) },
      { id: 'sub-3', user_id: 'opted-in-2', endpoint: 'https://push.example/expired', p256dh: '3'.repeat(24), auth: 'c'.repeat(12) },
      { id: 'sub-4', user_id: 'default-off', endpoint: 'https://push.example/no-offers', p256dh: '4'.repeat(24), auth: 'd'.repeat(12) },
    ],
  });

  const pushed = [];
  const res = await handleAdminSendNotification(
    new Request('http://localhost/api/admin/notifications', {
      method: 'POST',
      body: JSON.stringify({
        category: 'product_update',
        title: 'New High Court Templates',
        body: 'Check out the updated library.',
        link: '/library',
      }),
    }),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'admin@draftee.in' }),
      adminDb: () => db,
      adminEmails: ['admin@draftee.in'],
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      batchSize: 2,
      sendPush: async (sub) => {
        pushed.push(sub.endpoint);
        if (sub.endpoint.endsWith('/expired')) {
          const err = new Error('Gone');
          err.statusCode = 410;
          throw err;
        }
      },
    },
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pushedCount, 2);
  assert.equal(body.deletedExpiredCount, 1);
  assert.equal(pushed.includes('https://push.example/no-offers'), false);
  assert.equal(db.tables.push_subscriptions.some((s) => s.id === 'sub-3'), false);
  assert.equal(db.tables.push_subscriptions.length, 3);
});

test('migration, cron config, service worker, manifest, and UI components uphold web push requirements', () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  const migration = read('supabase/migrations/20261224120000_web_push_notifications.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notifications/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notification_reads/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.push_subscriptions/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notification_preferences/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /auth\.uid\(\) = user_id/);

  const vercelJson = JSON.parse(read('vercel.json'));
  assert.equal(vercelJson.crons[0].path, '/api/cron/task-reminders');
  assert.equal(vercelJson.crons[0].schedule, '30 3 * * *');

  assert.match(read('public/sw.js'), /addEventListener\('push'/);
  assert.match(read('public/sw.js'), /addEventListener\('notificationclick'/);
  assert.match(read('public/manifest.json'), /"display":\s*"standalone"/);

  assert.match(read('src/components/AddTaskModal.tsx'), /notifyTaskSaved\(\)/);
  assert.match(read('src/components/Dashboard.tsx'), /PushNotificationBanner/);
  assert.match(read('src/components/NotificationPrompt.tsx'), /Add to Home Screen/);
  assert.match(read('src/components/ProfilePage.tsx'), /Toggle task reminders/);
  assert.match(read('src/components/ProfilePage.tsx'), /Toggle product updates/);
  assert.match(read('src/components/NotificationBell.tsx'), /Refresh notifications/);
});
