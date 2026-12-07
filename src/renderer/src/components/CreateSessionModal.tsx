import React, { useEffect, useMemo, useState } from 'react';
import { Crown, FolderOpen, Plus, Trash2, X, Sparkles } from 'lucide-react';
import type {
  CreateParliamentInput,
  EffortLevel,
  HarnessId,
  HarnessStatus,
  SandboxMode,
} from '@shared/types';
import { useParliamentStore } from '../store/useParliamentStore';

interface DraftMember {
  key: string;
  displayName: string;
  harnessId: HarnessId;
  modelId: string;
  effort: EffortLevel;
  role: string;
  sandbox: SandboxMode;
  customInstructions: string;
}

const ROLE_PRESETS = [
  '主持与架构统筹',
  '系统架构师',
  '毒舌红队审稿人',
  '产品与交互设计师',
  '工程落地与安全审计',
];

function defaultModelFor(harness: HarnessStatus | undefined): {
  modelId: string;
  effort: EffortLevel;
} {
  const first = harness?.models[0];
  return {
    modelId: first?.id ?? 'default',
    effort: first?.defaultEffort ?? first?.efforts[first.efforts.length - 1] ?? 'high',
  };
}

export const CreateSessionModal: React.FC = () => {
  const { harnesses, createModalOpen, setCreateModalOpen, createSession } =
    useParliamentStore();

  const selectableHarnesses = useMemo(
    () => harnesses.filter((h) => h.availability === 'ready'),
    [harnesses],
  );

  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [workspaceDir, setWorkspaceDir] = useState('');
  const [maxRounds, setMaxRounds] = useState(5);
  const [autoStart, setAutoStart] = useState(true);
  const [moderatorIndex, setModeratorIndex] = useState(0);
  const [members, setMembers] = useState<DraftMember[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!createModalOpen) return;
    setError(null);
    if (members.length > 0) return;

    const agy = selectableHarnesses.find((h) => h.id === 'antigravity');
    const codex = selectableHarnesses.find((h) => h.id === 'codex');
    const mock = selectableHarnesses.find((h) => h.id === 'mock');
    const fallback = selectableHarnesses[0] ?? harnesses[0];

    const firstHarness = agy ?? codex ?? mock ?? fallback;
    const secondHarness = codex ?? agy ?? mock ?? fallback;

    const m1 = defaultModelFor(firstHarness);
    const m2 = defaultModelFor(secondHarness);

    const initial: DraftMember[] = [];
    if (firstHarness) {
      initial.push({
        key: 'm-1',
        displayName: `${firstHarness.shortName} 主持席`,
        harnessId: firstHarness.id,
        modelId: m1.modelId,
        effort: m1.effort,
        role: '主持与架构统筹',
        sandbox: 'read-only',
        customInstructions: '',
      });
    }
    if (secondHarness) {
      initial.push({
        key: 'm-2',
        displayName: `${secondHarness.shortName} 评审席`,
        harnessId: secondHarness.id,
        modelId: m2.modelId,
        effort: m2.effort,
        role: '毒舌红队审稿人',
        sandbox: 'read-only',
        customInstructions: '',
      });
    }
    setMembers(initial);
    setModeratorIndex(0);
  }, [createModalOpen, harnesses, selectableHarnesses, members.length]);

  if (!createModalOpen) return null;

  const getHarness = (id: HarnessId) => harnesses.find((h) => h.id === id);

  const handleAddMember = () => {
    const h = selectableHarnesses[members.length % Math.max(1, selectableHarnesses.length)] ?? harnesses[0];
    if (!h) return;
    const def = defaultModelFor(h);
    const idx = members.length + 1;
    setMembers([
      ...members,
      {
        key: `m-${Date.now()}-${idx}`,
        displayName: `${h.shortName} 席位 #${idx}`,
        harnessId: h.id,
        modelId: def.modelId,
        effort: def.effort,
        role: ROLE_PRESETS[idx % ROLE_PRESETS.length],
        sandbox: 'read-only',
        customInstructions: '',
      },
    ]);
  };

  const handleRemoveMember = (idx: number) => {
    if (members.length <= 2) return;
    const next = members.filter((_, i) => i !== idx);
    setMembers(next);
    if (moderatorIndex >= next.length) {
      setModeratorIndex(0);
    } else if (moderatorIndex === idx) {
      setModeratorIndex(0);
    }
  };

  const handleChangeHarness = (idx: number, harnessId: HarnessId) => {
    const h = getHarness(harnessId);
    const def = defaultModelFor(h);
    setMembers((prev) =>
      prev.map((m, i) =>
        i === idx
          ? {
              ...m,
              harnessId,
              modelId: def.modelId,
              effort: def.effort,
            }
          : m,
      ),
    );
  };

  const handleBrowseDir = async () => {
    const picked = await window.parliaments.selectDirectory();
    if (picked) setWorkspaceDir(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !topic.trim()) {
      setError('请填写讨论组名称和议题/项目描述。');
      return;
    }
    if (members.length < 2) {
      setError('讨论组至少需要 2 位成员（包含 1 位主持 Agent）。');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const payload: CreateParliamentInput = {
        title: title.trim(),
        topic: topic.trim(),
        acceptanceCriteria: acceptanceCriteria.trim() || undefined,
        workspaceDir: workspaceDir.trim() || undefined,
        maxRounds,
        moderatorIndex,
        autoStart,
        members: members.map((m, idx) => ({
          displayName: m.displayName.trim() || `席位 ${idx + 1}`,
          harnessId: m.harnessId,
          modelId: m.modelId,
          effort: m.effort,
          role: m.role.trim() || '评审专家',
          isModerator: idx === moderatorIndex,
          sandbox: m.sandbox,
          customInstructions: m.customInstructions.trim() || undefined,
        })),
      };
      await createSession(payload);
      setTitle('');
      setTopic('');
      setAcceptanceCriteria('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-3xl max-h-[90vh] rounded-2xl bg-slate-950 border border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-indigo-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">新建议会讨论组</h2>
              <p className="text-xs text-slate-400">
                组合多个本地 Agent Harness、指定模型与思考档位，由主持 Agent 驱动共识交付
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCreateModalOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="rounded-lg bg-rose-950/60 border border-rose-800/70 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Topic Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                讨论组标题 *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：支付系统高可用架构评审"
                className="w-full rounded-lg bg-slate-900 border border-slate-700/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                关联项目目录（可选）
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={workspaceDir}
                  onChange={(e) => setWorkspaceDir(e.target.value)}
                  placeholder="留空则使用当前工作区"
                  className="flex-1 rounded-lg bg-slate-900 border border-slate-700/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleBrowseDir()}
                  className="px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  浏览
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              议题 / 项目背景与核心诉求 *
            </label>
            <textarea
              rows={3}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="详细描述你要让各位 Agent 一起讨论、设计或打磨的问题、背景约束和目标..."
              className="w-full rounded-lg bg-slate-900 border border-slate-700/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                交付验收标准（可选）
              </label>
              <input
                type="text"
                value={acceptanceCriteria}
                onChange={(e) => setAcceptanceCriteria(e.target.value)}
                placeholder="例如：输出完整接口契约、风险清单与分阶段落地计划"
                className="w-full rounded-lg bg-slate-900 border border-slate-700/80 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                最大打磨轮次（熔断上限）
              </label>
              <input
                type="number"
                min={1}
                max={15}
                value={maxRounds}
                onChange={(e) => setMaxRounds(Math.max(1, Math.min(15, Number(e.target.value) || 5)))}
                className="w-full rounded-lg bg-slate-900 border border-slate-700/80 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Members Builder */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  议会席位配置 ({members.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  点击皇冠按钮指定「主持 Agent」，负责统筹议程、收集共识与最终确认交付
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddMember}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                添加席位
              </button>
            </div>

            <div className="space-y-2.5">
              {members.map((m, idx) => {
                const h = getHarness(m.harnessId);
                const modelObj = h?.models.find((x) => x.id === m.modelId) ?? h?.models[0];
                const efforts: EffortLevel[] = modelObj?.efforts?.length
                  ? modelObj.efforts
                  : ['low', 'medium', 'high'];
                const isMod = idx === moderatorIndex;

                return (
                  <div
                    key={m.key}
                    className={`rounded-xl p-3 border transition-colors ${
                      isMod
                        ? 'bg-indigo-950/30 border-indigo-500/50'
                        : 'bg-slate-900/60 border-slate-800'
                    }`}
                  >
                    <div className="grid grid-cols-12 gap-2 items-center">
                      {/* Moderator Toggle */}
                      <div className="col-span-1 flex justify-center">
                        <button
                          type="button"
                          onClick={() => setModeratorIndex(idx)}
                          title={isMod ? '当前主持 Agent' : '设为主持 Agent'}
                          className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                            isMod
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                              : 'bg-slate-950 border-slate-800 text-slate-600 hover:text-slate-300'
                          }`}
                        >
                          <Crown className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Name */}
                      <div className="col-span-3">
                        <input
                          type="text"
                          value={m.displayName}
                          onChange={(e) =>
                            setMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, displayName: e.target.value } : x,
                              ),
                            )
                          }
                          placeholder="席位名称"
                          className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        />
                      </div>

                      {/* Harness */}
                      <div className="col-span-2">
                        <select
                          value={m.harnessId}
                          onChange={(e) => handleChangeHarness(idx, e.target.value as HarnessId)}
                          className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        >
                          {harnesses.map((opt) => (
                            <option
                              key={opt.id}
                              value={opt.id}
                              disabled={opt.availability !== 'ready'}
                            >
                              {opt.shortName}
                              {opt.availability !== 'ready' ? ' (未就绪)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Model */}
                      <div className="col-span-3">
                        <select
                          value={m.modelId}
                          onChange={(e) => {
                            const nextModelId = e.target.value;
                            const nextModel = h?.models.find((x) => x.id === nextModelId);
                            setMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      modelId: nextModelId,
                                      effort:
                                        nextModel?.defaultEffort ??
                                        nextModel?.efforts[nextModel.efforts.length - 1] ??
                                        x.effort,
                                    }
                                  : x,
                              ),
                            );
                          }}
                          className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        >
                          {(h?.models ?? []).map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.displayName}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Effort */}
                      <div className="col-span-2">
                        <select
                          value={m.effort}
                          onChange={(e) =>
                            setMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, effort: e.target.value as EffortLevel } : x,
                              ),
                            )
                          }
                          className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        >
                          {efforts.map((ef) => (
                            <option key={ef} value={ef}>
                              {ef.toUpperCase()}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Remove */}
                      <div className="col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(idx)}
                          disabled={members.length <= 2}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-12 gap-2 mt-2 items-center">
                      <div className="col-span-1 text-center text-[10px] text-amber-300/90 font-medium">
                        {isMod ? '主持' : '成员'}
                      </div>
                      <div className="col-span-8">
                        <input
                          type="text"
                          value={m.role}
                          onChange={(e) =>
                            setMembers((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)),
                            )
                          }
                          placeholder="角色定位（如：架构师 / 红队审稿 / 性能专家）"
                          className="w-full rounded-lg bg-slate-950/70 border border-slate-800/80 px-2.5 py-1 text-[11px] text-slate-300 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div className="col-span-3">
                        <select
                          value={m.sandbox}
                          onChange={(e) =>
                            setMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, sandbox: e.target.value as SandboxMode } : x,
                              ),
                            )
                          }
                          className="w-full rounded-lg bg-slate-950/70 border border-slate-800/80 px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:border-indigo-500"
                        >
                          <option value="read-only">只读评审 (推荐)</option>
                          <option value="workspace-write">工作区可写</option>
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(e) => setAutoStart(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-indigo-500"
              />
              创建后立即召开讨论
            </label>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
              >
                {submitting ? '创建中...' : '创建讨论组'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
