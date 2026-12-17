import { Protected } from '@/components/RouteGuard';
import AddCasePage from '@/components/AddCasePage';

export default function AddCaseRoute() {
  return (
    <Protected>
      <AddCasePage />
    </Protected>
  );
}
