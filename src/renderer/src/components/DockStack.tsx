import React, { useEffect, useRef } from 'react';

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

/** Time constants of the exponential easing, ms: how quickly sizes follow the cursor, and how
 *  quickly the stack fans out from (and folds back into) its overlapping rest state. */
const SCALE_TAU = 55;
const FAN_TAU = 85;
const SETTLED = 0.001;

/**
 * macOS-Dock style magnifier. At rest the items overlap; when the pointer enters they fan out and
 * every item scales by a smooth Gaussian of its distance to the cursor, so the curve of sizes follows
 * the pointer continuously (peak in the middle, monotone toward an end).
 *
 * Distances are measured against the *unmagnified* layout around the stack's centre, which never
 * moves (the parent centres the stack), so magnification cannot feed back into the measurement.
 * Items really widen and push their neighbours apart, and grow upward from a fixed baseline:
 * the stack's box keeps its resting height, so nothing below it shifts.
 *
 * One requestAnimationFrame loop eases the scales and the fan-out together and writes every
 * item's width, spacing and transform from the same values in the same frame. Separate CSS
 * transitions on those properties drift apart whenever the pointer moves in and out quickly,
 * which made items overlap or leave gaps mid-animation.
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
  const stackRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const faceRefs = useRef<(HTMLDivElement | null)[]>([]);
  const motion = useRef({ frame: 0, last: 0, pointerX: null as number | null, scales: [] as number[], fan: 0 });

  useEffect(() => () => cancelAnimationFrame(motion.current.frame), []);

  const targetScales = (pointerX: number | null): number[] => {
    const stack = stackRef.current;
    if (pointerX === null || !stack) return Array<number>(count).fill(1);
    const rect = stack.getBoundingClientRect();
    const pitch = size + gap;
    const sigma = spread * pitch;
    const cursor = pointerX - (rect.left + rect.width / 2);
    return Array.from({ length: count }, (_, index) => {
      const distance = cursor - (index - (count - 1) / 2) * pitch;
      return 1 + (maxScale - 1) * Math.exp(-(distance * distance) / (2 * sigma * sigma));
    });
  };

  const paint = () => {
    const { scales, fan } = motion.current;
    const spacing = restOverlap + (gap - restOverlap) * fan;
    for (let index = 0; index < count; index++) {
      const item = itemRefs.current[index];
      const face = faceRefs.current[index];
      if (!item || !face) continue;
      const scale = scales[index] ?? 1;
      const lift = (scale - 1) / (maxScale - 1 || 1);
      item.style.width = `${size * scale}px`;
      item.style.marginLeft = index === 0 ? '0px' : `${spacing}px`;
      face.style.transform = scale === 1 ? '' : `scale(${scale})`;
      face.style.setProperty('--dock-item-shadow', lift > 0.02
        ? `0 ${10 * lift}px ${18 * lift}px -${8 * lift}px rgba(15, 23, 42, ${0.28 * lift})`
        : 'none');
    }
  };

  const step = (now: number) => {
    const state = motion.current;
    const dt = state.last ? Math.min(64, now - state.last) : 16;
    state.last = now;
    const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scaleEase = instant ? 1 : 1 - Math.exp(-dt / SCALE_TAU);
    const fanEase = instant ? 1 : 1 - Math.exp(-dt / FAN_TAU);

    const targets = targetScales(state.pointerX);
    const fanTarget = state.pointerX === null ? 0 : 1;
    let moving = Math.abs(fanTarget - state.fan) > SETTLED;
    state.fan += (fanTarget - state.fan) * fanEase;
    state.scales = targets.map((target, index) => {
      const current = state.scales[index] ?? 1;
      if (Math.abs(target - current) > SETTLED) moving = true;
      return current + (target - current) * scaleEase;
    });

    if (!moving) {
      state.fan = fanTarget;
      state.scales = targets;
    }
    paint();
    if (moving) {
      state.frame = requestAnimationFrame(step);
    } else {
      state.frame = 0;
      state.last = 0;
    }
  };

  const animate = () => {
    if (!motion.current.frame) motion.current.frame = requestAnimationFrame(step);
  };

  const track = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    motion.current.pointerX = event.clientX;
    animate();
  };

  const release = () => {
    motion.current.pointerX = null;
    animate();
  };

  return (
    <div
      ref={stackRef}
      className={`dock-stack ${className}`}
      style={{ height: size }}
      onPointerEnter={interactive ? track : undefined}
      onPointerMove={interactive ? track : undefined}
      onPointerLeave={interactive ? release : undefined}
    >
      {items.map((item, index) => (
        <div
          key={React.isValidElement(item) && item.key != null ? item.key : index}
          ref={element => { itemRefs.current[index] = element; }}
          className="dock-item"
          style={{ width: size, marginLeft: index === 0 ? 0 : restOverlap }}
        >
          <div ref={element => { faceRefs.current[index] = element; }} className="dock-item-face">
            {item}
          </div>
        </div>
      ))}
    </div>
  );
};
