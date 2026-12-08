interface Point {
  x: number;
  y: number;
}

interface WorkflowEdgePathParams {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  isBackEdge: boolean;
  routeOffsetY?: number;
  backEdgeLane?: number;
}

function buildRoundedOrthogonalPath(points: Point[], radius: number): string {
  const vertices = points.filter((point, index) =>
    index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y);
  const first = vertices[0];
  const last = vertices[vertices.length - 1];
  const path = [`M ${first.x} ${first.y}`];
  for (let index = 1; index < vertices.length - 1; index++) {
    const previous = vertices[index - 1];
    const corner = vertices[index];
    const next = vertices[index + 1];
    const incoming = { x: corner.x - previous.x, y: corner.y - previous.y };
    const outgoing = { x: next.x - corner.x, y: next.y - corner.y };
    if (incoming.x * outgoing.y === incoming.y * outgoing.x) {
      path.push(`L ${corner.x} ${corner.y}`);
      continue;
    }
    const inset = Math.min(radius, Math.hypot(incoming.x, incoming.y) / 2, Math.hypot(outgoing.x, outgoing.y) / 2);
    path.push(
      `L ${corner.x - Math.sign(incoming.x) * inset} ${corner.y - Math.sign(incoming.y) * inset}`,
      `Q ${corner.x} ${corner.y} ${corner.x + Math.sign(outgoing.x) * inset} ${corner.y + Math.sign(outgoing.y) * inset}`,
    );
  }
  return [...path, `L ${last.x} ${last.y}`].join(' ');
}

export function buildWorkflowEdgePath({
  sourceX, sourceY, targetX, targetY, isBackEdge, routeOffsetY = 0, backEdgeLane = 0,
}: WorkflowEdgePathParams) {
  const gap = targetX - sourceX;
  const goesBack = isBackEdge || gap <= 4;
  const middleX = (sourceX + targetX) / 2;
  const middleY = (sourceY + targetY) / 2;
  const defaultLaneY = goesBack ? Math.max(sourceY, targetY) + 104 + backEdgeLane * 28 : middleY;

  if (!goesBack && Math.abs(routeOffsetY) < 4) {
    const dy = Math.abs(targetY - sourceY);
    const path = dy <= 1.5
      ? `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`
      : buildRoundedOrthogonalPath([
        { x: sourceX, y: sourceY }, { x: middleX, y: sourceY },
        { x: middleX, y: targetY }, { x: targetX, y: targetY },
      ], Math.min(14, gap / 2, dy / 2));
    return { path, labelX: middleX, labelY: middleY, isDetour: false, defaultLaneY };
  }

  const stub = goesBack ? 28 : gap <= 24 ? gap / 4 : Math.min(24, Math.max(8, gap / 4));
  const exitX = sourceX + stub;
  const entryX = targetX - stub - (goesBack ? Math.min(backEdgeLane * 8, 16) : 0);
  const labelY = defaultLaneY + routeOffsetY;
  const path = buildRoundedOrthogonalPath([
    { x: sourceX, y: sourceY }, { x: exitX, y: sourceY }, { x: exitX, y: labelY },
    { x: entryX, y: labelY }, { x: entryX, y: targetY }, { x: targetX, y: targetY },
  ], goesBack ? 14 : 12);

  return { path, labelX: (exitX + entryX) / 2, labelY, isDetour: true, defaultLaneY };
}
