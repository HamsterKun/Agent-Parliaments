import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodeXml, MessagesSquare, RefreshCw, SquarePen, Trash2, UsersRound, Workflow } from 'lucide-react';
import type { ParliamentSession } from '@shared/types';
import { cachedPreview } from '@shared/timeline';
import { modeOf, useParliamentStore, useT } from '../store/useParliamentStore';
import { AVAILABILITY_DOT, PHASE_VISUAL, phaseVisual } from '../theme';
import { HarnessLogo } from './HarnessLogo';
import { WorkflowConfirmDialog } from './workflow/WorkflowConfirmDialog';

const VISIBLE_ENGINES = 4;
const DRAG_THRESHOLD = 4;
/** Velocity older than this at release (the pointer stopped before letting go) no longer counts */
const FLICK_WINDOW_MS = 100;
/** Friction time constant of the free glide: velocity decays as e^(-t/τ), so travel ≈ v₀·τ */
const GLIDE_TAU_MS = 325;
/** Glide stops once it slows below this speed (px/ms) */
const GLIDE_MIN_SPEED = 0.02;
/** Accumulated wheel delta that counts as one notch (a mouse notch is ~100) */
const WHEEL_NOTCH = 40;
/** Duration of the eased one-slot step a wheel notch triggers */
const WHEEL_STEP_MS = 220;

interface EngineDrag {
  pointerId: number;
  startX: number;
  startScroll: number;
  lastX: number;
  lastTime: number;
  velocity: number;
}

/** The line under a group's name: the last thing anyone said in it */
function lastWords(session: ParliamentSession): string {
  for (let index = session.messages.length - 1; index >= 0; index--) {
    const message = session.messages[index];
    if (message.streaming || message.senderType === 'system') continue;
    const preview = cachedPreview(message);
    if (preview) return message.senderType === 'user' ? preview : `${message.senderName}: ${preview}`;
  }
  return '';
}

export const Sidebar: React.FC = () => {
  const {
    mode,
    harnesses,
    harnessesLoading,
    sessions: allSessions,
    activeSessionId,
    activeView,
    selectSession,
    openHome,
    openWorkflowEditor,
    deleteSession,
    refreshHarnesses,
    setHarnessDrawerOpen,
  } = useParliamentStore();
  const t = useT();
  const group = mode === 'group';
  const sessions = allSessions.filter((session) => modeOf(session) === mode);

  const readyCount = harnesses.filter((h) => h.availability === 'ready').length;
  const isHome = activeView === 'home';
  const engineStrip = useRef<HTMLDivElement>(null);
  const engineDrag = useRef<EngineDrag | null>(null);
  const engineAnimation = useRef(0);
  const movedEngineStrip = useRef(false);
  const wheelTarget = useRef<number | null>(null);
  const wheelCarry = useRef(0);
  const canScrollEngines = harnesses.length > VISIBLE_ENGINES;
  // Deleting a chamber is irreversible (transcript, votes, deliverable), so it always asks first
  const [pendingDelete, setPendingDelete] = useState<ParliamentSession | null>(null);
  const cancelDelete = useCallback(() => setPendingDelete(null), []);

  useEffect(() => () => cancelAnimationFrame(engineAnimation.current), []);

  const startEngineDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    movedEngineStrip.current = false;
    const strip = engineStrip.current;
    if (event.pointerType !== 'mouse' || !canScrollEngines || !strip || strip.scrollWidth <= strip.clientWidth) return;
    cancelAnimationFrame(engineAnimation.current);
    wheelTarget.current = null;
    engineDrag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: strip.scrollLeft,
      lastX: event.clientX,
      lastTime: event.timeStamp,
      velocity: 0,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveEngineDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = engineDrag.current;
    const strip = engineStrip.current;
    if (!drag || drag.pointerId !== event.pointerId || !strip) return;
    const elapsed = Math.max(1, event.timeStamp - drag.lastTime);
    const weight = 1 - Math.exp(-elapsed / 24);
    const sample = (drag.lastX - event.clientX) / elapsed;
    drag.velocity += (sample - drag.velocity) * weight;
    drag.lastX = event.clientX;
    drag.lastTime = event.timeStamp;

    const offset = event.clientX - drag.startX;
    if (!movedEngineStrip.current && Math.abs(offset) < DRAG_THRESHOLD) return;
    movedEngineStrip.current = true;
    strip.scrollLeft = drag.startScroll - offset;
  };

  const finishEngineDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = engineDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    engineDrag.current = null;
    const strip = engineStrip.current;
    if (!strip || !movedEngineStrip.current || event.type !== 'pointerup') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // Free inertial glide, no snapping: keep the release velocity and let friction bring it to rest.
    const freshness = Math.max(0, 1 - (event.timeStamp - drag.lastTime) / FLICK_WINDOW_MS);
    let velocity = drag.velocity * freshness;
    if (Math.abs(velocity) < GLIDE_MIN_SPEED) return;
    let position = strip.scrollLeft;
    let last = performance.now();
    const glide = (now: number) => {
      const dt = Math.min(32, now - last);
      last = now;
      const maxScroll = strip.scrollWidth - strip.clientWidth;
      position = Math.max(0, Math.min(maxScroll, position + velocity * dt));
      strip.scrollLeft = position;
      velocity *= Math.exp(-dt / GLIDE_TAU_MS);
      const atEdge = position <= 0 || position >= maxScroll;
      if (!atEdge && Math.abs(velocity) >= GLIDE_MIN_SPEED) {
        engineAnimation.current = requestAnimationFrame(glide);
      }
    };
    engineAnimation.current = requestAnimationFrame(glide);
  };

  const glideEnginesTo = (strip: HTMLDivElement, target: number) => {
    cancelAnimationFrame(engineAnimation.current);
    const start = strip.scrollLeft;
    const distance = target - start;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(distance) < 1) {
      strip.scrollLeft = target;
      wheelTarget.current = null;
      return;
    }
    const began = performance.now();
    const step = (now: number) => {
      const progress = Math.min(Math.max(0, now - began) / WHEEL_STEP_MS, 1);
      strip.scrollLeft = start + distance * (1 - (1 - progress) ** 3);
      if (progress < 1) engineAnimation.current = requestAnimationFrame(step);
      else wheelTarget.current = null;
    };
    engineAnimation.current = requestAnimationFrame(step);
  };

  // Wheel moves one engine slot per notch. Small trackpad deltas accumulate until they add up to a notch.
  const wheelEngines = (event: React.WheelEvent<HTMLButtonElement>) => {
    const strip = engineStrip.current;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!canScrollEngines || !strip || !delta || engineDrag.current) return;
    if (Math.sign(delta) !== Math.sign(wheelCarry.current)) wheelCarry.current = 0;
    wheelCarry.current += delta;
    if (Math.abs(wheelCarry.current) < WHEEL_NOTCH) return;
    const direction = Math.sign(wheelCarry.current);
    wheelCarry.current = 0;

    const slot = strip.clientWidth / VISIBLE_ENGINES;
    if (!slot) return;
    // Step from where an in-flight step is heading, so quick notches chain instead of getting lost
    const from = (wheelTarget.current ?? strip.scrollLeft) / slot;
    const index = direction > 0 ? Math.floor(from + 0.01) + 1 : Math.ceil(from - 0.01) - 1;
    const target = Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, index * slot));
    wheelTarget.current = target;
    glideEnginesTo(strip, target);
  };

  const renderSessionItem = (session: ParliamentSession) => {
    const active = activeView === 'session' && session.id === activeSessionId;
    const phase = phaseVisual(session);
    return (
      <div
        key={session.id}
        onClick={() => void selectSession(session.id)}
        className={`group relative rounded-xl px-3 py-2 cursor-pointer transition-all duration-150 ${
          active
            ? 'nav-item-active font-medium'
            : 'text-zinc-900 hover:bg-black/[0.035] hover:text-zinc-950'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${phase.dot}`} />
            {group ? (
              <span role="img" aria-label={t('sidebar.kind.group')} className="shrink-0 text-emerald-600">
                <UsersRound className="w-3.5 h-3.5" />
              </span>
            ) : session.kind === 'code' ? (
              <span role="img" aria-label={t('sidebar.kind.code')} title={t('sidebar.kind.code')} className="shrink-0 text-violet-600">
                <CodeXml className="w-3.5 h-3.5" />
              </span>
            ) : (
              <span role="img" aria-label={t('sidebar.kind.discussion')} title={t('sidebar.kind.discussion')} className="shrink-0 text-zinc-500">
                <MessagesSquare className="w-3.5 h-3.5" />
              </span>
            )}
            <span className={`text-[13px] truncate tracking-[-0.01em] ${active ? 'text-zinc-950' : ''}`}>
              {session.title}
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPendingDelete(session);
            }}
            title={t(group ? 'sidebar.group.delete' : 'sidebar.deleteSession')}
            aria-label={t(group ? 'sidebar.group.deleteNamed' : 'sidebar.deleteSessionNamed', { title: session.title })}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 -mr-0.5 rounded-md hover:bg-rose-100/80 text-zinc-400 hover:text-rose-600 transition-all cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-1 pl-3.5 flex items-center justify-between gap-2 text-[11px] font-normal text-zinc-600">
          <span className="truncate max-w-[120px]">
            {group ? lastWords(session) || t('sidebar.group.awaiting') : session.topic ? session.topic : t('sidebar.awaitingTopic')}
          </span>
          <span className="shrink-0 text-[10.5px] tabular-nums text-zinc-500">
            {t(group ? 'sidebar.group.membersAndPhase' : 'sidebar.seatsAndPhase', { count: session.members.length, phase: phase.label })}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-60 shrink-0 bg-[var(--bg-chrome)] flex flex-col h-full select-none px-3 pt-2 pb-3">
      {/* Airy, Borderless "New Chamber" Nav Item (mirrors Codex Desktop's "New chat") */}
      <button
        type="button"
        onClick={openHome}
        className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-all duration-150 cursor-pointer ${
          isHome
            ? 'nav-item-active'
            : 'text-zinc-950 hover:bg-black/[0.045]'
        }`}
      >
        <SquarePen className="w-4 h-4 text-zinc-900" />
        <span>{t(group ? 'sidebar.group.new' : 'sidebar.newSession')}</span>
      </button>
      {!group && <button
        type="button"
        onClick={() => openWorkflowEditor()}
        aria-current={activeView === 'workflow-editor' ? 'page' : undefined}
        className={`mt-1 w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium cursor-pointer transition-all duration-150 ${
          activeView === 'workflow-editor'
            ? 'nav-item-active'
            : 'text-zinc-950 hover:bg-black/[0.045]'
        }`}
      >
        <Workflow className="w-4 h-4 text-zinc-900" />
        <span>{t('sidebar.workflowEditor')}</span>
      </button>}

      {/* Sessions */}
      <div className="flex-1 overflow-y-auto pt-5 space-y-1">
        <div className="px-3 pb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-500">
          <span>{t(group ? 'sidebar.group.recent' : 'sidebar.recent')}</span>
          <span className="kbd-meta text-[10.5px] text-zinc-500">{sessions.length}</span>
        </div>

        {sessions.length === 0 ? (
          <div className="px-3 py-3 text-xs text-zinc-500 leading-relaxed">
            {t(group ? 'sidebar.group.empty' : 'sidebar.empty')}
          </div>
        ) : (
          <div className="space-y-1">{sessions.map(renderSessionItem)}</div>
        )}
      </div>

      {/* Bottom Compact Local Engines Strip */}
      <div className="pt-3 mt-2 border-t border-zinc-950/[0.06]">
        <div className="flex items-center justify-between px-1.5 mb-2">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-950 transition-colors cursor-pointer"
          >
            <span>{t('sidebar.localEngines')}</span>
            <span className="kbd-meta text-[10.5px] text-zinc-400">
              {harnesses.length === 0 ? '…' : `${readyCount}/${harnessesLoading ? '…' : harnesses.length}`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void refreshHarnesses()}
            disabled={harnessesLoading}
            title={t('sidebar.refreshEngines')}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-800 hover:bg-black/[0.045] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${harnessesLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <button
          type="button"
          aria-label={t('sidebar.viewEngines')}
          onClick={(event) => {
            if (event.detail === 0 || !movedEngineStrip.current) setHarnessDrawerOpen(true);
          }}
          onPointerDown={startEngineDrag}
          onPointerMove={moveEngineDrag}
          onPointerUp={finishEngineDrag}
          onLostPointerCapture={finishEngineDrag}
          onWheel={wheelEngines}
          className={`relative w-full px-2 py-1.5 rounded-xl surface-card hover:shadow-[0_0_0_1px_rgba(15,23,42,0.1),0_3px_10px_-4px_rgba(15,23,42,0.1)] transition-shadow overflow-hidden ${canScrollEngines ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
        >
          <div ref={engineStrip} className="flex overflow-hidden py-1">
            {harnesses.length === 0 &&
              Array.from({ length: VISIBLE_ENGINES }, (_, index) => (
                <div key={index} className="flex basis-1/4 shrink-0 items-center justify-center" aria-hidden="true">
                  <span className="skeleton block w-8 h-8 rounded-[10px]" />
                </div>
              ))}
            {harnesses.map((h) => (
              <div
                key={h.id}
                title={`${h.name}: ${
                  h.availability === 'ready'
                    ? h.id === 'custom-api'
                      ? t('sidebar.customApiReady')
                      : t('sidebar.modelsReady', { count: h.models.length })
                    : t(`availability.${h.availability}` as const)
                }`}
                className="flex min-w-0 basis-1/4 shrink-0 items-center justify-center"
              >
                <div className="relative flex">
                  <HarnessLogo
                    harnessId={h.id}
                    size="md"
                    className={h.availability === 'ready' ? '' : 'opacity-45 grayscale'}
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${AVAILABILITY_DOT[h.availability]}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </button>
      </div>

      {pendingDelete && (
        <WorkflowConfirmDialog
          dialog={{
            title: t('sidebar.deleteConfirmTitle', { title: pendingDelete.title }),
            description: `${
              PHASE_VISUAL[pendingDelete.phase].active
                ? t(group ? 'sidebar.group.deleteActiveWarning' : 'sidebar.deleteActiveWarning') : ''
            }${t(group ? 'sidebar.group.deleteConfirmBody' : 'sidebar.deleteConfirmBody')}`,
            confirmLabel: t(group ? 'sidebar.group.delete' : 'sidebar.deleteSession'),
            destructive: true,
            onConfirm: () => {
              const sessionId = pendingDelete.id;
              setPendingDelete(null);
              void deleteSession(sessionId);
            },
          }}
          onCancel={cancelDelete}
        />
      )}
    </aside>
  );
};
