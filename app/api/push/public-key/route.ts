export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
  if (!publicKey) {
    return Response.json({ error: 'VAPID public key is not configured.' }, { status: 503 });
  }
  return Response.json({ publicKey });
}
