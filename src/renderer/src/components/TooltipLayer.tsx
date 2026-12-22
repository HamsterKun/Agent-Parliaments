import { useEffect, useRef } from 'react';
import { placeTip, tipAnchor } from '../tooltip';

const DELAY = 450;
/** Moving from one hint straight to the next does not wait again */
const WARM_DELAY = 60;
const WARM_FOR = 400;
/** Holds the title while the pointer is on the element, so the system does not draw its own tooltip */
const HELD = 'data-tip';

/**
 * Draws every `title` in the app in the app's own style, in place of the system tooltip. Components keep writing plain
 * `title`: it stays the accessible name or description, and is only taken off an element while the pointer is on it.
 */
export function TooltipLayer() {
  const tip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bubble = tip.current!;
    let held: Element | undefined;
    let shownFor: Element | undefined;
    let pointer = { x: 0, y: 0 };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watch: ReturnType<typeof setInterval> | undefined;
    let hiddenAt = -Infinity;

    const hide = () => {
      clearTimeout(timer);
      clearInterval(watch);
      if (!bubble.matches(':popover-open')) return;
      bubble.hidePopover();
      hiddenAt = performance.now();
    };

    const show = (element: Element, text: string, at?: { x: number; y: number }) => {
      // An open menu's button needs no hint over the menu
      if (!element.isConnected || !text.trim() || element.getAttribute('aria-expanded') === 'true') return;
      bubble.textContent = text;
      shownFor = element;
      // The top layer: above dialogs too
      if (!bubble.matches(':popover-open')) bubble.showPopover();
      // Measured from the corner: near the right edge its old position would squeeze it
      bubble.style.left = bubble.style.top = '0px';
      const { left, top } = placeTip(tipAnchor(element.getBoundingClientRect(), at),
        { width: bubble.offsetWidth, height: bubble.offsetHeight }, { width: window.innerWidth, height: window.innerHeight },
        element.getAttribute('data-tip-side') === 'top' ? 'top' : 'bottom');
      bubble.style.left = `${left}px`;
      bubble.style.top = `${top}px`;
      clearInterval(watch);
      watch = setInterval(() => { if (!element.isConnected) hide(); }, 200);
    };

    // React writes `title` again when its text changes under the pointer
    const rewritten = new MutationObserver(() => {
      const title = held?.getAttribute('title');
      if (!held || title === null || title === undefined) return;
      held.setAttribute(HELD, title);
      held.removeAttribute('title');
      if (bubble.matches(':popover-open')) show(held, title, pointer);
    });

    const release = () => {
      hide();
      rewritten.disconnect();
      if (held && !held.hasAttribute('title')) held.setAttribute('title', held.getAttribute(HELD) ?? '');
      held?.removeAttribute(HELD);
      held = undefined;
    };

    const over = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      pointer = { x: event.clientX, y: event.clientY };
      const element = (event.target as Element | null)?.closest?.(`[title], [${HELD}]`) ?? undefined;
      if (element === held) return;
      release();
      if (!element) return;
      held = element;
      element.setAttribute(HELD, element.getAttribute('title') ?? '');
      element.removeAttribute('title');
      rewritten.observe(element, { attributes: true, attributeFilter: ['title'] });
      timer = setTimeout(() => show(element, element.getAttribute(HELD) ?? '', pointer),
        performance.now() - hiddenAt < WARM_FOR ? WARM_DELAY : DELAY);
    };
    const move = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; };
    const out = (event: PointerEvent) => { if (!event.relatedTarget) release(); };
    const focus = (event: FocusEvent) => {
      const element = event.target as Element;
      if (held || !element.matches?.('[title]:focus-visible')) return;
      clearTimeout(timer);
      timer = setTimeout(() => show(element, element.getAttribute('title') ?? ''), DELAY);
    };

    const options = { capture: true, passive: true };
    // Only a scroll that moves the element: the chat scrolls by itself all the time while a reply streams in
    const scrolled = (event: Event) => { if (shownFor && (event.target as Node).contains(shownFor)) hide(); };
    const hiders = ['pointerdown', 'keydown', 'focusout'] as const;
    document.addEventListener('pointerover', over, options);
    document.addEventListener('pointermove', move, options);
    document.addEventListener('pointerout', out, options);
    document.addEventListener('focusin', focus, options);
    document.addEventListener('scroll', scrolled, options);
    for (const name of hiders) document.addEventListener(name, hide, options);
    window.addEventListener('blur', release);
    return () => {
      release();
      document.removeEventListener('pointerover', over, options);
      document.removeEventListener('pointermove', move, options);
      document.removeEventListener('pointerout', out, options);
      document.removeEventListener('focusin', focus, options);
      document.removeEventListener('scroll', scrolled, options);
      for (const name of hiders) document.removeEventListener(name, hide, options);
      window.removeEventListener('blur', release);
    };
  }, []);

  return <div ref={tip} popover="manual" aria-hidden="true" className="app-tooltip surface-float" />;
}
