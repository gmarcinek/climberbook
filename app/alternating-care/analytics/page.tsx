'use client';

import { Suspense } from 'react';
import AnalyticsPage from '@/components/alternating-care/source/app/analytics/page';

export default function AlternatingCareAnalyticsRoute() {
  return (
    <Suspense fallback={null}>
      <AnalyticsPage />
    </Suspense>
  );
}
