import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleListHearings } from '@/lib/caseHearingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListHearings(req, { requireUser, adminDb });
}
