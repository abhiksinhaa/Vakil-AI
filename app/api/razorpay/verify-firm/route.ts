import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { fetchRazorpayOrder } from '@/lib/razorpayServer';
import { handleVerifyFirmPayment } from '@/lib/razorpayFirmVerify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleVerifyFirmPayment(req, {
    requireUser,
    adminDb,
    fetchOrder: fetchRazorpayOrder,
  });
}
