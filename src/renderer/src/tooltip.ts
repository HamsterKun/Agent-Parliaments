export interface TipAnchor { left: number; top: number; width: number; height: number }

const GAP = 7;
const MARGIN = 8;

/** The point a tooltip hangs from: the element, or the spot under the pointer when the element is wide or tall */
export function tipAnchor(rect: TipAnchor, pointer?: { x: number; y: number }): TipAnchor {
  const wide = pointer && rect.width > 240;
  const tall = pointer && rect.height > 80;
  return {
    left: wide ? pointer.x : rect.left, width: wide ? 0 : rect.width,
    top: tall ? pointer.y - 8 : rect.top, height: tall ? 24 : rect.height,
  };
}

/** Below the anchor (or above, when asked or when there is no room), centred on it and kept inside the window */
export function placeTip(anchor: TipAnchor, tip: { width: number; height: number }, view: { width: number; height: number },
  side: 'top' | 'bottom' = 'bottom'): { left: number; top: number } {
  const above = anchor.top - GAP - tip.height;
  const below = anchor.top + anchor.height + GAP;
  const fitsBelow = below + tip.height <= view.height - MARGIN;
  const top = (side === 'top' && above >= MARGIN) || (!fitsBelow && above >= MARGIN) ? above : below;
  const left = anchor.left + anchor.width / 2 - tip.width / 2;
  return {
    left: Math.round(Math.max(MARGIN, Math.min(left, view.width - MARGIN - tip.width))),
    top: Math.round(Math.max(MARGIN, Math.min(top, view.height - MARGIN - tip.height))),
  };
}
