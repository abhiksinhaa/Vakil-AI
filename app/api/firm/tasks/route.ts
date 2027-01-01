import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleListFirmTasks, handleMutateFirmTask } from '@/lib/firm/hearingTaskHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListFirmTasks(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleMutateFirmTask(req, { requireUser, adminDb });
}
