import FirmPricingPage from '@/components/firm/FirmPricingPage';
import { Protected } from '@/components/RouteGuard';

export default function FirmPricingRoute() {
  return (
    <Protected>
      <FirmPricingPage />
    </Protected>
  );
}
