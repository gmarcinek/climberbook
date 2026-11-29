'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

type CareUpdate = { kind?: string; start?: string; end?: string };

/**
 * Listens to the server-sent calendar updates and quietly refreshes the
 * affected month caches in the background. Months outside the pushed range
 * stay untouched; EventSource reconnects on its own after network drops.
 */
export function CareLiveUpdates() {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/care/updates');
    source.onmessage = (message) => {
      let update: CareUpdate;
      try {
        update = JSON.parse(message.data) as CareUpdate;
      } catch {
        return;
      }
      if (update.kind === 'expenses') {
        void queryClient.invalidateQueries({ queryKey: ['careExpenses'] });
        return;
      }
      if (update.kind !== 'events') return;
      const startMonth = update.start?.slice(0, 7);
      const endMonth = update.end?.slice(0, 7);
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const [root, scope, month] = query.queryKey;
          if (root !== 'careEvents') return false;
          if (scope !== 'month' || typeof month !== 'string') return true;
          if (!startMonth || !endMonth) return true;
          return month >= startMonth && month <= endMonth;
        },
      });
      ['careUpcoming', 'careSummary', 'careTodos'].forEach((key) => {
        void queryClient.invalidateQueries({ queryKey: [key] });
      });
    };
    return () => source.close();
  }, [queryClient]);

  return null;
}
