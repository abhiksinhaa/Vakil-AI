import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handlePendingFirmInvites } from '@/lib/firmInvitationHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handlePendingFirmInvites(req, { requireUser, adminDb });
}
