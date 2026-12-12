'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

type FirmUsage = {
  remaining: number;
  limit: number;
};

export default function FirmDraftUsageNotice({
  enabled,
  className = '',
}: {
  enabled: boolean;
  className?: string;
}) {
  const [usage, setUsage] = useState<FirmUsage | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setUsage(null);
      setLoading(false);
      setError(false);
      return;
    }

    let active = true;
    const loadUsage = async () => {
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        const accessToken = sessionData.session?.access_token;
        if (!accessToken) throw new Error('Authentication required.');

        const response = await fetch('/api/firm/usage', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to load Firm usage.');
        if (!active) return;

        if (result.isFirm) {
          const remaining = Number(result.remaining);
          const limit = Number(result.limit);
          if (!Number.isInteger(remaining) || !Number.isInteger(limit) || remaining < 0 || limit < 1) {
            throw new Error('Firm usage response contains invalid counts.');
          }
          setUsage({ remaining, limit });
        } else {
          setUsage(null);
        }
        setError(false);
      } catch (loadError) {
        console.error('[firm-usage-notice] Failed to load usage', loadError);
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    };

    setLoading(true);
    loadUsage().catch((loadError) => {
      console.error('[firm-usage-notice] Unexpected usage refresh error', loadError);
    });
    window.addEventListener('draftee:draft-generated', loadUsage);
    window.addEventListener('focus', loadUsage);

    return () => {
      active = false;
      window.removeEventListener('draftee:draft-generated', loadUsage);
      window.removeEventListener('focus', loadUsage);
    };
  }, [enabled]);

  if (!enabled) return null;

  const classes = `rounded-xl border border-gold/30 bg-gold/5 px-4 py-3 text-sm text-cream/85 ${className}`;
  if (loading) {
    return <p className={classes} role="status">Loading Firm draft usage...</p>;
  }
  if (error) {
    return <p className={classes} role="alert">Firm draft usage is temporarily unavailable. Please refresh.</p>;
  }
  if (!usage) return null;

  return (
    <p className={classes} aria-live="polite">
      {usage.remaining} of {usage.limit} pooled drafts left this month
    </p>
  );
}
