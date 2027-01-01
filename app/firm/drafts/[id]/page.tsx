import FirmDraftDetailPage from '@/components/firm/FirmDraftDetailPage';

export default async function FirmDraftDetailRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <FirmDraftDetailPage draftId={id} />;
}
