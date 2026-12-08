import { ViewportPortal } from '@xyflow/react';
import type { AlignmentGuide } from './alignment';

export function WorkflowAlignmentGuides({ guides }: { guides: AlignmentGuide[] }) {
  if (!guides.length) return null;

  return (
    <ViewportPortal>
      <svg aria-hidden="true" data-workflow-alignment-guides="" width={1} height={1}
        className="pointer-events-none absolute top-0 left-0 z-[1000] overflow-visible">
        {guides.map(({ orientation, position, start, end }) => {
          const horizontal = orientation === 'horizontal';
          const x1 = horizontal ? start : position;
          const y1 = horizontal ? position : start;
          const x2 = horizontal ? end : position;
          const y2 = horizontal ? position : end;
          return (
            <g key={orientation}>
              <line x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="#3B82F6" strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <circle cx={x1} cy={y1} r={2.5} fill="#3B82F6" />
              <circle cx={x2} cy={y2} r={2.5} fill="#3B82F6" />
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}
