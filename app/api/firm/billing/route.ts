import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleGetFirmBilling,
  handleMutateFirmBilling,
} from '@/lib/firm/billingReportsHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetFirmBilling(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleMutateFirmBilling(req, { requireUser, adminDb });
}
