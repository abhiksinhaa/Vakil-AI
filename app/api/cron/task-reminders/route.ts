import { adminDb } from '@/lib/supabaseAdmin';
import { handleDailyTaskReminderCron } from '@/lib/notificationsServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleDailyTaskReminderCron(req, { adminDb });
}

export async function POST(req: Request) {
  return handleDailyTaskReminderCron(req, { adminDb });
}
