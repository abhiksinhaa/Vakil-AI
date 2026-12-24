import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleDeletePushSubscription,
  handleUpsertPushSubscription,
} from '@/lib/notificationsServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleUpsertPushSubscription(req, { requireUser, adminDb });
}

export async function DELETE(req: Request) {
  return handleDeletePushSubscription(req, { requireUser, adminDb });
}
