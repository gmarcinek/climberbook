'use client';

import { CalendarEvent } from '@api/db/types';
import { Avatar } from '@mui/material';
import { getTextColor } from '@utils/color';
import { getEventTypeIcon } from '@utils/eventTypeIcons';
import { PropsWithChildren } from 'react';

interface CalendarEventAvatarProps extends PropsWithChildren {
  event?: CalendarEvent;
  className?: string;
  variant?: React.ComponentProps<typeof Avatar>['variant'];
  size?: 6 | 8 | 12 | 14 | 16 | 18 | 20 | 22 | 24 | 32 | 48 | 64 | 80 | 128;
}

export default function CalendarEventAvatar(props: CalendarEventAvatarProps) {
  const { event, variant = 'circular', size = 48, className } = props;
  const iconSize = size >= 20 ? size / 2 : size - 4;

  if (!event) {
    return;
  }

  const Icon = getEventTypeIcon(event.type);

  return (
    <Avatar
      variant={variant}
      className={className}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        background: `${event.style?.background}`,
      }}
    >
      <Icon color={getTextColor(event.style?.background)} size={iconSize} />
    </Avatar>
  );
}
