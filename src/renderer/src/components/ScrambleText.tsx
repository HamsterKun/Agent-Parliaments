import { useEffect, useState } from 'react';

// Wide (CJK) positions take full-width symbols, so the line keeps its width while it decodes
const NARROW = '<>/\\[]{}=+*#$%&_01';
const WIDE = '＜＞／＼［］｛｝＝＋＊＃＄％＆＿０１';
const GLYPH_MS = 55;

interface Glyph {
  char: string;
  settled: boolean;
}

function isWide(char: string): boolean {
  return /[⺀-鿿가-힯豈-﫿＀-￯]/.test(char);
}

/**
 * Text that "decodes" into place: each character cycles through symbols and settles left to right.
 * Screen readers get the final text; reduced motion shows it at once.
 */
export function ScrambleText({ text, duration = 720 }: { text: string; duration?: number }) {
  const settledAll = (): Glyph[] => [...text].map(char => ({ char, settled: true }));
  const [glyphs, setGlyphs] = useState<Glyph[]>(settledAll);

  useEffect(() => {
    const chars = [...text];
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setGlyphs(settledAll());
      return;
    }
    const start = performance.now();
    let bucket = -1;
    let frame = 0;
    const tick = (now: number) => {
      const progress = (now - start) / duration;
      const step = Math.floor((now - start) / GLYPH_MS);
      if (step !== bucket || progress >= 1) {
        bucket = step;
        setGlyphs(chars.map((char, index) => {
          // Characters settle one after another over the last 80% of the run
          const settlesAt = 0.2 + (index / Math.max(1, chars.length - 1)) * 0.8;
          if (progress >= settlesAt || /\s/.test(char)) return { char, settled: true };
          const pool = isWide(char) ? WIDE : NARROW;
          return { char: pool[Math.floor(Math.random() * pool.length)], settled: false };
        }));
      }
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // settledAll only depends on text
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, duration]);

  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {glyphs.map((glyph, index) => (
          <span key={index} className={glyph.settled ? undefined : 'scramble-glyph'}>{glyph.char}</span>
        ))}
      </span>
    </>
  );
}
