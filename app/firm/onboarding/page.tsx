import { Protected } from '@/components/RouteGuard';
import FirmOnboardingPage from '@/components/onboarding/FirmOnboardingPage';

export default function FirmOnboardingRoute() {
  return (
    <Protected>
      <FirmOnboardingPage />
    </Protected>
  );
}
