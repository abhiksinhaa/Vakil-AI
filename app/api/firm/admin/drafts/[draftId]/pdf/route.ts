import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleFirmAdminDraftPdf } from '@/lib/firmAdminHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ draftId: string }> },
) {
  const { draftId } = await params;
  return handleFirmAdminDraftPdf(req, draftId, { requireUser, adminDb });
}
