import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleArchiveFirmDocument,
  handleGetSignedDocumentUrl,
} from '@/lib/firm/documentHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleGetSignedDocumentUrl(req, id, { requireUser, adminDb });
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleArchiveFirmDocument(req, id, { requireUser, adminDb });
}
