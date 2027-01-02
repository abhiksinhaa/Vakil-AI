import { Suspense } from 'react';
import FirmClientsPage from '@/components/firm/FirmClientsPage';

export default function FirmClientsRoute() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f8fbff] p-6 text-sm text-[#526b91]">Loading clients…</div>}>
      <FirmClientsPage />
    </Suspense>
  );
}
