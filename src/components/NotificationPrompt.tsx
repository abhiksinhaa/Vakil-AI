'use client';

import { useEffect, useState } from 'react';
import {
  TASK_PROMPT_DEFERRED_UNTIL_KEY,
  TASK_SAVED_EVENT,
  getActivePushSubscription,
  isIosOutsideHomeScreen,
  isWebPushSupported,
  subscribeBrowserPush,
} from '../lib/webPushClient';

const PROMPT_DEFER_DURATION = 7 * 24 * 60 * 60 * 1000;

type PromptKind = 'notification' | 'ios-install-hint' | null;

export default function NotificationPrompt({ appId: _appId }: { appId?: string }) {
  const [promptKind, setPromptKind] = useState<PromptKind>(null);
  const [subscribing, setSubscribing] = useState(false);
  const [promptError, setPromptError] = useState('');

  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
        console.error('[sw] Service worker registration failed:', err);
      });
    }

    const handleTaskSaved = async () => {
      try {
        const deferredUntil = Number(window.localStorage.getItem(TASK_PROMPT_DEFERRED_UNTIL_KEY)) || 0;
        if (deferredUntil > Date.now()) return;
      } catch {
        // Ignore storage errors.
      }

      if (isIosOutsideHomeScreen()) {
        setPromptError('');
        setPromptKind('ios-install-hint');
        return;
      }

      if (!isWebPushSupported()) return;
      if (Notification.permission === 'denied') return;

      const existing = await getActivePushSubscription().catch(() => null);
      if (existing) return;

      setPromptError('');
      setPromptKind('notification');
    };

    window.addEventListener(TASK_SAVED_EVENT, handleTaskSaved);
    return () => {
      window.removeEventListener(TASK_SAVED_EVENT, handleTaskSaved);
    };
  }, []);

  const deferPrompt = () => {
    try {
      window.localStorage.setItem(
        TASK_PROMPT_DEFERRED_UNTIL_KEY,
        String(Date.now() + PROMPT_DEFER_DURATION),
      );
    } catch {
      // Ignore storage errors.
    }
    setPromptKind(null);
  };

  const handleEnableClick = async () => {
    setSubscribing(true);
    setPromptError('');
    try {
      await subscribeBrowserPush();
      setPromptKind(null);
    } catch (error) {
      setPromptError(
        error instanceof Error ? error.message : 'Could not turn on notifications.',
      );
    } finally {
      setSubscribing(false);
    }
  };

  if (!promptKind) return null;

  return (
    <aside
      className="keep-box fixed inset-x-4 bottom-24 z-[110] mx-auto max-w-lg rounded-md border border-border bg-white p-4 text-cream shadow-xl"
      aria-label="Task notification reminder prompt"
    >
      {promptKind === 'ios-install-hint' ? (
        <div className="flex items-start justify-between gap-3">
          <div className="text-sm leading-6 space-y-1">
            <p className="font-semibold text-cream">Get task reminders on iPhone</p>
            <p className="text-cream/75 text-xs sm:text-sm">
              Tap the Safari <strong>Share</strong> button, then choose <strong>Add to Home Screen</strong>. Open Draftee from your Home Screen to enable push alerts.
            </p>
          </div>
          <button
            type="button"
            className="shrink-0 rounded px-2 py-1 text-cream/65 hover:text-cream"
            onClick={deferPrompt}
            aria-label="Dismiss install instructions"
          >
            &times;
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm font-medium text-cream leading-6">
            Task saved. Get daily 9 AM reminders for pending and overdue tasks?
          </p>
          {promptError && (
            <p role="alert" className="mt-2 text-xs text-red-600">
              {promptError}
            </p>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={deferPrompt}
              className="keep-control rounded-md border border-border bg-white px-3 py-1.5 text-sm text-cream/80 hover:text-gold"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => void handleEnableClick()}
              disabled={subscribing}
              className="keep-action-box rounded-md bg-gold px-3.5 py-1.5 text-sm font-medium text-white hover:bg-gold/90 disabled:opacity-60"
            >
              {subscribing ? 'Enabling…' : 'Enable reminders'}
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
