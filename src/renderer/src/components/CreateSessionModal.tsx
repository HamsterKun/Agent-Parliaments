import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { HarnessStatus, MemberConfig } from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';

function buildDefaultMembers(harnesses: HarnessStatus[]): Omit<MemberConfig, 'id'>[] {
  const ready = harnesses.filter((h) => h.availability === 'ready');
  const agy = ready.find((h) => h.id === 'antigravity');
  const codex = ready.find((h) => h.id === 'codex');
  const mock = ready.find((h) => h.id === 'mock');

  const first = agy ?? codex ?? mock;
  const second = codex && codex.id !== first?.id ? codex : agy && agy.id !== first?.id ? agy : codex ?? mock;

  if (!first || !second) return [];

  const pickModel = (h: HarnessStatus) => {
    const m = h.models[0];
    return {
      modelId: m?.id ?? 'default',
      effort: m?.defaultEffort ?? m?.efforts[m.efforts.length - 1] ?? ('high' as const),
    };
  };

  const m1 = pickModel(first);
  const m2 = pickModel(second);

  return [
    {
      displayName: `${first.shortName} 主持席`,
      harnessId: first.id,
      modelId: m1.modelId,
      effort: m1.effort,
      role: '主持与架构统筹',
      isModerator: true,
      sandbox: 'read-only',
    },
    {
      displayName: `${second.shortName} 评审席`,
      harnessId: second.id,
      modelId: m2.modelId,
      effort: m2.effort,
      role: '毒舌红队审稿',
      isModerator: false,
      sandbox: 'read-only',
    },
  ];
}

export const CreateSessionModal: React.FC = () => {
  const { harnesses, createModalOpen, setCreateModalOpen, createSession } =
    useParliamentStore();

  const [title, setTitle] = useState('');
  const [seedDefaults, setSeedDefaults] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (createModalOpen) {
      setTitle('');
      setError(null);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [createModalOpen]);

  if (!createModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalTitle = title.trim() || `新议会 #${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
    setSubmitting(true);
    setError(null);
    try {
      const members = seedDefaults ? buildDefaultMembers(harnesses) : [];
      await createSession({
        title: finalTitle,
        members,
        moderatorIndex: 0,
        autoStart: false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={() => setCreateModalOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#12141B] border border-white/[0.09] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-3 flex items-center justify-between">
          <div>
            <h2 className="text-[15px] font-semibold text-[#F4F5F7] tracking-tight">
              新建讨论组
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              起个标题直接进入，成员和任务都在房间内随时配置
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreateModalOpen(false)}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 pb-5 pt-2 space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <input
              ref={inputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：高并发支付系统架构评审"
              className="w-full rounded-xl bg-[#0A0B0F] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F3F4F6] placeholder:text-zinc-600 focus:outline-none focus:border-[#E2B96F]/60 transition-colors"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-zinc-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={seedDefaults}
              onChange={(e) => setSeedDefaults(e.target.checked)}
              className="rounded border-white/20 bg-[#0A0B0F] accent-[#E2B96F]"
            />
            <span>自动预置 2 位默认席位（进入后可在右侧随时增删改）</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="px-3.5 py-2 rounded-xl text-xs text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05] cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#ECEEF2] hover:bg-white text-[#090A0D] text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer"
            >
              <span>{submitting ? '创建中...' : '进入讨论组'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
