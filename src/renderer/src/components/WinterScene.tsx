import { useEffect, useRef, useState } from 'react';
import { drift, edgeDrop, isSnowSeason, useSnowStore } from '../snow';
import { useT } from '../store/useParliamentStore';

/** Sky above the composer the snow falls through, and how far a flake may drift down in front of it */
const SKY = 92;
const FRONT = 44;
const CORNER = 16;
const FLAKES_PER_100PX = 4.5;
const FRAME_MS = 1000 / 30;

interface Flake { x: number; y: number; r: number; speed: number; sway: number; phase: number; alpha: number; front: boolean }

/** Settled snow, 0 to 1. Kept between screens, so opening a session does not start from a bare edge. */
let depth = 0;

function newFlake(width: number, anywhere: boolean): Flake {
  const r = 0.7 + Math.random() ** 2 * 1.5;
  return {
    x: Math.random() * width, y: anywhere ? Math.random() * SKY : -4 - Math.random() * 12,
    r, speed: 9 + r * 8 + Math.random() * 6, sway: 3 + Math.random() * 6, phase: Math.random() * 6.3,
    alpha: 0.55 + Math.random() * 0.45, front: Math.random() < 0.16,
  };
}

/**
 * Winter easter egg on a composer (December to February): light snow that settles along its top edge, and a
 * snowman. Goes last inside a positioned composer. Clicking the snowman stops or restarts the snow.
 */
export function WinterScene({ snowman = true }: {
  /** Off while something sits right above the composer, which the snowman would cover */
  snowman?: boolean;
}) {
  const [season] = useState(() => isSnowSeason());
  return season ? <Winter snowman={snowman} /> : null;
}

function Winter({ snowman }: { snowman: boolean }) {
  const t = useT();
  const falling = useSnowStore(state => state.falling);
  const toggle = useSnowStore(state => state.toggle);
  const [waves, setWaves] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Outlives a toggle: flakes already in the air finish falling when the snow is stopped
  const sky = useRef<Flake[]>([]);

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext('2d')!;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let colors = { flake: '', top: '', base: '' };
    let colorsAt = -Infinity;
    let frame = 0;
    let last = 0;

    const draw = (now: number) => {
      // The theme and the home page's mode change the colours; twice a second is soon enough to notice
      if (now - colorsAt > 500) {
        const style = getComputedStyle(element);
        colors = { flake: style.getPropertyValue('--snow-flake'), top: style.getPropertyValue('--snow-top'), base: style.getPropertyValue('--snow-base') };
        colorsAt = now;
      }
      context.clearRect(0, 0, width, SKY + FRONT);
      context.fillStyle = colors.flake;
      for (const flake of sky.current) {
        const below = Math.max(0, flake.y - SKY);
        context.globalAlpha = flake.alpha * Math.min(1, Math.max(0, flake.y + 4) / 18) * (below ? 0.6 * Math.max(0, 1 - below / FRONT) : 1);
        context.beginPath();
        context.arc(flake.x + Math.sin(flake.phase) * flake.sway, flake.y, flake.r, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      if (depth <= 0.01) return;
      const fill = context.createLinearGradient(0, SKY - 8, 0, SKY + 3);
      fill.addColorStop(0, colors.top);
      fill.addColorStop(1, colors.base);
      context.fillStyle = fill;
      context.beginPath();
      for (let x = 0; x <= width; x += 3) context.lineTo(x, SKY + edgeDrop(x, width, CORNER) - drift(x, width, depth));
      for (let x = width; x >= 0; x -= 3) context.lineTo(x, SKY + edgeDrop(x, width, CORNER) + 1);
      context.fill();
    };

    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      if (now - last < FRAME_MS - 2) return;
      // After a pause (hidden window, busy page) carry on from where it was instead of jumping ahead
      const seconds = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!falling) depth = Math.max(0, depth - seconds / 2.5);
      sky.current = sky.current.flatMap(flake => {
        flake.y += flake.speed * seconds;
        flake.phase += seconds * 0.9;
        const landed = flake.front ? flake.y > SKY + FRONT : flake.y > SKY - 2;
        if (!landed) return [flake];
        if (!falling) return [];
        if (!flake.front) depth = Math.min(1, depth + 0.012);
        return [newFlake(width, false)];
      });
      draw(now);
      // Stopped, landed and melted: nothing left to animate
      if (!falling && !sky.current.length && depth === 0) cancelAnimationFrame(frame);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      if (document.hidden || !width) return;
      if (still.matches) {
        sky.current = [];
        depth = falling ? 1 : 0;
        colorsAt = -Infinity;
        frame = requestAnimationFrame(draw);
        return;
      }
      frame = requestAnimationFrame(step);
    };

    const resize = new ResizeObserver(() => {
      const next = element.clientWidth;
      if (!next || next === width) return;
      const first = width === 0;
      width = next;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round((SKY + FRONT) * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.round(width / 100 * FLAKES_PER_100PX);
      if (falling) sky.current = Array.from({ length: count }, (_, index) => sky.current[index] ?? newFlake(width, first));
      start();
    });
    resize.observe(element);
    document.addEventListener('visibilitychange', start);
    still.addEventListener('change', start);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener('visibilitychange', start);
      still.removeEventListener('change', start);
    };
  }, [falling]);

  const label = t(falling ? 'snow.stop' : 'snow.start');
  return (
    <>
      {snowman && (
        <button type="button" className="snowman" title={label} data-tip-side="top" aria-label={label}
          onClick={() => { setWaves(count => count + 1); toggle(); }}>
          {/* A new key replays the hop and the wave on every click */}
          <svg key={waves} viewBox="0 0 44 50" aria-hidden="true" className={waves ? 'snowman-wave' : ''}>
            <g className="snowman-body">
              <path d="M12.5 28.5 5 22.5m2.6 2.1L4.4 26" className="snowman-stick" />
              <circle cx="22" cy="36.5" r="13" className="snowman-snow" />
              <circle cx="22" cy="18.5" r="9" className="snowman-snow" />
              <path d="M13.6 24.2q8.4 5 16.8 0l.7 3.4q-9.1 5.2-18.2 0z" fill="#e25563" />
              <path d="m15.4 27.4 4.2 1.4-1.7 8-4.3-1.3z" fill="#cf4453" />
              <path d="M14.8 11.6h14.4v1.6H14.8z" fill="#e25563" />
              <path d="M16 2.2h12v9.6H16z" className="snowman-hat" />
              <rect x="11.6" y="11.4" width="20.8" height="2.6" rx="1.3" className="snowman-hat" />
              <g className="snowman-eyes" fill="#2b3040"><circle cx="18.9" cy="18" r="1.15" /><circle cx="25.3" cy="18" r="1.15" /></g>
              <path d="m22.4 19.6 7.2 1.5-7 1.5z" fill="#f58a3c" />
              <circle cx="23.6" cy="35" r="1.1" fill="#2b3040" /><circle cx="23.6" cy="40.6" r="1.1" fill="#2b3040" />
              <path d="m31.5 28.5 8-6.5m-2.7 2.2 3.5 1.2" className="snowman-stick snowman-arm" />
            </g>
          </svg>
        </button>
      )}
      <canvas ref={canvas} aria-hidden="true" className="snow-canvas" style={{ height: SKY + FRONT, top: -SKY - 1 }} />
    </>
  );
}
