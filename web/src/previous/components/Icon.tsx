import type { ReactElement } from 'react';

const GLYPHS = {
  alert: <path d="M12 3.5 2.5 20h19L12 3.5ZM12 10v4.5M12 17.3v.2" />,
  arrowUp: <path d="M12 20V5M5.5 11.5 12 5l6.5 6.5" />,
  bed: <path d="M3 5v14M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-7v6M7 12.5h.01" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  hourglass: (
    <path d="M6 3.5h12M6 20.5h12M7.5 3.5c0 4.5 9 4.5 9 8.5s-9 4-9 8.5M16.5 3.5c0 4.5-9 4.5-9 8.5s9 4 9 8.5" />
  ),
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z" />,
  offline: (
    <path d="M3 3l18 18M8.5 15.5a5 5 0 0 1 6 -.5M5 12a10 10 0 0 1 4-2.4M13 9.1a10 10 0 0 1 6 2.9M12 19h.01" />
  ),
  online: <path d="M8.5 15.5a5 5 0 0 1 7 0M5 12a10 10 0 0 1 14 0M12 19h.01" />,
  pause: <path d="M8 5v14M16 5v14" />,
  play: <path d="M7 4.5v15l12-7.5L7 4.5Z" />,
  question: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.5v.2" />
    </>
  ),
  people: (
    <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 19a6 6 0 0 1 12 0M16 5.2a3 3 0 0 1 0 5.6M17.5 13.5A6 6 0 0 1 21 19" />
  ),
  screen: <path d="M3 5h18v11H3zM9 20h6M12 16v4" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  system: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v17a8.5 8.5 0 0 0 0-17Z" fill="currentColor" />
    </>
  ),
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof GLYPHS;

/** Siempre decorativo: el texto que lo acompaña, o el nombre del control, dice lo mismo. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {GLYPHS[name]}
    </svg>
  );
}
