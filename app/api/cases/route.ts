import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleCreateCase } from '@/lib/caseHearingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleCreateCase(req, { requireUser, adminDb });
}
