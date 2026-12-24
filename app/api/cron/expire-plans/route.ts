import { adminDb } from '../../../../src/lib/supabaseAdmin';
import { handleExpirePlansCronRequest } from '../../../../src/lib/planExpiryCron';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleExpirePlansCronRequest(req, { adminDb });
}

export async function POST(req: Request) {
  return handleExpirePlansCronRequest(req, { adminDb });
}
