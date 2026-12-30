import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetClientDetail, handleUpdateClient } from '@/lib/firm/clientMatterHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleGetClientDetail(req, id, { requireUser, adminDb });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleUpdateClient(req, id, { requireUser, adminDb });
}
