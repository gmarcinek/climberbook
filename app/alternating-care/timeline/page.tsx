'use client';

import { Suspense } from 'react';
import TimelinePage from '@/components/alternating-care/source/app/timeline/page';

export default function AlternatingCareTimelineRoute() {
  return (
    <Suspense fallback={null}>
      <TimelinePage />
    </Suspense>
  );
}