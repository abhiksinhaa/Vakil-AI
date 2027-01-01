import { Protected } from '@/components/RouteGuard';
import AccountSelectionPage from '@/components/onboarding/AccountSelectionPage';

export default function WelcomePage() {
  return (
    <Protected>
      <AccountSelectionPage />
    </Protected>
  );
}
