import { create } from 'zustand';

/** The snow comes out in winter: December to the end of February, by the computer's clock */
export function isSnowSeason(date = new Date()): boolean {
  return [11, 0, 1].includes(date.getMonth());
}

/** Top edge of a box with rounded corners at x: 0 along the flat part, lower towards the corners */
export function edgeDrop(x: number, width: number, radius: number): number {
  const inset = Math.min(x, width - x);
  if (inset >= radius) return 0;
  const run = radius - Math.max(0, inset);
  return radius - Math.sqrt(radius * radius - run * run);
}

/** Height of the settled snow at x (px) for a depth of 0 to 1: gentle drifts that thin out before the corners */
export function drift(x: number, width: number, depth: number): number {
  const inset = Math.min(x, width - x);
  const taper = Math.min(1, Math.max(0, (inset - 5) / 26));
  const waves = 5.4 + 1.1 * Math.sin(x / 23) + 0.8 * Math.sin(x / 9.5 + 1.3) + 0.9 * Math.sin(x / 61 + 0.6);
  return Math.max(0, waves * depth * taper * taper * (3 - 2 * taper));
}

const SNOW_KEY = 'ap.snow';

/** Whether it is snowing; the snowman turns it off and on, and the choice is remembered */
export const useSnowStore = create<{ falling: boolean; toggle: () => void }>((set, get) => ({
  falling: globalThis.localStorage?.getItem(SNOW_KEY) !== 'off',
  toggle: () => {
    const falling = !get().falling;
    localStorage.setItem(SNOW_KEY, falling ? 'on' : 'off');
    set({ falling });
  },
}));
