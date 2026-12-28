import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { MessageKey } from '@shared/i18n';
import { DEMO_SESSION_ID, demoFor } from '../demo/group-demo';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { useTourStore, type TourStep } from '../store/useTourStore';
import { MemberAvatar } from './MemberAvatar';

interface StepView {
  title: MessageKey;
  body: MessageKey;
  /** What stays bright; everything else is dimmed. Without it nothing is dimmed and the app stays usable. */
  spot?: string;
  /** The part of the page that still takes clicks while the rest is covered */
  hit?: string;
  /** What the card sits by, and on which side */
  by?: string;
  side: 'below' | 'right' | 'above' | 'center';
}

const COMPOSER = '[data-tour="composer"]';
const STEPS: Record<TourStep, StepView> = {
  switch: { title: 'tour.switch.title', body: 'tour.switch.body', spot: '[data-tour="mode-switch"]', hit: '[data-tour="mode-switch"]', by: '[data-tour="mode-switch"]', side: 'below' },
  menu: { title: 'tour.menu.title', body: 'tour.menu.body', spot: '[data-tour="mode-group"]', hit: '[data-tour="mode-group"]', by: '[data-tour="mode-group"]', side: 'right' },
  home: { title: 'tour.home.title', body: 'tour.home.body', spot: '[data-tour="home-composer"]', by: '[data-tour="home-composer"]', side: 'below' },
  send: { title: 'tour.send.title', body: 'tour.send.body', spot: COMPOSER, hit: '[data-tour="send"]', by: COMPOSER, side: 'above' },
  watch: { title: 'tour.watch.title', body: 'tour.watch.body', by: COMPOSER, side: 'above' },
  mention: { title: 'tour.mention.title', body: 'tour.mention.body', by: COMPOSER, side: 'above' },
  reply: { title: 'tour.reply.title', body: 'tour.reply.body', by: COMPOSER, side: 'above' },
  done: { title: 'tour.done.title', body: 'tour.done.body', side: 'center' },
};
/** The dots under a card: steps that belong together share one */
const STAGES: TourStep[][] = [['switch', 'menu'], ['home'], ['send', 'watch'], ['mention', 'reply'], ['done']];
const CARD_WIDTH = 312;
const GAP = 14;

interface Box { left: number; top: number; right: number; bottom: number }

const boxOf = (selector: string | undefined): Box | null => {
  const rect = selector ? document.querySelector(selector)?.getBoundingClientRect() : undefined;
  return rect && rect.width ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null;
};

/** Follows elements that move, appear and go (menus, page changes, a growing composer) */
function useBoxes(selectors: Array<string | undefined>): Array<Box | null> {
  const [boxes, setBoxes] = useState<Array<Box | null>>([]);
  const key = selectors.join('|');
  useLayoutEffect(() => {
    let frame = 0;
    let last = '';
    const read = () => {
      const next = key.split('|').map(selector => boxOf(selector || undefined));
      const print = JSON.stringify(next);
      if (print !== last) {
        last = print;
        setBoxes(next);
      }
      frame = requestAnimationFrame(read);
    };
    read();
    return () => cancelAnimationFrame(frame);
  }, [key]);
  return boxes;
}

/** Everything but a rounded hole. clip-path also decides what the covering layer catches, so clicks go through the hole. */
function around(box: Box | null, pad: number, radius: number): string | undefined {
  if (!box) return undefined;
  const [l, t, r, b] = [box.left - pad, box.top - pad, box.right + pad, box.bottom + pad].map(Math.round);
  const c = Math.min(radius, (r - l) / 2, (b - t) / 2);
  return `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z M${l + c} ${t}H${r - c}A${c} ${c} 0 0 1 ${r} ${t + c}V${b - c}A${c} ${c} 0 0 1 ${r - c} ${b}H${l + c}A${c} ${c} 0 0 1 ${l} ${b - c}V${t + c}A${c} ${c} 0 0 1 ${l + c} ${t}Z")`;
}

function placeCard(box: Box | null, side: StepView['side']): React.CSSProperties {
  const clampLeft = (left: number) => Math.max(12, Math.min(left, window.innerWidth - CARD_WIDTH - 12));
  if (!box || side === 'center') return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  if (side === 'right') return { left: clampLeft(box.right + GAP), top: Math.max(12, box.top - 8) };
  if (side === 'above') return { left: clampLeft(box.right - CARD_WIDTH), bottom: window.innerHeight - box.top + GAP };
  const wide = box.right - box.left > CARD_WIDTH;
  return { left: clampLeft(wide ? (box.left + box.right - CARD_WIDTH) / 2 : box.left), top: box.bottom + GAP };
}

export const GroupTour: React.FC = () => {
  const step = useTourStore(state => state.step);
  return step ? <Tour step={step} /> : null;
};

const Tour: React.FC<{ step: TourStep }> = ({ step }) => {
  const t = useT();
  const { go, fill, end } = useTourStore();
  const mode = useParliamentStore(state => state.mode);
  const demo = useParliamentStore(state => state.sessions.find(session => session.id === DEMO_SESSION_ID));
  const inDemo = useParliamentStore(state => state.activeView === 'session' && state.activeSessionId === DEMO_SESSION_ID);
  const { openDemo, closeDemo, openHome } = useParliamentStore.getState();
  const view = STEPS[step];
  const [spot, hit, by, groupItem] = useBoxes([view.spot, view.hit, view.by, STEPS.menu.spot]);
  const card = useRef<HTMLDivElement>(null);

  // ---------- Moving on, as the user does things ----------
  const finding = step === 'switch' || step === 'menu';
  useEffect(() => {
    if (!finding) return;
    if (mode === 'group') go('home');
    else if (step === 'switch' && groupItem) go('menu');
    else if (step === 'menu' && !groupItem) go('switch');
  }, [finding, step, mode, groupItem, go]);

  const said = demo?.messages.filter(message => message.senderType === 'user').length ?? 0;
  const talking = demo?.phase !== 'idle';
  useEffect(() => {
    if (step === 'send' && said >= 1) go('watch');
    else if (step === 'mention' && said >= 2) go('reply');
    if ((step !== 'watch' && step !== 'reply') || talking) return;
    // A moment to read the last message before the next thing asks for attention
    const timer = setTimeout(() => go(step === 'watch' ? 'mention' : 'done'), step === 'watch' ? 1_200 : 3_200);
    return () => clearTimeout(timer);
  }, [step, said, talking, go]);

  // Leaving the practice group, or going back to the councils, ends the tour
  const practising = !finding && step !== 'home';
  useEffect(() => {
    if ((practising && !inDemo) || (step === 'home' && mode !== 'group')) end();
  }, [practising, inDemo, step, mode, end]);

  useEffect(() => {
    if (step === 'send') fill(demoFor(DEMO_SESSION_ID)?.opening ?? '');
  }, [step, fill]);

  // The keyboard reaches what the step is about: the button to press, or the card's own
  const ready = Boolean(view.hit ? hit : true);
  useEffect(() => {
    if (!ready || (!view.hit && !view.spot && step !== 'done')) return;
    let frame = 0;
    let tries = 60;
    const focus = () => {
      const target = view.hit ? document.querySelector<HTMLElement>(view.hit) : card.current?.querySelector<HTMLElement>('[data-tour-action]');
      target?.focus({ preventScroll: true });
      // Send stays disabled until the message has been filled in
      if (document.activeElement !== target && tries-- > 0) frame = requestAnimationFrame(focus);
    };
    focus();
    return () => cancelAnimationFrame(frame);
  }, [step, ready, view.hit, view.spot]);

  const covering = Boolean(view.spot) || step === 'done';
  useEffect(() => {
    if (!covering) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) end();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [covering, end]);

  // What a step points at can be a frame late (a page change): no card in a corner meanwhile
  if (view.by && !by) return covering ? <div className="fixed inset-0 z-[70]" /> : null;

  const createOwn = () => {
    end();
    closeDemo();
    openHome();
  };
  const stage = STAGES.findIndex(steps => steps.includes(step));
  const [before, after] = t(view.title).split('GroupChats');

  return (
    <>
      {covering && (
        <>
          <div aria-hidden="true" className="anim-fade-in pointer-events-none fixed inset-0 z-[70] bg-zinc-950/45 dark:bg-black/60"
            style={{ clipPath: around(spot, step === 'switch' ? 3 : 4, step === 'menu' ? 14 : step === 'switch' ? 11 : 20) }} />
          <div aria-hidden="true" className="fixed inset-0 z-[70]" style={{ clipPath: around(hit, 2, 10) }} />
          {spot && (
            <div aria-hidden="true" className="tour-ring pointer-events-none fixed z-[71]" style={{
              left: spot.left - 4, top: spot.top - 4, width: spot.right - spot.left + 8, height: spot.bottom - spot.top + 8,
              borderRadius: step === 'menu' ? 14 : step === 'switch' ? 11 : 20,
            }} />
          )}
        </>
      )}
      <div ref={card} key={step} role="dialog" aria-label={t(view.title)} aria-describedby="tour-body"
        className={`fixed z-[72] ${step === 'done' ? 'w-[400px]' : ''}`} style={{ ...placeCard(by, view.side), ...(step === 'done' ? {} : { width: CARD_WIDTH }) }}>
        <div className="app-no-drag anim-pop-in surface-float rounded-2xl p-4">
          {step === 'done' && demo && (
            <div className="mb-3 flex justify-center -space-x-2 pt-1">
              {demo.members.slice(0, 4).map(member => <MemberAvatar key={member.id} avatar={member.avatar} harnessId={member.harnessId} size="lg" className="ring-2 ring-white" />)}
            </div>
          )}
          <div className={`flex items-start gap-2 ${step === 'done' ? 'justify-center text-center' : ''}`}>
            <h2 className={`flex-1 font-semibold tracking-[-0.01em] text-zinc-950 ${step === 'done' ? 'text-[16px]' : 'text-[13.5px]'}`}>
              {after === undefined ? t(view.title) : <>{before}<span className="brand-wordmark font-normal">GroupChats</span>{after}</>}
            </h2>
          </div>
          <p id="tour-body" aria-live="polite" className={`mt-1.5 text-[12.5px] leading-relaxed text-zinc-600 ${step === 'done' ? 'text-center' : ''}`}>{t(view.body)}</p>
          {step === 'done' ? (
            <div className="mt-4 flex justify-center gap-2">
              <button type="button" onClick={end} className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer">{t('tour.done.stay')}</button>
              <button type="button" data-tour-action onClick={createOwn}
                className="btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer">
                {t('tour.done.create')}<ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="mt-3 flex min-h-7 items-center gap-2">
              <span className="flex items-center gap-1" aria-hidden="true">
                {STAGES.map((steps, index) => (
                  <span key={steps[0]} className={`h-1.5 rounded-full transition-all duration-200 ${index === stage ? 'w-4 bg-zinc-900' : 'w-1.5 bg-zinc-300'}`} />
                ))}
              </span>
              <button type="button" onClick={end}
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer">
                <X className="h-3 w-3" />{t('tour.skip')}
              </button>
              {step === 'home' && (
                <button type="button" data-tour-action onClick={() => { openDemo(); go('send'); }}
                  className="btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer">
                  {t('tour.home.action')}<ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              {step === 'mention' && (
                <button type="button" onClick={() => fill(demoFor(DEMO_SESSION_ID)?.question ?? '')}
                  className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer">{t('tour.mention.action')}</button>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
