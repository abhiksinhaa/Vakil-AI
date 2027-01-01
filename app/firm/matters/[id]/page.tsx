import FirmMatterDetailPage from '@/components/firm/FirmMatterDetailPage';

export default async function FirmMatterDetailRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <FirmMatterDetailPage matterId={id} />;
}
