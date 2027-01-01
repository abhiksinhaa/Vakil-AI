import { Suspense } from 'react';
import FirmDraftingPage from '@/components/firm/FirmDraftingPage';

export default function FirmDraftingRoute() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f4f8ff] p-6 text-sm text-[#526b91]">Loading drafting workspace…</div>}>
      <FirmDraftingPage />
    </Suspense>
  );
}
