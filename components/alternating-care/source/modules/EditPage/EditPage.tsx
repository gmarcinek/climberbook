'use client';

import { listCareEvents } from '@api/db/events/careEventsApi';
import { TimelineEventDialog } from '@app/timeline/TimelineEventDialog';
import DashboardContainer from '@components/DashboardContainer/DashboardContainer';
import { ErrorMessage } from '@components/ErrorMessage/ErrorMessage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppSearchParams } from '@utils/useAppSearchParams';
import { useRouter } from 'next/navigation';

/** The /edit route: the shared event / task editor for one event group. */
export const EditPage = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { groupId, startDate, endDate, searchParams } = useAppSearchParams();
  const requestedReturnUrl = searchParams.get('returnUrl');
  const returnUrl =
    requestedReturnUrl?.startsWith('/alternating-care') === true
      ? requestedReturnUrl
      : `/alternating-care/calendar?startDate=${startDate ?? ''}&endDate=${endDate ?? ''}`;
  // The whole group, so the form edits every day of the event.
  const query = useQuery({
    queryKey: ['careEvents', 'group', groupId],
    queryFn: () => listCareEvents({ groupId }),
    enabled: Boolean(groupId),
  });

  if (query.isError) {
    return <ErrorMessage message={'Unexpected error occurred'} />;
  }

  return (
    <DashboardContainer>
      {query.data && query.data.length > 0 && (
        <TimelineEventDialog
          groupEvents={query.data}
          redirectAfterSave={returnUrl}
          onClose={() => router.push(returnUrl)}
          onSaved={() => {
            void queryClient.invalidateQueries({ queryKey: ['careEvents'] });
            void queryClient.invalidateQueries({ queryKey: ['careTodos'] });
            void queryClient.invalidateQueries({ queryKey: ['careUpcoming'] });
          }}
        />
      )}
    </DashboardContainer>
  );
};
