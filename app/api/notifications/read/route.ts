import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleMarkNotificationsRead } from '@/lib/notificationsServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleMarkNotificationsRead(req, { requireUser, adminDb });
}
