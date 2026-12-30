import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleArchiveFirmDocument,
  handleListFirmDocumentVersions,
  handleUploadFirmDocumentVersion,
} from '@/lib/firm/documentHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleListFirmDocumentVersions(req, id, { requireUser, adminDb });
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleUploadFirmDocumentVersion(req, id, { requireUser, adminDb });
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleArchiveFirmDocument(req, id, { requireUser, adminDb });
}
