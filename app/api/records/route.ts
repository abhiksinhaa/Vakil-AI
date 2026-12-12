import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleCreateRecord } from '@/lib/firmRecordHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleCreateRecord(req, { requireUser, adminDb });
}
