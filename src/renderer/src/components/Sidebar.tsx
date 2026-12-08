import React, { useEffect, useRef } from 'react';
import { RefreshCw, SquarePen, Trash2 } from 'lucide-react';
import type { ParliamentSession } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';
import { AVAILABILITY_DOT, PHASE_VISUAL } from '../theme';
import { HarnessLogo } from './HarnessLogo';

const VISIBLE_ENGINES = 4;
const DRAG_THRESHOLD = 4;
const FLICK_WINDOW_MS = 100;
const MOMENTUM_MS = 120;

interface EngineDrag {
  pointerId: number;
  startX: number;
  startScroll: number;
  lastX: number;
  lastTime: number;
  velocity: number;
}

export const Sidebar: React.FC = () => {
  const {
    harnesses,
    harnessesLoading,
    sessions,
    activeSessionId,
    selectSession,
    openHome,
    deleteSession,
    refreshHarnesses,
    setHarnessDrawerOpen,
  } = useParliamentStore();

  const readyCount = harnesses.filter((h) => h.availability === 'ready').length;
  const isHome = activeSessionId === null;
  const engineStrip = useRef<HTMLDivElement>(null);
  const engineDrag = useRef<EngineDrag | null>(null);
  const engineAnimation = useRef(0);
  const movedEngineStrip = useRef(false);
  const canScrollEngines = harnesses.length > VISIBLE_ENGINES;

  useEffect(() => () => cancelAnimationFrame(engineAnimation.current), []);

  const startEngineDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    movedEngineStrip.current = false;
    const strip = engineStrip.current;
    if (event.pointerType !== 'mouse' || !canScrollEngines || !strip || strip.scrollWidth <= strip.clientWidth) return;
    cancelAnimationFrame(engineAnimation.current);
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
    if (!strip) return;
    const slot = strip.clientWidth / VISIBLE_ENGINES;
    if (!slot) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const freshness = Math.max(0, 1 - (event.timeStamp - drag.lastTime) / FLICK_WINDOW_MS);
    const shouldGlide = movedEngineStrip.current && !reducedMotion && event.type === 'pointerup';
    const momentum = shouldGlide ? drag.velocity * MOMENTUM_MS * freshness : 0;
    const glide = Math.max(-2 * slot, Math.min(2 * slot, momentum));
    const start = strip.scrollLeft;
    const snapped = Math.round((start + glide) / slot) * slot;
    const target = Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, snapped));
    const distance = target - start;
    if (reducedMotion || Math.abs(distance) < 1) {
      strip.scrollLeft = target;
      return;
    }

    const duration = Math.max(160, Math.min(380, Math.abs(distance) * 3));
    const began = performance.now();
    const glideToTarget = (now: number) => {
      const progress = Math.min(Math.max(0, now - began) / duration, 1);
      strip.scrollLeft = start + distance * (1 - (1 - progress) ** 3);
      if (progress < 1) engineAnimation.current = requestAnimationFrame(glideToTarget);
    };
    engineAnimation.current = requestAnimationFrame(glideToTarget);
  };

  const navigateEngines = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const strip = engineStrip.current;
    if (!canScrollEngines || !strip || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    cancelAnimationFrame(engineAnimation.current);
    const slot = strip.clientWidth / VISIBLE_ENGINES;
    const step = event.key === 'ArrowRight' ? 1 : -1;
    strip.scrollLeft = (Math.round(strip.scrollLeft / slot) + step) * slot;
  };

  const renderSessionItem = (session: ParliamentSession) => {
    const active = session.id === activeSessionId;
    const phase = PHASE_VISUAL[session.phase];
    return (
      <div
        key={session.id}
        onClick={() => void selectSession(session.id)}
        className={`group relative rounded-xl px-3 py-2 cursor-pointer transition-all ${
          active
            ? 'bg-black/[0.06] text-zinc-950 font-medium'
            : 'text-zinc-600 hover:bg-black/[0.035] hover:text-zinc-900'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${phase.dot}`} />
            <span className="text-[13px] truncate">{session.title}</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void deleteSession(session.id);
            }}
            title="删除讨论组"
            className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-rose-100/80 text-zinc-400 hover:text-rose-600 transition-all cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-0.5 pl-3.5 flex items-center justify-between text-[11px] font-normal text-zinc-400">
          <span className="truncate max-w-[125px]">
            {session.topic ? session.topic : '等待下发议题'}
          </span>
          <span className="shrink-0 text-[10.5px] text-zinc-400">
            {session.members.length}席 · {phase.label}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-60 shrink-0 bg-[#F4F5F7] flex flex-col h-full select-none px-3 pt-2 pb-3">
      {/* Airy, Borderless "New Chamber" Nav Item (mirrors Codex Desktop's 新聊天) */}
      <button
        type="button"
        onClick={openHome}
        className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
          isHome
            ? 'bg-black/[0.06] text-zinc-950'
            : 'text-zinc-700 hover:bg-black/[0.04] hover:text-zinc-950'
        }`}
      >
        <SquarePen className="w-4 h-4 text-zinc-500" />
        <span>新建讨论组</span>
      </button>

      {/* Sessions */}
      <div className="flex-1 overflow-y-auto pt-5 space-y-1">
        <div className="px-3 pb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-400">
          <span>最近讨论组</span>
          <span className="font-mono text-[10.5px]">{sessions.length}</span>
        </div>

        {sessions.length === 0 ? (
          <div className="px-3 py-3 text-xs text-zinc-400 leading-relaxed">
            暂无历史讨论组
          </div>
        ) : (
          <div className="space-y-0.5">{sessions.map(renderSessionItem)}</div>
        )}
      </div>

      {/* Bottom Compact Local Engines Strip */}
      <div className="pt-3 mt-2 border-t border-zinc-200/80">
        <div className="flex items-center justify-between px-1.5 mb-2">
          <button
            type="button"
            onClick={() => setHarnessDrawerOpen(true)}
            className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
          >
            本地引擎 · {readyCount}/{harnesses.length}
          </button>
          <button
            type="button"
            onClick={() => void refreshHarnesses()}
            disabled={harnessesLoading}
            title="刷新本机 Harness 与模型清单"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-800 hover:bg-black/[0.05] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${harnessesLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <button
          type="button"
          aria-label="查看本地引擎状态"
          onClick={(event) => {
            if (event.detail === 0 || !movedEngineStrip.current) setHarnessDrawerOpen(true);
          }}
          onPointerDown={startEngineDrag}
          onPointerMove={moveEngineDrag}
          onPointerUp={finishEngineDrag}
          onLostPointerCapture={finishEngineDrag}
          onKeyDown={navigateEngines}
          className={`w-full px-2.5 py-2 rounded-xl bg-white/80 hover:bg-white border border-zinc-200/70 transition-colors ${canScrollEngines ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
        >
          <div ref={engineStrip} className="flex overflow-hidden pb-0.5">
            {harnesses.map((h) => (
              <div
                key={h.id}
                title={`${h.name}: ${
                  h.availability === 'ready'
                    ? h.id === 'custom-api'
                      ? 'OpenAI 兼容接口（添加席位时配置）'
                      : `${h.models.length} 模型就绪`
                    : h.availability
                }`}
                className="flex min-w-0 basis-1/4 shrink-0 items-center justify-center"
              >
                <div className="relative flex">
                  <HarnessLogo
                    harnessId={h.id}
                    size="sm"
                    className={h.availability === 'ready' ? '' : 'opacity-45 grayscale'}
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white ${AVAILABILITY_DOT[h.availability]}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </button>
      </div>
    </aside>
  );
};
