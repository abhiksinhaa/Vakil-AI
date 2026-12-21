export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { adminDb, requireUser } from '../../../src/lib/supabaseAdmin';
import { checkDocumentAiRateLimit } from '../../../src/lib/documentAiRateLimit';
import { handleCreateRecord } from '../../../src/lib/firmRecordHandlers';
import { handleDocumentAiPost } from '../../../src/lib/documentAiHandlers';

export async function POST(req: Request) {
  return handleDocumentAiPost(req, {
    requireUser,
    adminDb,
    checkDocumentAiRateLimit,
    handleCreateRecord,
  });
}
