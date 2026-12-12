import { FREE_TRIAL_DAILY_DRAFT_LIMIT, getIstDateKey, getIstDayRange } from './plans';

export async function reserveTrialDraftAllowance(
  userId: string,
  supabaseClient: any,
  now = new Date(),
) {
  const dayKey = getIstDateKey(now);
  const { start, end } = getIstDayRange(now);
  const { count: draftCount, error: countError } = await supabaseClient
    .from('drafts')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', start)
    .lt('created_at', end);

  if (countError) throw countError;
  const savedDraftCount = Math.max(0, Number(draftCount ?? 0));

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data: current, error: profileError } = await supabaseClient
      .from('profiles')
      .select('daily_draft_count, last_draft_date')
      .eq('id', userId)
      .maybeSingle();

    if (profileError) throw profileError;
    if (!current) throw new Error('Unable to reserve daily draft allowance: profile not found.');

    const lastDraftDate = String(current.last_draft_date ?? '').slice(0, 10);
    const storedCount = lastDraftDate === dayKey ? Number(current.daily_draft_count ?? 0) : 0;
    const used = Math.max(
      savedDraftCount,
      Number.isFinite(storedCount) ? storedCount : 0,
    );
    const remaining = Math.max(0, FREE_TRIAL_DAILY_DRAFT_LIMIT - used);
    if (remaining === 0) {
      return { reserved: false, reason: 'daily_limit', used, remaining, dayKey };
    }

    let update = supabaseClient
      .from('profiles')
      .update({
        daily_draft_count: used + 1,
        last_draft_date: dayKey,
        updated_at: now.toISOString(),
      })
      .eq('id', userId);

    update = current.last_draft_date == null
      ? update.is('last_draft_date', null)
      : update.eq('last_draft_date', current.last_draft_date);
    update = current.daily_draft_count == null
      ? update.is('daily_draft_count', null)
      : update.eq('daily_draft_count', current.daily_draft_count);

    const { data: updated, error: updateError } = await update.select('id').maybeSingle();
    if (updateError) throw updateError;
    if (updated) {
      return { reserved: true, reason: 'ok', used: used + 1, remaining: remaining - 1, dayKey };
    }
  }

  throw new Error('Unable to reserve daily draft allowance due to concurrent requests.');
}

export async function releaseTrialDraftReservation(
  userId: string,
  dayKey: string,
  supabaseClient: any,
) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data: current, error: profileError } = await supabaseClient
      .from('profiles')
      .select('daily_draft_count, last_draft_date')
      .eq('id', userId)
      .maybeSingle();

    if (profileError) throw profileError;
    if (!current || String(current.last_draft_date ?? '').slice(0, 10) !== dayKey) return;

    const count = Number(current.daily_draft_count ?? 0);
    if (!Number.isFinite(count) || count <= 0) return;

    const { data: updated, error: updateError } = await supabaseClient
      .from('profiles')
      .update({
        daily_draft_count: count - 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId)
      .eq('last_draft_date', current.last_draft_date)
      .eq('daily_draft_count', current.daily_draft_count)
      .select('id')
      .maybeSingle();

    if (updateError) throw updateError;
    if (updated) return;
  }

  throw new Error('Unable to release trial draft reservation due to concurrent requests.');
}
