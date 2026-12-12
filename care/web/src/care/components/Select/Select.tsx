import type { SelectHTMLAttributes } from 'react';
import styles from './Select.module.css';

type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & {
  grow?: boolean;
  size?: 'medium' | 'small';
};

export function Select({
  className,
  grow = false,
  size = 'medium',
  ...props
}: SelectProps) {
  return (
    <select
      {...props}
      className={[
        styles.control,
        size === 'small' && styles.small,
        grow && styles.grow,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    />
  );
}
