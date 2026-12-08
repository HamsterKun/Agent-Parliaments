import { WORKFLOW_COLUMN_STEP, WORKFLOW_ROW_STEP, type WorkflowEdge, type WorkflowNode } from '@shared/workflow';

export function autoLayoutNodes(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  const outgoing = new Map<string, string[]>();
  const ids = new Set(nodes.map(node => node.id));
  for (const edge of edges) {
    if (!ids.has(edge.target)) continue;
    const targets = outgoing.get(edge.source) ?? [];
    targets.push(edge.target);
    outgoing.set(edge.source, targets);
  }
  const columns = new Map<string, number>();
  const rows = new Map<number, number>();
  const start = nodes.find(node => node.type === 'start');
  const queue = start ? [start.id] : [];
  if (start) columns.set(start.id, 0);
  for (const id of queue) {
    for (const target of outgoing.get(id) ?? []) {
      if (columns.has(target)) continue;
      columns.set(target, columns.get(id)! + 1);
      queue.push(target);
    }
  }
  const orphanColumn = Math.max(-1, ...columns.values()) + 1;
  return nodes.map(node => {
    const column = columns.get(node.id) ?? orphanColumn;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    return { ...node, position: { x: column * WORKFLOW_COLUMN_STEP, y: row * WORKFLOW_ROW_STEP } };
  });
}
