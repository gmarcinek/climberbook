'use client';

import PlannedCarePage from '@/components/alternating-care/source/app/planned-care/page';
import { useEffect, useState } from 'react';

// Client-only (the page depends on today's date and client-side profile data),
// but statically imported so its CSS ships with the route and survives HMR.
export default function AlternatingCarePlannedCareRoute() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? <PlannedCarePage /> : null;
}