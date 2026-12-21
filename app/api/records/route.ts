import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleCreateRecord } from '@/lib/firmRecordHandlers';
import { DOCUMENT_UPLOAD_SIZE_ERROR, MAX_DOCUMENT_UPLOAD_BYTES } from '@/lib/documentUploadConfig';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const rawBody = await req.text();
  try {
    const parsed = JSON.parse(rawBody);
    if (parsed && typeof parsed === 'object' && parsed.type === 'upload') {
      const size = Number(parsed.size);
      if (Number.isFinite(size) && size >= MAX_DOCUMENT_UPLOAD_BYTES) {
        return Response.json({ error: DOCUMENT_UPLOAD_SIZE_ERROR }, { status: 413 });
      }
    }
  } catch {
    // Let handleCreateRecord return its standard validation error for malformed JSON.
  }

  const forwardedReq = new Request(req.url, {
    method: req.method,
    headers: req.headers,
    body: rawBody,
  });
  return handleCreateRecord(forwardedReq, { requireUser, adminDb });
}
