import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleCreateClient, handleListClients } from '@/lib/firm/clientMatterHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListClients(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleCreateClient(req, { requireUser, adminDb });
}
