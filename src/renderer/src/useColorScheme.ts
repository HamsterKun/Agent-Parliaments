import { useSyncExternalStore } from 'react';

const media = window.matchMedia('(prefers-color-scheme: dark)');
const subscribe = (change: () => void) => {
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
};

/** Whether the app is showing its dark theme (the main process applies the user's choice to the media query) */
export function useDarkMode(): boolean {
  return useSyncExternalStore(subscribe, () => media.matches);
}
