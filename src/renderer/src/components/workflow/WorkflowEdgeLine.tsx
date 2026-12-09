import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { BaseEdge, EdgeLabelRenderer, useReactFlow, type Edge, type EdgeProps } from '@xyflow/react';
import { GripHorizontal } from 'lucide-react';
import { WORKFLOW_ROUTE_OFFSET_LIMIT } from '@shared/workflow';
import { buildWorkflowEdgePath } from './edge-routing';
import { useT } from '../../store/useParliamentStore';

export type WorkflowEdgeData = {
  isBackEdge: boolean;
  color: string;
  labelText: string;
  routeOffsetY?: number;
  backEdgeLane?: number;
  locked: boolean;
  onRouteOffsetChange: (edgeId: string, nextOffsetY: number, commit: boolean) => void;
  onResetRouteOffset: (edgeId: string) => void;
};

export type WorkflowCanvasEdge = Edge<WorkflowEdgeData, 'workflow'>;

export function WorkflowEdgeLine({ id, sourceX, sourceY, targetX, targetY, markerEnd, selected, data }: EdgeProps<WorkflowCanvasEdge>) {
  const t = useT();
  const { getZoom } = useReactFlow();
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);
  if (!data) return null;

  const { isBackEdge, color, routeOffsetY, backEdgeLane, labelText, locked, onRouteOffsetChange, onResetRouteOffset } = data;
  const { path, labelX, labelY, isDetour } = buildWorkflowEdgePath({
    sourceX, sourceY, targetX, targetY, isBackEdge, routeOffsetY, backEdgeLane,
  });
  const tint = isBackEdge || color === '#F59E0B' ? 'border-amber-200/90 text-amber-800'
    : color === '#10B981' ? 'border-emerald-200/90 text-emerald-800' : 'border-zinc-200/90 text-zinc-600';

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (locked || event.button !== 0 || dragCleanup.current) return;
    event.preventDefault();
    event.stopPropagation();
    const { pointerId, clientY } = event;
    const startOffset = routeOffsetY ?? 0;
    let lastOffset = startOffset;
    let previewed = false;

    // The portal label moves with the edge, so track the pointer even when it leaves the pill.
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const delta = (event.clientY - clientY) / Math.max(getZoom(), 0.1);
      const offset = Math.max(-WORKFLOW_ROUTE_OFFSET_LIMIT, Math.min(WORKFLOW_ROUTE_OFFSET_LIMIT, Math.round(startOffset + delta)));
      if (offset === lastOffset) return;
      lastOffset = offset;
      previewed = true;
      onRouteOffsetChange(id, offset, false);
    };
    const finish = () => {
      cleanup();
      if (previewed) onRouteOffsetChange(id, lastOffset, true);
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId === pointerId) finish();
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', finish);
      dragCleanup.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', finish);
    dragCleanup.current = cleanup;
  };

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={22}
        style={{ stroke: color, strokeWidth: selected ? 2.75 : 2, strokeDasharray: isBackEdge ? '6 4' : undefined }} />
      {(labelText || isBackEdge || selected || isDetour || dragCleanup.current) && (
        <EdgeLabelRenderer>
          <div data-workflow-edge-label={id} style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            className={`nodrag nopan pointer-events-auto absolute top-0 left-0 inline-flex select-none items-center gap-1 rounded-full border bg-white/95 px-2.5 py-0.5 text-[11px] font-medium shadow-[0_1px_4px_rgba(15,23,42,0.08)] backdrop-blur-xs transition-colors ${tint} ${locked ? '' : 'touch-none cursor-ns-resize hover:bg-zinc-50'}`}
            title={locked ? labelText : t('workflow.edge.resizeHint')}
            onPointerDown={startDrag} onDoubleClick={event => {
              if (locked) return;
              event.stopPropagation();
              onResetRouteOffset(id);
            }}>
            {!locked && <GripHorizontal size={12} aria-hidden="true" />}
            {labelText}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
