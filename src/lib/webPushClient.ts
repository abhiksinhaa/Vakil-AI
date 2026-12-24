'use client';

import { getRecordAccessToken } from './recordApi';

export const TASK_SAVED_EVENT = 'draftee:task-saved';
export const NOTIFICATIONS_UPDATED_EVENT = 'draftee:notifications-updated';
export const DASHBOARD_PUSH_BANNER_DISMISSED_KEY = 'draftee_dashboard_push_banner_dismissed';
export const TASK_PROMPT_DEFERRED_UNTIL_KEY = 'draftee_task_push_prompt_deferred_until';

export interface NotificationItem {
  id: string;
  category: 'task_reminder' | 'product_update' | 'offer' | 'general';
  title: string;
  body: string;
  link: string;
  createdAt: string;
  isRead: boolean;
}

export interface NotificationPreferences {
  task_reminders: boolean;
  product_updates: boolean;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && (navigator as Navigator & { standalone?: boolean }).standalone === true)
  );
}

export function isIosOutsideHomeScreen(): boolean {
  return isIosDevice() && !isStandaloneMode();
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Notification !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function notifyTaskSaved() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(TASK_SAVED_EVENT));
  }
}

export function notifyNotificationsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(NOTIFICATIONS_UPDATED_EVENT));
  }
}

export async function getActivePushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function subscribeBrowserPush(): Promise<PushSubscription> {
  if (!isWebPushSupported()) {
    throw new Error('Push notifications are not supported on this browser.');
  }

  let vapidKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
  if (!vapidKey) {
    const keyRes = await fetch('/api/push/public-key', { cache: 'no-store' });
    const keyData = await keyRes.json().catch(() => ({}));
    vapidKey = String(keyData?.publicKey || '').trim();
  }
  if (!vapidKey) {
    throw new Error('Push notifications are not configured on the server yet.');
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notification permission is blocked in your browser settings.'
        : 'Notification permission was not granted.',
    );
  }

  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });
  }

  const token = await getRecordAccessToken();
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not register push notifications.');
  }

  return subscription;
}

export async function unsubscribeBrowserPush(): Promise<void> {
  if (!isWebPushSupported()) return;
  const subscription = await getActivePushSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;
  try {
    const token = await getRecordAccessToken();
    await fetch('/api/push/subscribe', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ endpoint }),
    });
  } finally {
    await subscription.unsubscribe().catch(() => {});
  }
}

export async function fetchNotificationsList(): Promise<{
  notifications: NotificationItem[];
  unreadCount: number;
  preferences: NotificationPreferences;
}> {
  const token = await getRecordAccessToken();
  const res = await fetch('/api/notifications', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load notifications.');
  }
  return {
    notifications: Array.isArray(data.notifications) ? data.notifications : [],
    unreadCount: Number(data.unreadCount || 0),
    preferences: data.preferences ?? { task_reminders: true, product_updates: false },
  };
}

export async function markNotificationsReadRequest(params: {
  notificationId?: string;
  markAll?: boolean;
}): Promise<void> {
  const token = await getRecordAccessToken();
  const res = await fetch('/api/notifications/read', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Unable to mark notifications read.');
  }
}

export async function fetchNotificationPreferences(): Promise<NotificationPreferences> {
  const token = await getRecordAccessToken();
  const res = await fetch('/api/notifications/preferences', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load notification preferences.');
  }
  return data.preferences ?? { task_reminders: true, product_updates: false };
}

export async function updateNotificationPreferences(
  updates: Partial<NotificationPreferences>,
): Promise<NotificationPreferences> {
  const token = await getRecordAccessToken();
  const res = await fetch('/api/notifications/preferences', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(updates),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Unable to save notification preferences.');
  }
  return data.preferences;
}
