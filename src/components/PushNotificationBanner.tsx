'use client';

import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import {
  DASHBOARD_PUSH_BANNER_DISMISSED_KEY,
  getActivePushSubscription,
  isIosOutsideHomeScreen,
  isWebPushSupported,
  subscribeBrowserPush,
} from '../lib/webPushClient';

type BannerMode = 'ios' | 'push' | null;

export default function PushNotificationBanner() {
  const [mode, setMode] = useState<BannerMode>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const detectState = async () => {
      try {
        if (window.localStorage.getItem(DASHBOARD_PUSH_BANNER_DISMISSED_KEY) === 'true') {
          return;
        }
      } catch {
        // Ignore storage error.
      }

      if (isIosOutsideHomeScreen()) {
        if (active) setMode('ios');
        return;
      }

      if (!isWebPushSupported()) return;
      if (Notification.permission === 'denied') return;

      const sub = await getActivePushSubscription().catch(() => null);
      if (!sub && active) {
        setMode('push');
      }
    };

    void detectState();
    return () => {
      active = false;
    };
  }, []);

  const dismissBanner = () => {
    try {
      window.localStorage.setItem(DASHBOARD_PUSH_BANNER_DISMISSED_KEY, 'true');
    } catch {
      // Ignore storage error.
    }
    setMode(null);
  };

  const handleEnable = async () => {
    setBusy(true);
    setError('');
    try {
      await subscribeBrowserPush();
      setMode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enable notifications.');
    } finally {
      setBusy(false);
    }
  };

  if (!mode) return null;

  return (
    <div
      className="keep-box mb-5 rounded-md border border-border bg-[#f8fbff] px-4 py-3 flex items-start justify-between gap-3"
      role="region"
      aria-label="Push notification banner"
    >
      <div className="flex items-start gap-3 min-w-0">
        <Bell className="w-4 h-4 text-gold shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-cream min-w-0 space-y-1">
          {mode === 'ios' ? (
            <>
              <p className="font-semibold text-cream">Add Draftee to Home Screen for iPhone reminders</p>
              <p className="text-cream/75">
                Tap <strong>Share</strong> in Safari, choose <strong>Add to Home Screen</strong>, and open Draftee from there to enable push alerts.
              </p>
            </>
          ) : (
            <>
              <p className="font-medium text-cream">
                Get morning task and hearing reminders even when Draftee is closed.
              </p>
              {error && <p className="text-xs text-red-600">{error}</p>}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => void handleEnable()}
                  disabled={busy}
                  className="keep-action-box inline-flex items-center rounded-md bg-gold px-3 py-1.5 text-xs font-medium text-white hover:bg-gold/90 disabled:opacity-60"
                >
                  {busy ? 'Enabling…' : 'Enable push notifications'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={dismissBanner}
        aria-label="Dismiss notification banner"
        className="p-1 text-cream/55 hover:text-cream shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
