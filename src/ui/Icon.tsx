import type { ReactNode } from 'react';

const shapes: Record<string, ReactNode> = {
  plate: <path d="M12 3v9m-3-3 3 3 3-3M3 15l9 4 9-4m-18 4 9 4 9-4"/>,
  drop: <path d="M12 3v12m-4-4 4 4 4-4M4 19h16"/>,
  model: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5m-8 4.5v9"/></>,
  move: <path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>,
  rotate: <><path d="M5 8a8 8 0 1 1-1 7M4 3v6h6"/><circle cx="12" cy="12" r="1.5"/></>,
  size: <><path d="M4 10V4h6m4 16h6v-6M4 4l6 6m10 10-6-6"/><path d="M13 4h7v7M4 13v7h7" strokeDasharray="2 3"/></>,
  draw: <><path d="m4 16 1 4 4-1L20 8l-4-4L4 16Zm9-9 4 4"/><path d="M3 22h18"/></>,
  contour: <path d="M5 15C1 11 7 9 9 6s9-4 12 1-4 6-5 10-8 3-11-2Z"/>,
  outline: <><path d="m5 18 4-12 10 3-1 10-13-1Z"/><circle cx="5" cy="18" r="2"/><circle cx="9" cy="6" r="2"/><circle cx="19" cy="9" r="2"/></>,
  plane: <path d="m3 12 9-6 9 6-9 6-9-6Zm1 7h16"/>,
  local: <><path d="M4 6h16v12H4z"/><path d="m7 15 10-6"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  connector: <path d="M3 8h7v3h4V8h7v8h-7v-3h-4v3H3z"/>,
  alert: <><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5m0 3h.01"/></>,
  support: <path d="M3 21h18M12 21V11m0 5-6-5V6m6 8 6-5V4M3 6h6m6-2h6"/>,
  solo: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
  undo: <path d="m8 4-5 5 5 5m-5-5h10a7 7 0 0 1 0 14" transform="translate(0,-2)"/>,
  redo: <path d="m16 4 5 5-5 5m5-5H11a7 7 0 0 0 0 14" transform="translate(0,-2)"/>,
  check: <path d="m4 12 5 5L20 6"/>,
  split: <><path d="m12 2 8.7 5v10L12 22l-8.7-5V7L12 2Z"/><path d="m3.3 7 8.7 5 8.7-5M12 12v10M7.7 4.5l8.6 5v5"/></>,
  upload: <><path d="M12 16V4m-4 4 4-4 4 4M5 14v5h14v-5"/></>,
  download: <><path d="M12 4v12m-4-4 4 4 4-4M5 16v4h14v-4"/></>,
  layers: <><path d="m12 4 8 4-8 4-8-4 8-4Zm-8 8 8 4 8-4m-16 4 8 4 8-4"/></>,
  frame: <><path d="M9 4H4v5m11-5h5v5m0 6v5h-5M4 15v5h5"/><circle cx="12" cy="12" r="2"/></>,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>,
  cut: <><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="m8 8 12 12M8 16l12-12M13 11l-1 1"/></>,
  guide: <><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6m-6 5h6m-6 5h4"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  file: <><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/></>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/></>,
};

/** Reusable editor icon. Adjacent text or the parent control provides its accessible name. */
export function Icon({ name, size = 19 }: { name: keyof typeof shapes; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg>;
}
