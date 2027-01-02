'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  NOTIFICATIONS_UPDATED_EVENT,
  fetchNotificationsList,
  markNotificationsReadRequest,
  type NotificationItem,
} from '../lib/webPushClient';

function NavDropdown({
  open,
  onClose,
  align = 'right',
  children,
}: {
  open: boolean;
  onClose: () => void;
  align?: 'left' | 'right';
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        const toggleBtn = ref.current.previousElementSibling;
        if (toggleBtn && toggleBtn.contains(e.target as Node)) {
          return;
        }
        onClose();
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open, onClose]);

  return (
    <div
      ref={ref}
      className={`keep-box absolute top-full mt-2 w-80 max-w-[calc(100vw-2rem)] py-2 rounded-md border border-border bg-white shadow-xl z-[60] transition-all duration-200 ${
        align === 'right' ? 'right-0' : 'left-0'
      } ${open ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 -translate-y-2 pointer-events-none'}`}
      role="menu"
      aria-hidden={!open}
    >
      {children}
    </div>
  );
}

function formatNotificationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function NotificationBell() {
  const router = useRouter();
  const { session } = useApp();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const inFlightRef = useRef(false);
  const lastFetchedAtRef = useRef(0);

  const loadNotifications = useCallback(
    async (silent = false, force = false) => {
      if (!session?.user?.id) return;
      if (inFlightRef.current) return;
      if (silent && !force && Date.now() - lastFetchedAtRef.current < 45_000) return;

      inFlightRef.current = true;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const data = await fetchNotificationsList();
        setNotifications(data.notifications);
        lastFetchedAtRef.current = Date.now();
      } catch (err) {
        console.error('[NotificationBell] Failed to load notifications:', err);
        setError('Could not refresh notifications.');
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session?.user?.id],
  );

  useEffect(() => {
    if (!session?.user?.id) {
      setNotifications([]);
      lastFetchedAtRef.current = 0;
      return;
    }
    void loadNotifications(false, true);

    const onUpdated = () => void loadNotifications(true, true);
    const onFocus = () => void loadNotifications(true);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadNotifications(true);
      }
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'draftee-push-received') {
        void loadNotifications(true, true);
      }
    };

    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadNotifications(true);
      }
    }, 60_000);

    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      window.clearInterval(intervalId);
    };
  }, [session?.user?.id, loadNotifications]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleToggleOpen = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      void loadNotifications(true);
    }
  };

  const handleNotificationTap = async (item: NotificationItem) => {
    if (!item.isRead) {
      setNotifications((prev) =>
        prev.map((entry) => (entry.id === item.id ? { ...entry, isRead: true } : entry)),
      );
      try {
        await markNotificationsReadRequest({ notificationId: item.id });
      } catch (err) {
        console.error('[NotificationBell] Mark read failed:', err);
      }
    }
    setOpen(false);
    router.push(item.link || '/dashboard');
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    setNotifications((prev) => prev.map((entry) => ({ ...entry, isRead: true })));
    try {
      await markNotificationsReadRequest({ markAll: true });
    } catch (err) {
      console.error('[NotificationBell] Mark all read failed:', err);
      void loadNotifications(true);
    }
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={handleToggleOpen}
        className="p-2 text-cream/70 hover:text-gold transition-colors relative"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={open}
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.5}
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
          />
        </svg>
        {unreadCount > 0 && (
          <span
            data-testid="unread-badge"
            className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center leading-none"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      <NavDropdown open={open} onClose={() => setOpen(false)}>
        <div className="px-4 py-2 border-b border-border flex justify-between items-center gap-2">
          <h3 className="font-semibold text-sm text-cream">Notifications</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadNotifications(true, true)}
              disabled={refreshing}
              aria-label="Refresh notifications"
              title="Refresh"
              className="p-1 text-cream/60 hover:text-gold transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="text-xs text-gold hover:underline font-medium"
              >
                Mark all read
              </button>
            )}
          </div>
        </div>

        <div className="max-h-[320px] overflow-y-auto">
          {loading ? (
            <div className="px-4 py-6 text-center text-sm text-cream/55">
              Loading notifications...
            </div>
          ) : error ? (
            <div className="px-4 py-5 text-center space-y-2">
              <p className="text-xs text-red-600">{error}</p>
              <button
                type="button"
                onClick={() => void loadNotifications(false)}
                className="text-xs font-medium text-gold hover:underline"
              >
                Try again
              </button>
            </div>
          ) : notifications.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-cream/55">
              No notifications yet
            </div>
          ) : (
            notifications.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleNotificationTap(item)}
                className={`w-full text-left px-4 py-3 border-b border-border/60 last:border-0 transition-colors hover:bg-[#f4f8ff] ${
                  !item.isRead ? 'bg-[#f4f8ff]/80' : 'bg-white'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                      !item.isRead ? 'bg-gold' : 'bg-transparent'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm leading-snug ${!item.isRead ? 'font-semibold text-cream' : 'text-cream/75'}`}>
                      {item.title}
                    </p>
                    {item.body && (
                      <p className="text-xs text-cream/65 mt-1 line-clamp-2 leading-relaxed">
                        {item.body}
                      </p>
                    )}
                    <p className="text-[11px] text-cream/45 mt-1">
                      {formatNotificationTime(item.createdAt)}
                    </p>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </NavDropdown>
    </div>
  );
}
