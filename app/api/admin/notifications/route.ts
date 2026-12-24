import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleAdminSendNotification } from '@/lib/notificationsServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleAdminSendNotification(req, { requireUser, adminDb });
}
