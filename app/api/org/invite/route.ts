import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleOrgInvite } from '@/lib/accountSecurityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleOrgInvite(req, { requireUser, adminDb });
}
