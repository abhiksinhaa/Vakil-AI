import FirmClientDetailPage from '@/components/firm/FirmClientDetailPage';

export default async function FirmClientDetailRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <FirmClientDetailPage clientId={id} />;
}
