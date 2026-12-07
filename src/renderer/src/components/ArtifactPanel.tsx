import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Crown,
  FileText,
  Scale,
  ShieldAlert,
  Clock,
} from 'lucide-react';
import type { ParliamentSession } from '@shared/types';
import { MarkdownView } from './MarkdownView';

interface ArtifactPanelProps {
  session: ParliamentSession;
}

export const ArtifactPanel: React.FC<ArtifactPanelProps> = ({ session }) => {
  const [tab, setTab] = useState<'deliverable' | 'consensus'>('deliverable');
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const activeDeliverable =
    selectedVersion !== null
      ? session.deliverableHistory.find((d) => d.version === selectedVersion) ?? session.deliverable
      : session.deliverable;

  const nonModerators = session.members.filter((m) => !m.isModerator);
  const approvedCount = nonModerators.filter(
    (m) => session.votes[m.id]?.verdict === 'approve',
  ).length;

  const handleCopy = async () => {
    if (!activeDeliverable?.markdown) return;
    await navigator.clipboard.writeText(activeDeliverable.markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <aside className="w-96 xl:w-[440px] shrink-0 border-l border-slate-800/90 bg-slate-950/95 flex flex-col h-full">
      {/* Tabs */}
      <div className="px-4 pt-3 pb-2 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <div className="flex bg-slate-900 p-1 rounded-lg border border-slate-800">
          <button
            type="button"
            onClick={() => setTab('deliverable')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === 'deliverable'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            交付产物
            {activeDeliverable && (
              <span className="text-[10px] opacity-80">v{activeDeliverable.version}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('consensus')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === 'consensus'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            共识表决 ({approvedCount}/{nonModerators.length})
          </button>
        </div>

        {tab === 'deliverable' && activeDeliverable && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="复制 Markdown"
            className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          >
            {copied ? (
              <>
                <ClipboardCheck className="w-3.5 h-3.5 text-emerald-400" />
                已复制
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                复制
              </>
            )}
          </button>
        )}
      </div>

      {/* Tab Body */}
      {tab === 'deliverable' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {session.deliverableHistory.length > 1 && (
            <div className="px-4 py-2 border-b border-slate-800/60 flex items-center gap-1.5 overflow-x-auto">
              <span className="text-[11px] text-slate-500 shrink-0">历史版本：</span>
              {session.deliverableHistory.map((d) => {
                const isActive = activeDeliverable?.version === d.version;
                return (
                  <button
                    key={d.version}
                    type="button"
                    onClick={() => setSelectedVersion(d.version)}
                    className={`text-[11px] px-2 py-0.5 rounded border shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-indigo-600/20 border-indigo-500/50 text-indigo-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    v{d.version} (R{d.round})
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-4">
            {activeDeliverable ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[11px] text-slate-500 pb-2 border-b border-slate-800/70">
                  <span>更新人：{activeDeliverable.updatedBy}</span>
                  <span>Round {activeDeliverable.round}</span>
                </div>
                <MarkdownView content={activeDeliverable.markdown} />
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-500 px-6">
                <FileText className="w-8 h-8 text-slate-700 mb-2.5" />
                <p>主持 Agent 在每轮综合意见后，会在此持续演进「中央交付文档」。</p>
                <p className="mt-1 text-slate-600">
                  当全员共识达成并终审通过时，这里将锁定最终交付版本。
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Moderator Status Card */}
          {(() => {
            const mod = session.members.find((m) => m.isModerator);
            if (!mod) return null;
            return (
              <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <Crown className="w-3.5 h-3.5" />
                    主持 Agent · {mod.displayName}
                  </span>
                  <span className="text-[11px] text-amber-200/70">
                    {session.phase === 'completed' ? '已确认交付' : '统筹议程中'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  {mod.harnessId} · {mod.modelId} ({mod.effort}) — 负责汇聚集体见解、校验全员无阻塞异议并执行终审停机。
                </p>
              </div>
            );
          })()}

          {/* Non-Moderator Consensus Cards */}
          {nonModerators.map((m) => {
            const vote = session.votes[m.id];
            return (
              <div
                key={m.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">
                      {m.displayName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {m.role} · {m.harnessId}/{m.modelId} ({m.effort})
                    </div>
                  </div>
                  {!vote ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 shrink-0">
                      <Clock className="w-3 h-3" /> 待表决
                    </span>
                  ) : vote.verdict === 'approve' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                      <CheckCircle2 className="w-3 h-3" /> 同意交付
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                      <ShieldAlert className="w-3 h-3" /> 要求修改
                    </span>
                  )}
                </div>

                {vote && (
                  <>
                    <p className="text-xs text-slate-300">{vote.summary}</p>
                    {vote.blockingObjections.length > 0 && (
                      <ul className="text-[11px] text-amber-200/90 list-disc list-inside space-y-0.5 bg-amber-950/30 rounded-lg p-2 border border-amber-800/30">
                        {vote.blockingObjections.map((obj, idx) => (
                          <li key={idx}>{obj}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
};
