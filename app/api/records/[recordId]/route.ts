import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleUpdateRecord } from '@/lib/firmRecordHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ recordId: string }> },
) {
  const { recordId } = await params;
  return handleUpdateRecord(req, recordId, { requireUser, adminDb });
}
