import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { adminDb, requireUser } from '../../../../src/lib/supabaseAdmin'
import { fetchRazorpayOrder } from '../../../../src/lib/razorpayServer'
import { grantReferralRewardsForPayment } from '@/lib/referralRewards'
import {
  applyVerifiedPlanEntitlement,
  validateOrderPaymentTerms,
} from '@/lib/razorpayExpiryHandlers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const keySecret = process.env.RAZORPAY_KEY_SECRET
  if (!keySecret) {
    return NextResponse.json({ success: false, error: 'Payment verification unavailable' }, { status: 500 })
  }

  let authenticatedUser
  try {
    authenticatedUser = await requireUser(req)
  } catch {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 })
  }

  try {
    const body = await req.json()
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, billingCycle } = body

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json({ success: false, error: 'Missing payment fields' }, { status: 400 })
    }

    const expected = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex')
    const expectedBuffer = Buffer.from(expected, 'utf8')
    const signatureBuffer = Buffer.from(razorpay_signature, 'utf8')
    if (expectedBuffer.length !== signatureBuffer.length || !crypto.timingSafeEqual(expectedBuffer, signatureBuffer)) {
      return NextResponse.json({ success: false, error: 'Invalid signature' }, { status: 400 })
    }

    const order = await fetchRazorpayOrder(razorpay_order_id)
    const terms = validateOrderPaymentTerms(order, billingCycle)
    if (!terms.ok || terms.orderUserId !== authenticatedUser.id) {
      return NextResponse.json(
        {
          success: false,
          error: !terms.ok ? terms.error : 'Payment order does not match the authenticated user',
        },
        { status: !terms.ok ? terms.status : 400 }
      )
    }

    const { plan, expectedBillingCycle, draftsLimit } = terms
    const supabaseAdmin = adminDb()
    const { data: existingPayment, error: existingPaymentError } = await supabaseAdmin
      .from('payments')
      .select('user_id, plan, status')
      .eq('razorpay_payment_id', razorpay_payment_id)
      .maybeSingle()
    if (existingPaymentError) throw existingPaymentError
    if (existingPayment) {
      if (existingPayment.status === 'refunded') {
        return NextResponse.json({ success: false, error: 'Payment was refunded' }, { status: 409 })
      }
      if (existingPayment.user_id !== authenticatedUser.id || existingPayment.plan !== plan) {
        return NextResponse.json({ success: false, error: 'Payment is already associated with another user or plan' }, { status: 409 })
      }
      await grantReferralRewardsForPayment(supabaseAdmin, razorpay_payment_id)
      return NextResponse.json({ success: true, alreadyProcessed: true })
    }

  const now = new Date()
  const { error: paymentError } = await supabaseAdmin
    .from('payments')
    .insert({
      user_id: authenticatedUser.id,
      razorpay_order_id: razorpay_order_id,
      razorpay_payment_id: razorpay_payment_id,
      plan: plan,
      amount_paise: order.amount,
      status: 'success',
      created_at: now.toISOString()
    })

  console.log('Payment insert error:', paymentError)

  if (paymentError) {
    if (paymentError.code === '23505') {
      const { data: savedPayment } = await supabaseAdmin
        .from('payments')
        .select('user_id, plan, status')
        .eq('razorpay_payment_id', razorpay_payment_id)
        .maybeSingle()
      if (savedPayment?.status === 'refunded') {
        return NextResponse.json({ success: false, error: 'Payment was refunded' }, { status: 409 })
      }
      if (savedPayment?.user_id === authenticatedUser.id && savedPayment.plan === plan) {
        await grantReferralRewardsForPayment(supabaseAdmin, razorpay_payment_id)
        return NextResponse.json({ success: true, alreadyProcessed: true })
      }
      return NextResponse.json({ success: false, error: 'Payment is already associated with another user or plan' }, { status: 409 })
    }
    throw paymentError
  }

    const { data: callerProfile, error: callerProfileError } = await supabaseAdmin
      .from('profiles')
      .select('id, plan, plan_expires_at, org_id, email')
      .eq('id', authenticatedUser.id)
      .maybeSingle()
    if (callerProfileError) throw callerProfileError

    let entitlementResult: { expiresAt: string | null; orgId?: string | null }
    try {
      entitlementResult = await applyVerifiedPlanEntitlement(supabaseAdmin, {
        userId: callerProfile?.id || authenticatedUser.id,
      plan,
      billingCycle: expectedBillingCycle,
      draftsLimit,
      paymentId: razorpay_payment_id,
      now,
      createFirmOrg: async ({ orgName, ownerId, draftsLimit: firmDraftsLimit, expiresAtIso }) => {
        const { data: newOrg, error: orgError } = await supabaseAdmin.from('organizations').insert({
          name: orgName,
          owner_id: ownerId,
          seats_total: 3,
          drafts_limit: firmDraftsLimit,
          plan_started_at: new Date().toISOString(),
          plan_payment_id: razorpay_payment_id,
          plan_expires_at: expiresAtIso,
        }).select().single()

        if (orgError) {
          console.error('Failed to create organization:', orgError)
          throw new Error(orgError.message)
        }

        const { error: memberError } = await supabaseAdmin.from('organization_members').insert({
          org_id: newOrg.id,
          user_id: authenticatedUser.id,
          invited_email: authenticatedUser.email || 'owner@local',
          role: 'admin',
          status: 'active',
          joined_at: new Date().toISOString(),
        })
        if (memberError) throw memberError

        return newOrg
      },
    })
  } catch (entitlementError) {
    await supabaseAdmin.from('payments').delete().eq('razorpay_payment_id', razorpay_payment_id)
    throw entitlementError
  }

  await grantReferralRewardsForPayment(supabaseAdmin, razorpay_payment_id)
  console.log('Payment saved for user:', authenticatedUser.id)
  return NextResponse.json({ success: true, expiresAt: entitlementResult.expiresAt })
  } catch (error) {
    console.error('[razorpay/verify]', error)
    return NextResponse.json({ success: false, error: 'Payment verification failed' }, { status: 500 })
  }
}
