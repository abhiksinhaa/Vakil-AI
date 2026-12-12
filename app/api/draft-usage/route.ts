import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleRecordDraftUsage } from '@/lib/accountSecurityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleRecordDraftUsage(req, { requireUser, adminDb });
}
