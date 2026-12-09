import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  applyNodeChanges, Background, BackgroundVariant, ConnectionLineType, ConnectionMode,
  Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type NodeChange, type NodePositionChange, type OnNodeDrag, type OnNodesChange,
} from '@xyflow/react';
import { CheckCircle2, CircleAlert, Copy, LayoutPanelTop, LockKeyhole, PanelLeftClose, PanelLeftOpen, Plus, Save, Trash2 } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import {
  DEFAULT_WORKFLOW_ID, validateWorkflowPreset, WORKFLOW_COLUMN_STEP, WORKFLOW_NODE_CATALOG,
  WorkflowPresetSchema, workflowBackEdges, workflowNodeMetadata,
  type WorkflowEdge, type WorkflowNode, type WorkflowNodeType, type WorkflowPreset, type WorkflowSourceHandle, type WorkflowValidationIssue,
} from '@shared/workflow';
import { t } from '@shared/i18n';
import { useParliamentStore, useT } from '../../store/useParliamentStore';
import { computeNodeSnapAlignment, type AlignmentGuide, type NodeRect } from './alignment';
import { autoLayoutNodes } from './layout';
import { WorkflowAlignmentGuides } from './WorkflowAlignmentGuides';
import { WorkflowConfirmDialog, type ConfirmDialogState } from './WorkflowConfirmDialog';
import { WorkflowEdgeLine, type WorkflowCanvasEdge } from './WorkflowEdgeLine';
import { WorkflowInspector } from './WorkflowInspector';
import { WorkflowNodeCard, WORKFLOW_CARD_WIDTH, type CanvasNode } from './WorkflowNodeCard';
import { categoryStyle, nodeIcons, workflowButton, workflowField, workflowIconBadge, workflowPrimaryButton } from './workflow-ui';

const nodeTypes = { workflow: WorkflowNodeCard };
const edgeTypes = { workflow: WorkflowEdgeLine };
const dragType = 'application/x-parliament-workflow-node';
const paletteCollapsedKey = 'ap.workflow.paletteCollapsed';
const edgeColors = { default: '#94A3B8', approved: '#10B981', rejected: '#F59E0B' };
const fitOptions = { padding: '24px', maxZoom: 1 } as const;
const blank = (): WorkflowPreset => ({
  id: '', name: t('workflow.untitled'), description: '', isBuiltIn: false, version: 1,
  nodes: [], edges: [], createdAt: 0, updatedAt: 0,
});

type Selection = { kind: 'node' | 'edge'; id: string };
type DragPosition = NodePositionChange & Required<Pick<NodePositionChange, 'position'>>;
const noGuides: AlignmentGuide[] = [];

function canvasNodeRect(node: CanvasNode, position = node.position): NodeRect {
  return {
    id: node.id, x: position.x, y: position.y,
    width: node.measured?.width ?? WORKFLOW_CARD_WIDTH, height: node.measured?.height ?? 116,
  };
}

function toCanvasNodes(nodes: WorkflowNode[], selectedId?: string, previous: CanvasNode[] = []): CanvasNode[] {
  const byId = new Map(previous.map(node => [node.id, node]));
  return nodes.map(node => {
    const current = byId.get(node.id);
    const selected = selectedId === node.id;
    const position = current?.dragging ? current.position : node.position;
    if (current && current.data.node === node && current.position === position && current.selected === selected) return current;
    return { ...current, id: node.id, type: 'workflow', position, selected,
      data: current?.data.node === node ? current.data : { node } };
  });
}

export function WorkflowEditor() {
  const preset = useParliamentStore(state => state.workflows.find(preset => preset.id === state.editingWorkflowId) ?? state.workflows[0]);
  const locale = useParliamentStore(state => state.locale);
  // Built-in presets are read-only and generated in the UI language: reload them when it changes.
  // User presets keep the key, so a language switch never discards unsaved edits.
  return (
    <ReactFlowProvider key={preset.isBuiltIn ? `${preset.id}:${locale}` : preset.id}>
      <WorkflowStudio initialPreset={preset} />
    </ReactFlowProvider>
  );
}

function WorkflowStudio({ initialPreset }: { initialPreset: WorkflowPreset }) {
  useT();
  const locale = useParliamentStore(state => state.locale);
  const workflows = useParliamentStore(state => state.workflows);
  const openWorkflowEditor = useParliamentStore(state => state.openWorkflowEditor);
  const saveWorkflow = useParliamentStore(state => state.saveWorkflow);
  const duplicateWorkflow = useParliamentStore(state => state.duplicateWorkflow);
  const deleteWorkflow = useParliamentStore(state => state.deleteWorkflow);
  const flow = useReactFlow<CanvasNode, WorkflowCanvasEdge>();
  const [draft, setDraft] = useState(() => structuredClone(initialPreset));
  const [savedDraft, setSavedDraft] = useState(draft);
  const [rfNodes, setRfNodes] = useState<CanvasNode[]>(() => toCanvasNodes(draft.nodes));
  const rfNodesRef = useRef(rfNodes);
  const altPressedRef = useRef(false);
  const dragPositionRef = useRef<DragPosition | undefined>(undefined);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>(noGuides);
  const [edgeOffsetPreview, setEdgeOffsetPreview] = useState<Record<string, number>>({});
  const [selection, setSelection] = useState<Selection>();
  const [showIssues, setShowIssues] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [paletteCollapsed, setPaletteCollapsed] = useState(() => localStorage.getItem(paletteCollapsedKey) === '1');
  const togglePalette = () => setPaletteCollapsed(collapsed => {
    localStorage.setItem(paletteCollapsedKey, collapsed ? '0' : '1');
    return !collapsed;
  });
  const dirty = draft !== savedDraft;
  const readOnly = draft.isBuiltIn;
  const locked = readOnly || busy;

  const selectedNodeId = selection?.kind === 'node' ? selection.id : undefined;
  useLayoutEffect(() => {
    const nodes = toCanvasNodes(draft.nodes, selectedNodeId, rfNodesRef.current);
    rfNodesRef.current = nodes;
    setRfNodes(nodes);
  }, [draft.nodes, selectedNodeId]);

  const applyCanvasChanges = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const nodes = applyNodeChanges(changes, rfNodesRef.current);
    rfNodesRef.current = nodes;
    setRfNodes(nodes);
  }, []);

  const applyDragAlignment = useCallback((changes: NodeChange<CanvasNode>[], dragPosition: DragPosition) => {
    const nodes = rfNodesRef.current;
    const dragged = nodes.find(node => node.id === dragPosition.id);
    const snap = dragged && !altPressedRef.current
      ? computeNodeSnapAlignment(canvasNodeRect(dragged, dragPosition.position), nodes.filter(node => node !== dragged).map(node => canvasNodeRect(node)))
      : undefined;
    setAlignmentGuides(dragPosition.dragging && snap?.guides.length ? snap.guides : noGuides);
    applyCanvasChanges(snap ? changes.map(change => change === dragPosition
      ? { ...dragPosition, position: { x: snap.x, y: snap.y } }
      : change) : changes);
  }, [applyCanvasChanges]);

  useEffect(() => {
    const trackAlt = (event: KeyboardEvent) => {
      if (event.key !== 'Alt') return;
      const pressed = event.type === 'keydown';
      if (pressed === altPressedRef.current) return;
      altPressedRef.current = pressed;
      const dragging = dragPositionRef.current;
      if (dragging) applyDragAlignment([dragging], dragging);
    };
    const reset = () => {
      altPressedRef.current = false;
      dragPositionRef.current = undefined;
      setAlignmentGuides(noGuides);
    };
    window.addEventListener('keydown', trackAlt);
    window.addEventListener('keyup', trackAlt);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', trackAlt);
      window.removeEventListener('keyup', trackAlt);
      window.removeEventListener('blur', reset);
    };
  }, [applyDragAlignment]);

  const edit = useCallback((updater: (preset: WorkflowPreset) => WorkflowPreset) => {
    if (locked) return;
    setDraft(updater);
    setNotice(undefined);
  }, [locked]);

  const clearPreview = useCallback((edgeId: string) => {
    setEdgeOffsetPreview(previous => {
      if (!Object.hasOwn(previous, edgeId)) return previous;
      const next = { ...previous };
      delete next[edgeId];
      return next;
    });
  }, []);

  const updateRouteOffset = useCallback((edgeId: string, offset: number, commit: boolean) => {
    if (commit) {
      clearPreview(edgeId);
      edit(preset => {
        const edge = preset.edges.find(edge => edge.id === edgeId);
        if (!edge || (edge.routeOffsetY ?? 0) === offset) return preset;
        return { ...preset, edges: preset.edges.map(item => item === edge ? { ...item, routeOffsetY: offset } : item) };
      });
    } else if (!locked) {
      setEdgeOffsetPreview(previous => ({ ...previous, [edgeId]: offset }));
    }
  }, [clearPreview, edit, locked]);

  const resetRouteOffset = useCallback((edgeId: string) => {
    clearPreview(edgeId);
    edit(preset => {
      const edge = preset.edges.find(edge => edge.id === edgeId);
      if (edge?.routeOffsetY === undefined) return preset;
      return { ...preset, edges: preset.edges.map(item => item === edge ? { ...item, routeOffsetY: undefined } : item) };
    });
  }, [clearPreview, edit]);

  const validation = useMemo(() => {
    const graph = validateWorkflowPreset(draft);
    const parsed = WorkflowPresetSchema.safeParse({ ...draft, id: draft.id || 'draft' });
    if (parsed.success) return graph;
    const fieldIssues = parsed.error.issues.map((issue): WorkflowValidationIssue => {
      const [section, index, field] = issue.path;
      const node = section === 'nodes' && typeof index === 'number' ? draft.nodes[index] : undefined;
      const edge = section === 'edges' && typeof index === 'number' ? draft.edges[index] : undefined;
      const message = section === 'name' ? t('workflow.field.name')
        : field === 'label' ? t('workflow.field.label')
          : field === 'routeOffsetY' ? t('workflow.field.routeOffset')
            : field === 'maxTraversals' ? t('workflow.field.maxTraversals')
              : edge ? t('workflow.field.edge') : t('workflow.field.node');
      return { severity: 'error', code: 'invalid_field', message, nodeId: node?.id, edgeId: edge?.id };
    });
    return { valid: false, issues: [...graph.issues, ...fieldIssues] };
  }, [draft, locale]);
  const errors = validation.issues.filter(issue => issue.severity === 'error').length;
  const selectedNode = draft.nodes.find(node => node.id === selectedNodeId);
  const selectedEdge = selection?.kind === 'edge' ? draft.edges.find(edge => edge.id === selection.id) : undefined;
  const cycleBackEdges = useMemo(() => workflowBackEdges({
    nodes: draft.nodes, edges: draft.edges,
  }), [draft.nodes, draft.edges]);
  const detourLanes = useMemo(() => {
    const positions = new Map(draft.nodes.map(node => [node.id, node.position.x]));
    const laneCounts = new Map<number, number>();
    const lanes = new Map<string, number>();
    for (const edge of draft.edges) {
      const sourceX = positions.get(edge.source);
      const targetX = positions.get(edge.target);
      if (sourceX === undefined || targetX === undefined) continue;
      if (!cycleBackEdges.has(edge.id) && targetX > sourceX + WORKFLOW_CARD_WIDTH) continue;
      // Geometric detours share the lane spacing but keep the color of their own outlet.
      const lane = laneCounts.get(targetX) ?? 0;
      lanes.set(edge.id, lane);
      laneCounts.set(targetX, lane + 1);
    }
    return lanes;
  }, [cycleBackEdges, draft.nodes, draft.edges]);
  const edges = useMemo(() => {
    return draft.edges.map((edge): WorkflowCanvasEdge => {
      const backEdgeLane = detourLanes.get(edge.id);
      const isBackEdge = cycleBackEdges.has(edge.id);
      const color = isBackEdge ? edgeColors.rejected : edgeColors[edge.sourceHandle ?? 'default'];
      const labelText = [edge.label, edge.maxTraversals ? t('workflow.edge.traversalLimit', { count: edge.maxTraversals }) : ''].filter(Boolean).join(' · ');
      return {
        id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle ?? 'default', type: 'workflow',
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 15, height: 15 },
        selected: selectedEdge?.id === edge.id,
        data: {
          isBackEdge, backEdgeLane, color, labelText, locked,
          routeOffsetY: edgeOffsetPreview[edge.id] ?? edge.routeOffsetY,
          onRouteOffsetChange: updateRouteOffset, onResetRouteOffset: resetRouteOffset,
        },
      };
    });
  }, [cycleBackEdges, detourLanes, draft.edges, edgeOffsetPreview, locale, locked, resetRouteOffset, selectedEdge?.id, updateRouteOffset]);

  const perform = async (operation: () => Promise<void>) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await operation();
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const closeConfirmDialog = useCallback(() => setConfirmDialog(undefined), []);

  const requestDiscard = (action: () => void) => {
    if (!dirty) {
      action();
      return;
    }
    setConfirmDialog({
      title: t('workflow.discard.title'),
      description: t('workflow.discard.body'),
      confirmLabel: t('workflow.discard.confirm'), cancelLabel: t('workflow.discard.cancel'), destructive: true,
      onConfirm: () => {
        closeConfirmDialog();
        action();
      },
    });
  };

  const loadDraft = (preset: WorkflowPreset) => {
    const next = structuredClone(preset);
    setDraft(next);
    setSavedDraft(next);
    setEdgeOffsetPreview({});
    setSelection(undefined);
    setShowIssues(false);
    setNotice(undefined);
  };

  const changePreset = (id: string) => requestDiscard(() => {
    if (id === initialPreset.id) {
      loadDraft(initialPreset);
      requestAnimationFrame(() => void flow.fitView(fitOptions));
    }
    openWorkflowEditor(id);
  });

  const save = () => perform(async () => {
    const preset = await saveWorkflow({ ...draft, id: draft.id || undefined });
    setDraft(preset);
    setSavedDraft(preset);
    setNotice({ text: t('workflow.saved') });
    openWorkflowEditor(preset.id);
  });

  const duplicate = () => requestDiscard(() => {
    void perform(async () => {
      const preset = await duplicateWorkflow(draft.id);
      openWorkflowEditor(preset.id);
    });
  });

  const deletePreset = () => {
    setConfirmDialog({
      title: t('workflow.delete.title'), description: t('workflow.delete.body', { name: draft.name }),
      confirmLabel: t('workflow.delete.confirm'), cancelLabel: t('common.cancel'), destructive: true,
      onConfirm: () => {
        closeConfirmDialog();
        void perform(async () => {
          await deleteWorkflow(draft.id);
          openWorkflowEditor(DEFAULT_WORKFLOW_ID);
        });
      },
    });
  };

  const addNode = (type: WorkflowNodeType, position?: WorkflowNode['position']) => {
    if (locked) return;
    const metadata = workflowNodeMetadata(type);
    const fallbackX = draft.nodes.length ? Math.max(...draft.nodes.map(node => node.position.x)) + WORKFLOW_COLUMN_STEP : 0;
    const node: WorkflowNode = {
      id: crypto.randomUUID(), type, label: metadata.title, config: { ...metadata.defaultConfig },
      position: position ?? { x: fallbackX, y: 0 },
    };
    edit(preset => ({ ...preset, nodes: [...preset.nodes, node] }));
    setSelection({ kind: 'node', id: node.id });
    if (!position) void flow.setCenter(node.position.x + WORKFLOW_CARD_WIDTH / 2, node.position.y + 60, { duration: 180, zoom: flow.getZoom() });
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    const type = WORKFLOW_NODE_CATALOG.find(node => node.type === event.dataTransfer.getData(dragType))?.type;
    if (type) addNode(type, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  const connect = (connection: Connection) => {
    const sourceHandle = (connection.sourceHandle ?? 'default') as WorkflowSourceHandle;
    const duplicate = draft.edges.some(edge => edge.source === connection.source && (edge.sourceHandle ?? 'default') === sourceHandle);
    if (duplicate) {
      setNotice({ text: t('workflow.outletTaken'), error: true });
      return;
    }
    const edge: WorkflowEdge = { id: crypto.randomUUID(), source: connection.source, target: connection.target, sourceHandle };
    edit(preset => ({ ...preset, edges: [...preset.edges, edge] }));
    setSelection({ kind: 'edge', id: edge.id });
  };

  const handleNodesChange: OnNodesChange<CanvasNode> = useCallback(changes => {
    const positions = changes.filter((change): change is DragPosition =>
      change.type === 'position' && change.position !== undefined && change.dragging !== undefined);
    const [position] = positions;
    if (positions.length === 1 && (position.dragging || dragPositionRef.current?.id === position.id)) {
      dragPositionRef.current = position.dragging ? position : undefined;
      applyDragAlignment(changes, position);
    } else {
      if (positions.length) {
        dragPositionRef.current = undefined;
        setAlignmentGuides(noGuides);
      }
      applyCanvasChanges(changes);
    }
    const selected = changes.find(change => change.type === 'select' && change.selected);
    if (selected?.type === 'select') setSelection({ kind: 'node', id: selected.id });
  }, [applyCanvasChanges, applyDragAlignment]);

  const handleNodeDragStop: OnNodeDrag<CanvasNode> = useCallback((_, draggedNode, draggedNodes) => {
    dragPositionRef.current = undefined;
    setAlignmentGuides(noGuides);
    // XYFlow reports the raw pointer position here, after emitting the final position change.
    const positions = new Map(rfNodesRef.current.map(node => [node.id, node.position]));
    const moved = new Map((draggedNodes.length ? draggedNodes : [draggedNode]).map(node => {
      const position = positions.get(node.id) ?? node.position;
      return [node.id, { x: Math.round(position.x), y: Math.round(position.y) }] as const;
    }));
    edit(preset => {
      let changed = false;
      const nodes = preset.nodes.map(node => {
        const position = moved.get(node.id);
        if (!position || node.position.x === position.x && node.position.y === position.y) return node;
        changed = true;
        return { ...node, position };
      });
      return changed ? { ...preset, nodes } : preset;
    });
  }, [edit]);

  const remove = (nodeIds: Set<string>, edgeIds: Set<string>) => {
    edit(preset => ({
      ...preset, nodes: preset.nodes.filter(node => !nodeIds.has(node.id)),
      edges: preset.edges.filter(edge => !edgeIds.has(edge.id) && !nodeIds.has(edge.source) && !nodeIds.has(edge.target)),
    }));
    setSelection(undefined);
  };

  const focusIssue = (issue: WorkflowValidationIssue) => {
    const edge = draft.edges.find(edge => edge.id === issue.edgeId);
    const node = draft.nodes.find(node => node.id === (issue.nodeId ?? edge?.source));
    setShowIssues(false);
    if (edge) setSelection({ kind: 'edge', id: edge.id });
    else if (node) setSelection({ kind: 'node', id: node.id });
    if (node) void flow.setCenter(node.position.x + WORKFLOW_CARD_WIDTH / 2, node.position.y + 60, { zoom: 1, duration: 240 });
  };

  return (
    <section className="relative flex min-w-0 flex-1 flex-col bg-white" aria-label={t('workflow.editor.label')}>
      <div className="relative z-10 flex min-h-12 shrink-0 flex-wrap items-center gap-1.5 border-b border-zinc-100/90 bg-white px-3 py-1 xl:px-4">
        <select aria-label={t('workflow.editor.choosePreset')} className={`${workflowField} w-auto! max-w-[180px] py-1.5! font-medium`}
          value={draft.id} disabled={busy} onChange={event => changePreset(event.target.value)}>
          {!draft.id && <option value="">{t('workflow.editor.unsaved')}</option>}
          <optgroup label={t('workflow.editor.builtIn')}>
            {workflows.filter(preset => preset.isBuiltIn).map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </optgroup>
          {workflows.some(preset => !preset.isBuiltIn) && <optgroup label={t('workflow.editor.mine')}>
            {workflows.filter(preset => !preset.isBuiltIn).map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </optgroup>}
        </select>
        {readOnly ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100/80 border border-zinc-200/65 px-2.5 py-0.5 text-[11px] font-medium text-zinc-500">
            <LockKeyhole size={11} />{t('workflow.editor.readOnly')}
          </span>
        ) : (
          <input aria-label={t('workflow.presetName')} value={draft.name} disabled={busy}
            className="min-w-16 max-w-40 flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold tracking-[-0.01em] text-zinc-950 hover:bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-300 transition-colors"
            onChange={event => edit(preset => ({ ...preset, name: event.target.value }))} />
        )}
        <div className="grow" />
        <div className="relative">
          <button type="button" aria-expanded={showIssues} onClick={() => setShowIssues(value => !value)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              errors
                ? 'bg-rose-50/85 border-rose-200/75 text-rose-700 hover:bg-rose-100/70'
                : validation.issues.length
                  ? 'bg-amber-50/85 border-amber-200/80 text-amber-800 hover:bg-amber-100/70'
                  : 'bg-emerald-50/80 border-emerald-200/75 text-emerald-700 hover:bg-emerald-100/60'
            }`}>
            {errors || validation.issues.length ? <CircleAlert size={13} /> : <CheckCircle2 size={13} />}
            {errors ? t('workflow.editor.errors', { count: errors }) : validation.issues.length ? t('workflow.editor.warnings', { count: validation.issues.length }) : t('workflow.status.valid')}
          </button>
          {showIssues && <div className="anim-pop-in surface-float absolute right-0 top-full z-20 mt-2 max-h-64 w-68 overflow-y-auto rounded-2xl p-1.5">
            {validation.issues.length ? validation.issues.map((issue, index) => (
              <button key={index} type="button" onClick={() => focusIssue(issue)}
                className="block w-full rounded-xl px-2.5 py-2 text-left text-[12px] text-zinc-700 hover:bg-zinc-100/80 transition-colors cursor-pointer">
                <span className={`font-medium ${issue.severity === 'error' ? 'text-rose-700' : 'text-amber-700'}`}>{issue.severity === 'error' ? t('workflow.issue.error') : t('workflow.issue.warning')}</span>
                {' · '}{issue.message}
              </button>
            )) : <p className="px-2.5 py-2 text-[12px] text-zinc-600">{t('workflow.editor.allGood')}</p>}
          </div>}
        </div>
        <button type="button" className={workflowButton} disabled={locked} onClick={() => {
          setEdgeOffsetPreview({});
          edit(preset => ({
            ...preset,
            nodes: autoLayoutNodes(preset.nodes, preset.edges),
            edges: preset.edges.map(edge => edge.routeOffsetY === undefined ? edge : { ...edge, routeOffsetY: undefined }),
          }));
          requestAnimationFrame(() => void flow.fitView({ ...fitOptions, duration: 260 }));
        }}><LayoutPanelTop size={14} />{t('workflow.editor.autoLayout')}</button>
        <button type="button" className={workflowButton} disabled={busy} onClick={() => requestDiscard(() => loadDraft(blank()))}>
          <Plus size={14} />{t('workflow.editor.newBlank')}
        </button>
        {draft.id && <button type="button" className={readOnly ? `${workflowPrimaryButton}` : workflowButton} disabled={busy} onClick={duplicate}>
          <Copy size={14} />{readOnly ? t('workflow.editor.duplicateAndEdit') : t('workflow.editor.duplicate')}
        </button>}
        {!readOnly && draft.id && <button type="button" className={workflowButton} disabled={busy} onClick={deletePreset}>
          <Trash2 size={14} />{t('common.delete')}
        </button>}
        {!readOnly && <button type="button" disabled={busy || !validation.valid || (!dirty && Boolean(draft.id))}
          className={workflowPrimaryButton} onClick={() => void save()}>
          <Save size={14} />{t('workflow.editor.save')} {dirty && <span aria-label={t('workflow.editor.unsavedDot')} className="h-1.5 w-1.5 rounded-full bg-amber-300" />}
        </button>}
      </div>
      {readOnly && <div className="flex shrink-0 items-center gap-2 border-b border-zinc-100/90 bg-[#FAFAFB] px-4 py-2 text-[11px] text-zinc-500">
        <LockKeyhole size={12} className="text-zinc-400" />{t('workflow.editor.readOnlyBanner')}
      </div>}
      {notice && <div role="status"
        className={`anim-pop-in pointer-events-none absolute top-14 right-4 z-20 max-w-[calc(100%-2rem)] rounded-xl border px-3 py-2 text-xs font-medium shadow-[0_8px_24px_-8px_rgba(15,23,42,0.16)] ${
          notice.error ? 'border-rose-200/90 bg-rose-50/95 text-rose-700' : 'border-emerald-200/90 bg-emerald-50/95 text-emerald-700'
        }`}>{notice.text}</div>}
      <div className="flex min-h-0 flex-1">
        <aside aria-label={t('workflow.palette.label')}
          onTransitionEnd={event => {
            if (event.target === event.currentTarget && event.propertyName === 'width') void flow.fitView({ ...fitOptions, duration: 220 });
          }}
          className={`shrink-0 overflow-x-hidden overflow-y-auto border-r border-zinc-100/90 bg-[#FAFAFB] transition-[width] duration-200 ease-[var(--ease-out)] ${
            paletteCollapsed ? 'w-14 px-2 py-2.5' : 'w-40 xl:w-56 px-3 py-2.5'
          }`}>
          <div className={`mb-2 flex items-center ${paletteCollapsed ? 'justify-center' : 'justify-between pl-1'}`}>
            {!paletteCollapsed && <span className="whitespace-nowrap text-[11px] font-medium text-zinc-500">{t('workflow.palette.label')}</span>}
            <button type="button" onClick={togglePalette} aria-expanded={!paletteCollapsed}
              title={paletteCollapsed ? t('workflow.palette.expand') : t('workflow.palette.collapse')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-800 cursor-pointer">
              {paletteCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </div>
          <div className={paletteCollapsed ? 'space-y-2.5' : 'space-y-4'}>
            {Object.entries(categoryStyle).map(([category, style], index) => (
              <div key={category}>
                {paletteCollapsed
                  ? index > 0 && <div className="mx-auto mb-2.5 h-px w-6 bg-zinc-200/90" aria-hidden="true" />
                  : <h2 className="mb-1.5 flex items-center gap-1.5 whitespace-nowrap px-1 text-[10.5px] font-semibold tracking-[0.02em] text-zinc-400">
                      <span className={`h-1.5 w-1.5 rounded-full ${style.accent}`} />{style.title}
                    </h2>}
                <div className={paletteCollapsed ? 'flex flex-col items-center gap-1.5' : 'space-y-1.5'}>
                  {WORKFLOW_NODE_CATALOG.filter(node => node.category === category).map(node => {
                    const Icon = nodeIcons[node.type];
                    return (
                      <button key={node.type} type="button" disabled={locked} draggable={!locked}
                        aria-label={paletteCollapsed ? t('workflow.palette.itemLabel', { title: node.title, desc: node.shortDesc }) : undefined}
                        title={paletteCollapsed ? `${style.title} · ${node.title}\n${node.shortDesc}` : undefined}
                        onDragStart={event => {
                          event.dataTransfer.setData(dragType, node.type);
                          event.dataTransfer.effectAllowed = 'copy';
                        }}
                        onClick={() => addNode(node.type)}
                        className={`surface-card flex cursor-grab items-center rounded-xl text-left transition-all duration-150 enabled:hover:-translate-y-px enabled:hover:shadow-[0_0_0_1px_rgba(15,23,42,0.12),0_4px_12px_-6px_rgba(15,23,42,0.12)] active:cursor-grabbing disabled:cursor-default disabled:opacity-75 ${
                          paletteCollapsed ? 'justify-center p-1.5' : 'w-full gap-2.5 p-2'
                        }`}>
                        <span className={`${workflowIconBadge} ${style.icon}`}><Icon size={14} /></span>
                        {!paletteCollapsed && <span className="min-w-0">
                          {/* Wrap to two lines rather than clip: the palette narrows below xl, and some languages run long */}
                          <span className="block line-clamp-2 break-words text-[12px] leading-snug font-medium text-zinc-900">{node.title}</span>
                          <span className="block line-clamp-2 break-words text-[10px] leading-snug text-zinc-400" title={node.shortDesc}>{node.shortDesc}</span>
                        </span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>
        <div className="workflow-canvas relative min-w-0 flex-1 bg-[#fafafb]" onDrop={drop} onDragOver={event => {
          if (!locked && event.dataTransfer.types.includes(dragType)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }
        }}>
          {!draft.nodes.length && <p className="pointer-events-none absolute inset-0 z-[1] grid place-items-center px-4 text-center text-xs text-zinc-400">
            {t('workflow.canvas.empty')}
          </p>}
          <ReactFlow nodes={rfNodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} colorMode="light"
            proOptions={{ hideAttribution: true }}
            nodesDraggable={!locked} nodesConnectable={!locked} edgesReconnectable={false}
            connectOnClick={false} connectionMode={ConnectionMode.Strict} connectionRadius={34}
            connectionLineType={ConnectionLineType.SmoothStep}
            connectionLineStyle={{ stroke: '#3B82F6', strokeWidth: 2, strokeDasharray: '5 4' }}
            isValidConnection={connection => !draft.nodes.some(node => node.id === connection.target && node.type === 'start')}
            minZoom={0.15} maxZoom={1.8} fitView fitViewOptions={fitOptions}
            deleteKeyCode={locked || confirmDialog ? null : ['Backspace', 'Delete']}
            onNodeClick={(_, node) => setSelection({ kind: 'node', id: node.id })}
            onEdgeClick={(_, edge) => setSelection({ kind: 'edge', id: edge.id })}
            onEdgesChange={changes => {
              const selected = changes.find(change => change.type === 'select' && change.selected);
              if (selected?.type === 'select') setSelection({ kind: 'edge', id: selected.id });
            }}
            onPaneClick={() => { setSelection(undefined); setShowIssues(false); }}
            onNodesChange={handleNodesChange} onNodeDragStop={handleNodeDragStop} onConnect={connect}
            onDelete={({ nodes, edges }) => remove(new Set(nodes.map(node => node.id)), new Set(edges.map(edge => edge.id)))}>
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#D8DBE2" />
            <WorkflowAlignmentGuides guides={alignmentGuides} />
            <Controls showInteractive={false} />
            <MiniMap<CanvasNode> pannable zoomable nodeStrokeWidth={2} nodeBorderRadius={4} style={{ width: 132, height: 84 }}
              nodeColor={node => categoryStyle[workflowNodeMetadata(node.data.node.type).category].color} />
          </ReactFlow>
        </div>
        <WorkflowInspector preset={draft} node={selectedNode} edge={selectedEdge} readOnly={locked} validation={validation}
          editPreset={patch => edit(preset => ({ ...preset, ...patch }))}
          editNode={updated => edit(preset => ({ ...preset, nodes: preset.nodes.map(node => node.id === updated.id ? updated : node) }))}
          editEdge={updated => edit(preset => ({ ...preset, edges: preset.edges.map(edge => edge.id === updated.id ? updated : edge) }))}
          deleteSelected={() => remove(new Set(selectedNode ? [selectedNode.id] : []), new Set(selectedEdge ? [selectedEdge.id] : []))} />
      </div>
      {confirmDialog && <WorkflowConfirmDialog dialog={confirmDialog} onCancel={closeConfirmDialog} />}
    </section>
  );
}
