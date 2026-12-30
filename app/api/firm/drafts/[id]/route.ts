import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleGetFirmDraftDetail,
  handleMutateFirmDraft,
} from '@/lib/firm/draftingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleGetFirmDraftDetail(req, id, { requireUser, adminDb });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleMutateFirmDraft(req, id, { requireUser, adminDb });
}
