import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleAutopayVerify } from '@/lib/autopayHandlers';
import { grantReferralRewardsForPayment } from '@/lib/referralRewards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleAutopayVerify(req, {
    requireUser,
    adminDb,
    grantReferralRewards: grantReferralRewardsForPayment,
  });
}
