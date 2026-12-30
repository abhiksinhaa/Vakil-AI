import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleListFirmDocuments,
  handleUploadFirmDocument,
} from '@/lib/firm/documentHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListFirmDocuments(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleUploadFirmDocument(req, { requireUser, adminDb });
}
