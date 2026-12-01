import { Protected } from '@/components/RouteGuard';
import MatterDetailPage from '@/components/MatterDetailPage';

export default async function MatterRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Protected>
      <MatterDetailPage id={id} />
    </Protected>
  );
}
