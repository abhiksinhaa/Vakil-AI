import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleFirmInviteResponse } from '@/lib/firmInvitationHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleFirmInviteResponse(req, { requireUser, adminDb });
}
