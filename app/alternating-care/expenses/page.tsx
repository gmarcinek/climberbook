'use client';

import { Suspense } from 'react';
import TimelinePage from '@/components/alternating-care/source/app/timeline/page';

export default function AlternatingCareExpensesRoute() {
  return (
    <Suspense fallback={null}>
      <TimelinePage section='expenses' />
    </Suspense>
  );
}