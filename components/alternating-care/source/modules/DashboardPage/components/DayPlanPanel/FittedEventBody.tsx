'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface FittedEventBodyProps {
  className: string;
  title: ReactNode;
  description?: string;
  maxTitleLines: number;
  children?: ReactNode;
}

const setClamp = (element: HTMLElement, lines: number) =>
  element.style.setProperty('-webkit-line-clamp', String(lines));

// Title and description wrap while the tile has room for whole lines; the
// last line that fits ends with an ellipsis and nothing is cut mid-line.
export function FittedEventBody({
  className,
  title,
  description,
  maxTitleLines,
  children,
}: FittedEventBodyProps) {
  const bodyRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const fit = () => {
      const heading = body.querySelector('h3');
      const text = body.querySelector('p');
      if (!heading) return;
      const bodyStyle = getComputedStyle(body);
      const available =
        body.clientHeight -
        parseFloat(bodyStyle.paddingTop) -
        parseFloat(bodyStyle.paddingBottom);
      const titleLineHeight = parseFloat(getComputedStyle(heading).lineHeight);
      setClamp(
        heading,
        Math.max(1, Math.min(maxTitleLines, Math.floor(available / titleLineHeight))),
      );
      if (!text) return;
      text.style.display = '';
      const textStyle = getComputedStyle(text);
      const remaining =
        available -
        heading.getBoundingClientRect().height -
        parseFloat(bodyStyle.rowGap || '0') -
        parseFloat(textStyle.marginTop);
      const textLines = Math.floor(remaining / parseFloat(textStyle.lineHeight));
      if (textLines < 1) text.style.display = 'none';
      else setClamp(text, textLines);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(body);
    return () => observer.disconnect();
  }, [title, description, maxTitleLines]);

  return (
    <div ref={bodyRef} className={className}>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}
