import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleGetNotificationPreferences,
  handleUpdateNotificationPreferences,
} from '@/lib/notificationsServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetNotificationPreferences(req, { requireUser, adminDb });
}

export async function PATCH(req: Request) {
  return handleUpdateNotificationPreferences(req, { requireUser, adminDb });
}
