'use client';

import { Suspense } from 'react';
import { MixView } from '@/components/Mixes';
import { ListSkeleton } from '@/components/ui';

export default function MixPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <MixView />
    </Suspense>
  );
}
