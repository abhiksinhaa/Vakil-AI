import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleOrgRemove } from '@/lib/accountSecurityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleOrgRemove(req, { requireUser, adminDb });
}
