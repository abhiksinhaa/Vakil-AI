import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleEnsureUserRecords } from '@/lib/accountSecurityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleEnsureUserRecords(req, { requireUser, adminDb });
}
