import { describe, expect, it } from 'vitest';
import { placeTip, tipAnchor } from '../src/renderer/src/tooltip';

const view = { width: 1000, height: 600 };
const tip = { width: 100, height: 26 };

describe('tooltip placement', () => {
  it('sits centred below its element, or above when asked or out of room', () => {
    expect(placeTip({ left: 400, top: 100, width: 40, height: 20 }, tip, view)).toEqual({ left: 370, top: 127 });
    expect(placeTip({ left: 400, top: 560, width: 40, height: 20 }, tip, view)).toEqual({ left: 370, top: 527 });
    expect(placeTip({ left: 400, top: 100, width: 40, height: 20 }, tip, view, 'top')).toEqual({ left: 370, top: 67 });
    expect(placeTip({ left: 400, top: 10, width: 40, height: 20 }, tip, view, 'top')).toEqual({ left: 370, top: 37 });
  });

  it('stays inside the window', () => {
    expect(placeTip({ left: 0, top: 100, width: 20, height: 20 }, tip, view).left).toBe(8);
    expect(placeTip({ left: 980, top: 100, width: 20, height: 20 }, tip, view).left).toBe(892);
  });

  it('follows the pointer on wide or tall elements, not on small ones or with keyboard focus', () => {
    const pointer = { x: 700, y: 300 };
    expect(tipAnchor({ left: 100, top: 90, width: 800, height: 30 }, pointer)).toEqual({ left: 700, width: 0, top: 90, height: 30 });
    expect(tipAnchor({ left: 100, top: 0, width: 6, height: 600 }, pointer)).toEqual({ left: 100, width: 6, top: 292, height: 24 });
    expect(tipAnchor({ left: 100, top: 90, width: 30, height: 30 }, pointer)).toEqual({ left: 100, width: 30, top: 90, height: 30 });
    expect(tipAnchor({ left: 100, top: 90, width: 800, height: 30 })).toEqual({ left: 100, width: 800, top: 90, height: 30 });
  });
});
