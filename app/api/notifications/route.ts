import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleListNotifications } from '@/lib/notificationsServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListNotifications(req, { requireUser, adminDb });
}
