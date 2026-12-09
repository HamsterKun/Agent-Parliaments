import React, { useEffect, useRef, useState } from 'react';

interface DockStackProps {
  children: React.ReactNode;
  /** Resting edge length of every item, px (items are square) */
  size?: number;
  /** Negative margin between items at rest, px: they overlap like a stack */
  restOverlap?: number;
  /** Gap between items once the dock is active, px */
  gap?: number;
  /** Scale of an item sitting exactly under the cursor */
  maxScale?: number;
  /** Falloff width in item pitches: how far from the cursor neighbours still swell */
  spread?: number;
  /** false = purely decorative: the overlapping stack ignores the pointer */
  interactive?: boolean;
  className?: string;
}

/**
 * macOS-Dock style magnifier. At rest the items overlap; when the pointer enters they fan out and
 * every item scales by a smooth Gaussian of its distance to the cursor, so the curve of sizes follows
 * the pointer continuously (peak in the middle, monotone toward an end).
 *
 * Distances are measured against the *unmagnified* layout around the stack's centre, which never
 * moves (the parent centres the stack), so magnification cannot feed back into the measurement.
 * Items really widen and push their neighbours apart, and grow upward from a fixed baseline:
 * the stack's box keeps its resting height, so nothing below it shifts.
 */
export const DockStack: React.FC<DockStackProps> = ({
  children,
  size = 56,
  restOverlap = -10,
  gap = 8,
  maxScale = 1.6,
  spread = 0.9,
  interactive = true,
  className = '',
}) => {
  const items = React.Children.toArray(children);
  const count = items.length;
  const [scales, setScales] = useState<number[] | null>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const pointerX = useRef(0);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const measure = () => {
    frame.current = 0;
    const stack = stackRef.current;
    if (!stack) return;
    const rect = stack.getBoundingClientRect();
    const pitch = size + gap;
    const sigma = spread * pitch;
    const cursor = pointerX.current - (rect.left + rect.width / 2);
    setScales(
      Array.from({ length: count }, (_, index) => {
        const centre = (index - (count - 1) / 2) * pitch;
        const distance = cursor - centre;
        return 1 + (maxScale - 1) * Math.exp(-(distance * distance) / (2 * sigma * sigma));
      }),
    );
  };

  const track = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    pointerX.current = event.clientX;
    if (!frame.current) frame.current = requestAnimationFrame(measure);
  };

  const release = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    setScales(null);
  };

  const active = scales !== null;
  return (
    <div
      ref={stackRef}
      className={`dock-stack ${active ? 'is-active' : ''} ${className}`}
      style={{ height: size }}
      onPointerEnter={interactive ? track : undefined}
      onPointerMove={interactive ? track : undefined}
      onPointerLeave={interactive ? release : undefined}
    >
      {items.map((item, index) => {
        const scale = scales?.[index] ?? 1;
        const lift = (scale - 1) / (maxScale - 1 || 1);
        return (
          <div
            key={React.isValidElement(item) && item.key != null ? item.key : index}
            className="dock-item"
            style={{
              width: size * scale,
              marginLeft: index === 0 ? 0 : active ? gap : restOverlap,
            }}
          >
            <div
              className="dock-item-face"
              style={{
                transform: `scale(${scale})`,
                boxShadow: lift > 0.02 ? `0 ${10 * lift}px ${18 * lift}px -${8 * lift}px rgba(15, 23, 42, ${0.28 * lift})` : undefined,
              }}
            >
              {item}
            </div>
          </div>
        );
      })}
    </div>
  );
};
