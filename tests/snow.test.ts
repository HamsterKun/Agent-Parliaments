import { describe, expect, it } from 'vitest';
import { drift, edgeDrop, isSnowSeason } from '../src/renderer/src/snow';

describe('winter easter egg', () => {
  it('snows from December to the end of February only', () => {
    const months = Array.from({ length: 12 }, (_, month) => month).filter(month => isSnowSeason(new Date(2026, month, 15)));
    expect(months).toEqual([0, 1, 11]);
    expect(isSnowSeason(new Date(2026, 10, 30, 23, 59))).toBe(false);
    expect(isSnowSeason(new Date(2028, 1, 29, 23, 59))).toBe(true);
    expect(isSnowSeason(new Date(2027, 2, 1))).toBe(false);
  });

  it('settles along the rounded top edge: nothing at the ends, a few pixels in between', () => {
    expect(edgeDrop(0, 500, 16)).toBe(16);
    expect(edgeDrop(500, 500, 16)).toBe(16);
    expect(edgeDrop(250, 500, 16)).toBe(0);
    expect(drift(0, 500, 1)).toBe(0);
    expect(drift(500, 500, 1)).toBe(0);
    expect(drift(250, 500, 0)).toBe(0);
    for (let x = 40; x < 460; x += 7) {
      expect(drift(x, 500, 1)).toBeGreaterThan(2);
      expect(drift(x, 500, 1)).toBeLessThan(9);
    }
  });
});
