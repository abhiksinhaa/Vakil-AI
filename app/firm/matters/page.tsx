import { Suspense } from 'react';
import FirmMattersPage from '@/components/firm/FirmMattersPage';

export default function FirmMattersRoute() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f8fbff] p-6 text-sm text-[#526b91]">Loading matters…</div>}>
      <FirmMattersPage />
    </Suspense>
  );
}
