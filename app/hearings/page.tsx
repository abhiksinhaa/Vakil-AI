import { Protected } from '@/components/RouteGuard';
import HearingsPage from '@/components/HearingsPage';

export default function HearingsRoute() {
  return (
    <Protected>
      <HearingsPage />
    </Protected>
  );
}
