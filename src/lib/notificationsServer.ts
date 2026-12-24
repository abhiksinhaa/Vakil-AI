import crypto from 'node:crypto';
import { sendNotification } from 'web-push';
import { getIstDateKey } from './plans';

export type NotificationCategory = 'task_reminder' | 'product_update' | 'offer' | 'general';

export interface NotificationRow {
  id: string;
  user_id: string | null;
  category: NotificationCategory;
  title: string;
  body: string;
  link: string;
  dedupe_key?: string | null;
  created_at: string;
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface NotificationPreferencesRow {
  user_id: string;
  task_reminders: boolean;
  product_updates: boolean;
  updated_at?: string;
}

export type PushSenderFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options?: { vapidDetails?: { subject: string; publicKey: string; privateKey: string } },
) => Promise<unknown>;

export interface NotificationServerDeps {
  adminDb: () => any;
  requireUser?: (req: Request) => Promise<{ id: string; email?: string | null }>;
  sendPush?: PushSenderFn;
  vapidPublicKey?: string;
  vapidPrivateKey?: string;
  vapidSubject?: string;
  batchSize?: number;
  now?: () => Date;
  cronSecret?: string;
  adminEmails?: string[];
}

export const DEFAULT_PREFERENCES = {
  task_reminders: true,
  product_updates: false,
} as const;

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export function sanitizeNotificationLink(rawLink: unknown, fallback = '/dashboard'): string {
  if (typeof rawLink !== 'string') return fallback;
  const trimmed = rawLink.trim();
  if (!trimmed || trimmed.length > 500) return fallback;
  // Allow only relative in-app paths so notifications cannot redirect users off-site.
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
}

export function normalizeSubscriptionPayload(raw: unknown): {
  endpoint: string;
  p256dh: string;
  auth: string;
} | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sub = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  const p256dh = typeof sub.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const auth = typeof sub.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

  if (!endpoint.startsWith('https://') || endpoint.length > 2048) return null;
  if (p256dh.length < 16 || p256dh.length > 512) return null;
  if (auth.length < 8 || auth.length > 256) return null;
  return { endpoint, p256dh, auth };
}

function getDefaultPushSender(): PushSenderFn {
  return async (subscription, payload, options) => {
    return sendNotification(subscription, payload, {
      TTL: 60 * 60 * 24,
      vapidDetails: options?.vapidDetails,
    });
  };
}

function getVapidConfig(deps: NotificationServerDeps) {
  const publicKey = (deps.vapidPublicKey ?? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '').trim();
  const privateKey = (deps.vapidPrivateKey ?? process.env.VAPID_PRIVATE_KEY ?? '').trim();
  const subject = (deps.vapidSubject ?? process.env.VAPID_SUBJECT ?? 'mailto:drafteesupport@gmail.com').trim();
  if (!publicKey || !privateKey) return null;
  return { subject, publicKey, privateKey };
}

function isMissingTableError(error: unknown): boolean {
  const msg = String((error as { message?: string; code?: string })?.message || '').toLowerCase();
  const code = String((error as { code?: string })?.code || '');
  return code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('could not find the table');
}

export async function getUserNotificationPreferences(
  db: any,
  userId: string,
): Promise<{ task_reminders: boolean; product_updates: boolean }> {
  const { data, error } = await db
    .from('notification_preferences')
    .select('task_reminders, product_updates')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return { ...DEFAULT_PREFERENCES };
    throw error;
  }

  return {
    task_reminders: data?.task_reminders ?? DEFAULT_PREFERENCES.task_reminders,
    product_updates: data?.product_updates ?? DEFAULT_PREFERENCES.product_updates,
  };
}

async function resolveTargetSubscriptions(
  db: any,
  userId: string | null,
  category: NotificationCategory,
): Promise<PushSubscriptionRow[]> {
  const requiresProductOptIn = category === 'product_update' || category === 'offer';

  if (userId) {
    const prefs = await getUserNotificationPreferences(db, userId);
    if (category === 'task_reminder' && !prefs.task_reminders) return [];
    if (requiresProductOptIn && !prefs.product_updates) return [];
    if (category === 'general' && !prefs.task_reminders && !prefs.product_updates) return [];

    const { data, error } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .eq('user_id', userId);
    if (error) {
      if (isMissingTableError(error)) return [];
      throw error;
    }
    return (data || []) as PushSubscriptionRow[];
  }

  if (requiresProductOptIn) {
    const { data: optedInRows, error: prefError } = await db
      .from('notification_preferences')
      .select('user_id')
      .eq('product_updates', true);
    if (prefError) {
      if (isMissingTableError(prefError)) return [];
      throw prefError;
    }

    const eligibleUserIds = Array.from(
      new Set((optedInRows || []).map((row: { user_id?: string }) => row.user_id).filter(Boolean)),
    ) as string[];
    if (eligibleUserIds.length === 0) return [];

    const { data, error } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .in('user_id', eligibleUserIds);
    if (error) {
      if (isMissingTableError(error)) return [];
      throw error;
    }
    return (data || []) as PushSubscriptionRow[];
  }

  // Broadcast general notices go to subscribed users except those who disabled both toggles.
  const [{ data: subs, error: subsError }, { data: prefRows, error: prefError }] = await Promise.all([
    db.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth'),
    db.from('notification_preferences').select('user_id, task_reminders, product_updates'),
  ]);
  if (subsError) {
    if (isMissingTableError(subsError)) return [];
    throw subsError;
  }
  if (prefError && !isMissingTableError(prefError)) throw prefError;

  const prefMap = new Map<string, { task_reminders: boolean; product_updates: boolean }>();
  for (const row of (prefRows || []) as NotificationPreferencesRow[]) {
    prefMap.set(row.user_id, {
      task_reminders: row.task_reminders ?? DEFAULT_PREFERENCES.task_reminders,
      product_updates: row.product_updates ?? DEFAULT_PREFERENCES.product_updates,
    });
  }

  return ((subs || []) as PushSubscriptionRow[]).filter((sub) => {
    const pref = prefMap.get(sub.user_id) ?? DEFAULT_PREFERENCES;
    return pref.task_reminders || pref.product_updates;
  });
}

/**
 * Save a notification record, dispatch web push notifications to eligible opted-in
 * subscribers in batches, and remove expired (404 / 410) push subscriptions.
 */
export async function sendNotificationAndPush(
  deps: NotificationServerDeps,
  input: {
    userId: string | null;
    category: NotificationCategory;
    title: string;
    body: string;
    link?: string;
    dedupeKey?: string | null;
  },
): Promise<{
  notification: NotificationRow | null;
  pushedCount: number;
  failedCount: number;
  deletedExpiredCount: number;
  skippedDuplicate: boolean;
}> {
  const db = deps.adminDb();
  const title = String(input.title || '').trim().slice(0, 200);
  const body = String(input.body || '').trim().slice(0, 1000);
  const link = sanitizeNotificationLink(input.link, '/dashboard');
  const dedupeKey = input.dedupeKey ? String(input.dedupeKey).trim() : null;

  if (!title || !body) {
    throw new Error('Notification title and body are required.');
  }

  if (input.userId && dedupeKey) {
    const { data: existing, error: existingErr } = await db
      .from('notifications')
      .select('id')
      .eq('user_id', input.userId)
      .eq('dedupe_key', dedupeKey)
      .maybeSingle();
    if (existingErr && !isMissingTableError(existingErr)) throw existingErr;
    if (existing?.id) {
      return {
        notification: null,
        pushedCount: 0,
        failedCount: 0,
        deletedExpiredCount: 0,
        skippedDuplicate: true,
      };
    }
  }

  const insertPayload: Record<string, unknown> = {
    user_id: input.userId,
    category: input.category,
    title,
    body,
    link,
    dedupe_key: dedupeKey,
    created_at: (deps.now ? deps.now() : new Date()).toISOString(),
  };

  const { data: saved, error: insertError } = await db
    .from('notifications')
    .insert(insertPayload)
    .select('id, user_id, category, title, body, link, dedupe_key, created_at')
    .single();

  if (insertError) {
    if (insertError.code === '23505' && dedupeKey) {
      return {
        notification: null,
        pushedCount: 0,
        failedCount: 0,
        deletedExpiredCount: 0,
        skippedDuplicate: true,
      };
    }
    throw insertError;
  }

  const notification = saved as NotificationRow;
  const subscriptions = await resolveTargetSubscriptions(db, input.userId, input.category);
  if (subscriptions.length === 0) {
    return {
      notification,
      pushedCount: 0,
      failedCount: 0,
      deletedExpiredCount: 0,
      skippedDuplicate: false,
    };
  }

  const vapidDetails = getVapidConfig(deps);
  if (!vapidDetails && !deps.sendPush) {
    console.warn('[notifications] VAPID keys missing; notification saved without web push delivery.');
    return {
      notification,
      pushedCount: 0,
      failedCount: 0,
      deletedExpiredCount: 0,
      skippedDuplicate: false,
    };
  }

  const sendPush = deps.sendPush ?? getDefaultPushSender();
  const batchSize = Math.max(1, Math.min(200, deps.batchSize ?? 50));
  const payload = JSON.stringify({
    notificationId: notification.id,
    title: notification.title,
    body: notification.body,
    link: notification.link,
    category: notification.category,
  });

  const expiredIds: string[] = [];
  let pushedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < subscriptions.length; i += batchSize) {
    const batch = subscriptions.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map((sub) =>
        sendPush(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          vapidDetails ? { vapidDetails } : undefined,
        ),
      ),
    );

    results.forEach((result, index) => {
      const sub = batch[index];
      if (result.status === 'fulfilled') {
        pushedCount += 1;
        return;
      }
      const statusCode = Number((result.reason as { statusCode?: number })?.statusCode);
      if (statusCode === 404 || statusCode === 410) {
        expiredIds.push(sub.id);
      } else {
        failedCount += 1;
        console.error('[notifications] Web push delivery failed:', {
          subscriptionId: sub.id,
          statusCode: Number.isFinite(statusCode) ? statusCode : 'unknown',
          message: (result.reason as { message?: string })?.message || 'Push error',
        });
      }
    });
  }

  if (expiredIds.length > 0) {
    const { error: deleteErr } = await db
      .from('push_subscriptions')
      .delete()
      .in('id', expiredIds);
    if (deleteErr) {
      console.error('[notifications] Failed to delete expired push subscriptions:', deleteErr);
    }
  }

  return {
    notification,
    pushedCount,
    failedCount,
    deletedExpiredCount: expiredIds.length,
    skippedDuplicate: false,
  };
}

export function buildTaskReminderSummary(
  tasks: Array<{ title?: string | null; due_date?: string | null }>,
  todayIstDate: string,
): { title: string; body: string } | null {
  const withDates = tasks.filter((t) => typeof t.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.due_date));
  if (withDates.length === 0) return null;

  const todayMs = Date.parse(`${todayIstDate}T00:00:00.000Z`);
  let overdue = 0;
  let dueToday = 0;
  let upcoming = 0;
  let minDaysLeft: number | null = null;
  let firstTaskTitle = '';

  for (const task of withDates) {
    const dueMs = Date.parse(`${task.due_date}T00:00:00.000Z`);
    if (Number.isNaN(dueMs)) continue;
    const diffDays = Math.round((dueMs - todayMs) / DAY_IN_MS);

    if (!firstTaskTitle && task.title?.trim()) {
      firstTaskTitle = task.title.trim();
    }
    if (diffDays < 0) {
      overdue += 1;
    } else if (diffDays === 0) {
      dueToday += 1;
    } else {
      upcoming += 1;
      if (minDaysLeft === null || diffDays < minDaysLeft) {
        minDaysLeft = diffDays;
      }
    }
  }

  const total = overdue + dueToday + upcoming;
  if (total === 0) return null;

  const parts: string[] = [];
  if (overdue > 0) parts.push(`${overdue} overdue`);
  if (dueToday > 0) parts.push(`${dueToday} due today`);
  if (upcoming > 0) {
    const dayLabel = minDaysLeft === 1 ? '1 day left' : `${minDaysLeft} days left`;
    parts.push(`${upcoming} upcoming (${dayLabel})`);
  }

  const title = `Pending tasks reminder (${total})`;
  const body = firstTaskTitle
    ? `${parts.join(', ')}. Top task: ${firstTaskTitle}`
    : `${parts.join(', ')}.`;

  return {
    title: title.slice(0, 200),
    body: body.slice(0, 1000),
  };
}

function isAuthorizedCron(req: Request, expectedSecret: string): boolean {
  const authHeader = req.headers.get('authorization') || '';
  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) return false;
  const provided = authHeader.slice(prefix.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAllowedAdminEmail(email: string | null | undefined, deps: NotificationServerDeps): boolean {
  if (!email) return false;
  const configured = deps.adminEmails ??
    (process.env.ADMIN_EMAILS || 'admin@draftee.in')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
  return configured.includes(email.trim().toLowerCase());
}

export async function handleListNotifications(req: Request, deps: NotificationServerDeps) {
  let user: { id: string; email?: string | null };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const db = deps.adminDb();
    const [{ data: rows, error: notifErr }, { data: reads, error: readErr }, preferences] = await Promise.all([
      db
        .from('notifications')
        .select('id, user_id, category, title, body, link, created_at')
        .or(`user_id.eq.${user.id},user_id.is.null`)
        .order('created_at', { ascending: false })
        .limit(30),
      db
        .from('notification_reads')
        .select('notification_id')
        .eq('user_id', user.id),
      getUserNotificationPreferences(db, user.id),
    ]);

    if (notifErr) {
      if (isMissingTableError(notifErr)) {
        return Response.json({ notifications: [], unreadCount: 0, preferences });
      }
      throw notifErr;
    }
    if (readErr && !isMissingTableError(readErr)) throw readErr;

    const readSet = new Set(
      ((reads || []) as Array<{ notification_id: string }>).map((r) => r.notification_id),
    );

    const notifications = ((rows || []) as NotificationRow[])
      .filter((row) => row.user_id === null || row.user_id === user.id)
      .map((row) => ({
        id: row.id,
        category: row.category,
        title: row.title,
        body: row.body,
        link: sanitizeNotificationLink(row.link),
        createdAt: row.created_at,
        isRead: readSet.has(row.id),
      }));

    const unreadCount = notifications.filter((item) => !item.isRead).length;
    return Response.json({ notifications, unreadCount, preferences });
  } catch (error) {
    console.error('[notifications/list]', error);
    return Response.json({ error: 'Unable to load notifications.' }, { status: 500 });
  }
}

export async function handleMarkNotificationsRead(req: Request, deps: NotificationServerDeps) {
  let user: { id: string };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'Invalid request payload.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
    const { notificationId, markAll } = body as { notificationId?: unknown; markAll?: unknown };

    let targetIds: string[] = [];
    if (markAll === true) {
      const { data: visible, error: listErr } = await db
        .from('notifications')
        .select('id, user_id')
        .or(`user_id.eq.${user.id},user_id.is.null`);
      if (listErr) {
        if (isMissingTableError(listErr)) return Response.json({ success: true });
        throw listErr;
      }
      targetIds = ((visible || []) as Array<{ id: string; user_id: string | null }>)
        .filter((item) => item.user_id === null || item.user_id === user.id)
        .map((item) => item.id);
    } else if (typeof notificationId === 'string' && notificationId.trim()) {
      const { data: found, error: findErr } = await db
        .from('notifications')
        .select('id, user_id')
        .eq('id', notificationId.trim())
        .maybeSingle();
      if (findErr) {
        if (isMissingTableError(findErr)) return Response.json({ success: true });
        throw findErr;
      }
      if (!found || (found.user_id !== null && found.user_id !== user.id)) {
        return Response.json({ error: 'Notification not found.' }, { status: 404 });
      }
      targetIds = [found.id];
    } else {
      return Response.json({ error: 'Provide notificationId or markAll.' }, { status: 400 });
    }

    if (targetIds.length > 0) {
      const rows = targetIds.map((id) => ({
        notification_id: id,
        user_id: user.id,
        read_at: nowIso,
      }));
      const { error: upsertErr } = await db
        .from('notification_reads')
        .upsert(rows, { onConflict: 'notification_id,user_id' });
      if (upsertErr && !isMissingTableError(upsertErr)) throw upsertErr;
    }

    return Response.json({ success: true, readIds: targetIds });
  } catch (error) {
    console.error('[notifications/read]', error);
    return Response.json({ error: 'Unable to update read status.' }, { status: 500 });
  }
}

export async function handleGetNotificationPreferences(req: Request, deps: NotificationServerDeps) {
  let user: { id: string };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const db = deps.adminDb();
    const preferences = await getUserNotificationPreferences(db, user.id);
    return Response.json({ preferences });
  } catch (error) {
    console.error('[notifications/preferences GET]', error);
    return Response.json({ error: 'Unable to load preferences.' }, { status: 500 });
  }
}

export async function handleUpdateNotificationPreferences(req: Request, deps: NotificationServerDeps) {
  let user: { id: string };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'Invalid preference payload.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const current = await getUserNotificationPreferences(db, user.id);
    const payload = body as { task_reminders?: unknown; product_updates?: unknown };

    if (
      (payload.task_reminders !== undefined && typeof payload.task_reminders !== 'boolean') ||
      (payload.product_updates !== undefined && typeof payload.product_updates !== 'boolean') ||
      (payload.task_reminders === undefined && payload.product_updates === undefined)
    ) {
      return Response.json({ error: 'Boolean task_reminders or product_updates is required.' }, { status: 400 });
    }

    const next = {
      user_id: user.id,
      task_reminders: payload.task_reminders ?? current.task_reminders,
      product_updates: payload.product_updates ?? current.product_updates,
      updated_at: (deps.now ? deps.now() : new Date()).toISOString(),
    };

    const { error } = await db
      .from('notification_preferences')
      .upsert(next, { onConflict: 'user_id' });
    if (error) throw error;

    return Response.json({
      preferences: {
        task_reminders: next.task_reminders,
        product_updates: next.product_updates,
      },
    });
  } catch (error) {
    console.error('[notifications/preferences PATCH]', error);
    return Response.json({ error: 'Unable to save preferences.' }, { status: 500 });
  }
}

export async function handleUpsertPushSubscription(req: Request, deps: NotificationServerDeps) {
  let user: { id: string };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const normalized = normalizeSubscriptionPayload((body as { subscription?: unknown })?.subscription);
    if (!normalized) {
      return Response.json({ error: 'Valid push subscription is required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
    const { data: existing, error: lookupErr } = await db
      .from('push_subscriptions')
      .select('id, user_id')
      .eq('endpoint', normalized.endpoint)
      .maybeSingle();
    if (lookupErr) throw lookupErr;

    if (existing && existing.user_id !== user.id) {
      // Browser endpoints are tied per device/browser profile; re-bind only after explicit auth.
      const { error: updateErr } = await db
        .from('push_subscriptions')
        .update({
          user_id: user.id,
          p256dh: normalized.p256dh,
          auth: normalized.auth,
          user_agent: (req.headers.get('user-agent') || '').slice(0, 300) || null,
          updated_at: nowIso,
        })
        .eq('id', existing.id);
      if (updateErr) throw updateErr;
    } else {
      const { error: upsertErr } = await db
        .from('push_subscriptions')
        .upsert(
          {
            user_id: user.id,
            endpoint: normalized.endpoint,
            p256dh: normalized.p256dh,
            auth: normalized.auth,
            user_agent: (req.headers.get('user-agent') || '').slice(0, 300) || null,
            updated_at: nowIso,
          },
          { onConflict: 'endpoint' },
        );
      if (upsertErr) throw upsertErr;
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error('[push/subscribe POST]', error);
    return Response.json({ error: 'Unable to save push subscription.' }, { status: 500 });
  }
}

export async function handleDeletePushSubscription(req: Request, deps: NotificationServerDeps) {
  let user: { id: string };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const endpoint = typeof (body as { endpoint?: unknown })?.endpoint === 'string'
      ? (body as { endpoint: string }).endpoint.trim()
      : '';
    if (!endpoint) {
      return Response.json({ error: 'Push endpoint is required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { error } = await db
      .from('push_subscriptions')
      .delete()
      .eq('user_id', user.id)
      .eq('endpoint', endpoint);
    if (error && !isMissingTableError(error)) throw error;

    return Response.json({ success: true });
  } catch (error) {
    console.error('[push/subscribe DELETE]', error);
    return Response.json({ error: 'Unable to remove push subscription.' }, { status: 500 });
  }
}

export async function handleDailyTaskReminderCron(req: Request, deps: NotificationServerDeps) {
  const cronSecret = (deps.cronSecret ?? process.env.CRON_SECRET ?? '').trim();
  if (!cronSecret) {
    return Response.json({ error: 'CRON_SECRET is not configured.' }, { status: 500 });
  }
  if (!isAuthorizedCron(req, cronSecret)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const db = deps.adminDb();
    const now = deps.now ? deps.now() : new Date();
    const todayIst = getIstDateKey(now);
    const dedupeKey = `task-summary:${todayIst}`;

    const [{ data: pendingTasks, error: tasksErr }, { data: prefRows, error: prefErr }] = await Promise.all([
      db
        .from('tasks')
        .select('id, user_id, title, due_date, status')
        .eq('status', 'pending')
        .not('due_date', 'is', null),
      db
        .from('notification_preferences')
        .select('user_id, task_reminders'),
    ]);

    if (tasksErr) throw tasksErr;
    if (prefErr && !isMissingTableError(prefErr)) throw prefErr;

    const disabledUsers = new Set(
      ((prefRows || []) as Array<{ user_id: string; task_reminders: boolean }>)
        .filter((pref) => pref.task_reminders === false)
        .map((pref) => pref.user_id),
    );

    const tasksByUser = new Map<string, Array<{ title?: string | null; due_date?: string | null }>>();
    for (const task of (pendingTasks || []) as Array<{ user_id?: string; title?: string; due_date?: string }>) {
      if (!task.user_id || disabledUsers.has(task.user_id)) continue;
      const list = tasksByUser.get(task.user_id) ?? [];
      list.push(task);
      tasksByUser.set(task.user_id, list);
    }

    let createdCount = 0;
    let skippedDuplicateCount = 0;
    let pushedCount = 0;
    let deletedExpiredCount = 0;

    for (const [userId, userTasks] of tasksByUser.entries()) {
      const summary = buildTaskReminderSummary(userTasks, todayIst);
      if (!summary) continue;

      const result = await sendNotificationAndPush(deps, {
        userId,
        category: 'task_reminder',
        title: summary.title,
        body: summary.body,
        link: '/tasks',
        dedupeKey,
      });

      if (result.skippedDuplicate) {
        skippedDuplicateCount += 1;
      } else {
        createdCount += 1;
        pushedCount += result.pushedCount;
        deletedExpiredCount += result.deletedExpiredCount;
      }
    }

    return Response.json({
      success: true,
      dateIst: todayIst,
      createdCount,
      skippedDuplicateCount,
      pushedCount,
      deletedExpiredCount,
    });
  } catch (error) {
    console.error('[cron/task-reminders]', error);
    return Response.json({ error: 'Unable to process daily task reminders.' }, { status: 500 });
  }
}

export async function handleAdminSendNotification(req: Request, deps: NotificationServerDeps) {
  let user: { id: string; email?: string | null };
  try {
    user = await deps.requireUser!(req);
  } catch {
    return Response.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (!isAllowedAdminEmail(user.email, deps)) {
    return Response.json({ error: 'Forbidden.' }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'Invalid notification payload.' }, { status: 400 });
    }

    const input = body as {
      title?: unknown;
      body?: unknown;
      link?: unknown;
      category?: unknown;
      userId?: unknown;
    };

    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const messageBody = typeof input.body === 'string' ? input.body.trim() : '';
    const category = typeof input.category === 'string' ? input.category : 'product_update';

    if (!title || title.length > 200 || !messageBody || messageBody.length > 1000) {
      return Response.json({ error: 'Valid title and body are required.' }, { status: 400 });
    }
    if (!['product_update', 'offer', 'general'].includes(category)) {
      return Response.json({ error: 'Invalid notification category.' }, { status: 400 });
    }
    const targetUserId = typeof input.userId === 'string' && input.userId.trim() ? input.userId.trim() : null;

    const result = await sendNotificationAndPush(deps, {
      userId: targetUserId,
      category: category as NotificationCategory,
      title,
      body: messageBody,
      link: sanitizeNotificationLink(input.link, '/dashboard'),
    });

    return Response.json({
      success: true,
      notification: result.notification,
      pushedCount: result.pushedCount,
      failedCount: result.failedCount,
      deletedExpiredCount: result.deletedExpiredCount,
    });
  } catch (error) {
    console.error('[admin/notifications]', error);
    return Response.json({ error: 'Unable to send notification.' }, { status: 500 });
  }
}
