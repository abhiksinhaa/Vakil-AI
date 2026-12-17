import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleUpdateHearing } from '@/lib/caseHearingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ hearingId: string }> },
) {
  const { hearingId } = await params;
  return handleUpdateHearing(req, hearingId, { requireUser, adminDb });
}
