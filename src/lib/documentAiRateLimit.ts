type RateLimitResult = {
  allowed: boolean;
  hourCount: number;
  dayCount: number;
  retryAfterSeconds: number;
};

export function currentUtcWindows(now = new Date()) {
  const hour = new Date(now);
  hour.setUTCMinutes(0, 0, 0);
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return { hourStart: hour.toISOString(), dayStart: day.toISOString() };
}

export async function checkDocumentAiRateLimit(
  adminDb: any,
  userId: string,
  hourlyLimit: number,
  dailyLimit: number,
  now = new Date(),
): Promise<RateLimitResult> {
  const windows = currentUtcWindows(now);
  try {
    const { data, error } = await adminDb.rpc('check_document_ai_usage_limit', {
      p_user_id: userId,
      p_hour_start: windows.hourStart,
      p_day_start: windows.dayStart,
      p_hour_limit: hourlyLimit,
      p_day_limit: dailyLimit,
    });

    if (error) {
      console.error('[api/document-ai] Rate-limit store unavailable; continuing', {
        userId,
        error: error.message,
      });
      return { allowed: true, hourCount: 0, dayCount: 0, retryAfterSeconds: 0 };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== 'boolean') {
      console.error('[api/document-ai] Rate-limit store returned invalid data; continuing', { userId });
      return { allowed: true, hourCount: 0, dayCount: 0, retryAfterSeconds: 0 };
    }

    return {
      allowed: row.allowed,
      hourCount: Number(row.hour_count || 0),
      dayCount: Number(row.day_count || 0),
      retryAfterSeconds: Number(row.retry_after_seconds || 0),
    };
  } catch (error: any) {
    console.error('[api/document-ai] Rate-limit store error; continuing', {
      userId,
      error: error?.message || 'Unknown error',
    });
    return { allowed: true, hourCount: 0, dayCount: 0, retryAfterSeconds: 0 };
  }
}
