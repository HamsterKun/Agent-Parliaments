export interface NodeRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AlignmentGuide {
  orientation: 'horizontal' | 'vertical';
  position: number;
  start: number;
  end: number;
}

export interface SnapAlignmentResult {
  x: number;
  y: number;
  snappedX: boolean;
  snappedY: boolean;
  guides: AlignmentGuide[];
}

export const ALIGNMENT_SNAP_THRESHOLD = 8;

type Axis = 'x' | 'y';
type Anchor = 0 | 0.5 | 1;

interface AlignmentCandidate {
  anchor: Anchor;
  position: number;
  distance: number;
}

function axisSize(axis: Axis) {
  return axis === 'x' ? 'width' : 'height';
}

function nearestAlignment(
  dragging: NodeRect, others: NodeRect[], axis: Axis, anchors: Anchor[], tieDistance: number, threshold: number,
): AlignmentCandidate | undefined {
  const size = axisSize(axis);
  const candidates: AlignmentCandidate[] = [];
  for (const anchor of anchors) {
    const from = dragging[axis] + dragging[size] * anchor;
    let closest: AlignmentCandidate | undefined;
    for (const other of others) {
      const position = other[axis] + other[size] * anchor;
      const distance = Math.abs(position - from);
      if (distance <= threshold && (!closest || distance < closest.distance)) {
        closest = { anchor, position, distance };
      }
    }
    if (closest) candidates.push(closest);
  }
  const closestDistance = Math.min(...candidates.map(candidate => candidate.distance));
  return candidates.find(candidate => candidate.distance <= closestDistance + tieDistance);
}

function buildGuide(dragging: NodeRect, others: NodeRect[], axis: Axis, candidate: AlignmentCandidate): AlignmentGuide {
  const along = axis === 'x' ? 'y' : 'x';
  const spanSize = axisSize(along);
  const size = axisSize(axis);
  const aligned = others.filter(node => Math.abs(node[axis] + node[size] * candidate.anchor - candidate.position) <= 0.5);
  return {
    orientation: axis === 'x' ? 'vertical' : 'horizontal',
    position: candidate.position,
    start: Math.min(dragging[along], ...aligned.map(node => node[along])) - 24,
    end: Math.max(dragging[along] + dragging[spanSize], ...aligned.map(node => node[along] + node[spanSize])) + 24,
  };
}

export function computeNodeSnapAlignment(
  dragging: NodeRect, others: NodeRect[], threshold = ALIGNMENT_SNAP_THRESHOLD,
): SnapAlignmentResult {
  const neighbors = others.filter(node => node.id !== dragging.id);
  const horizontal = nearestAlignment(dragging, neighbors, 'y', [0.5, 0, 1], 1.5, threshold);
  const vertical = nearestAlignment(dragging, neighbors, 'x', [0, 0.5, 1], 0, threshold);
  const x = vertical ? Math.round(vertical.position - dragging.width * vertical.anchor) : dragging.x;
  const y = horizontal ? Math.round(horizontal.position - dragging.height * horizontal.anchor) : dragging.y;
  const snapped = { ...dragging, x, y };
  const guides: AlignmentGuide[] = [];
  if (horizontal) guides.push(buildGuide(snapped, neighbors, 'y', horizontal));
  if (vertical) guides.push(buildGuide(snapped, neighbors, 'x', vertical));
  return { x, y, snappedX: Boolean(vertical), snappedY: Boolean(horizontal), guides };
}
