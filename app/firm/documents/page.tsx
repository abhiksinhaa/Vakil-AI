import { Suspense } from 'react';
import FirmDocumentsPage from '@/components/firm/FirmDocumentsPage';

export default function FirmDocumentsRoute() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f4f8ff] p-6 text-sm text-[#526b91]">Loading firm documents…</div>}>
      <FirmDocumentsPage />
    </Suspense>
  );
}
