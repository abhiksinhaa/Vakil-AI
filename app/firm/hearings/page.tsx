import { Suspense } from 'react';
import FirmHearingsPage from '@/components/firm/FirmHearingsPage';

export default function FirmHearingsRoute() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f8fbff] p-6 text-sm text-[#526b91]">Loading hearings…</div>}>
      <FirmHearingsPage />
    </Suspense>
  );
}
