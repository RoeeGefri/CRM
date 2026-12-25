import { useMemo } from 'react';
import { Background, Controls, MarkerType, Position, ReactFlow, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { FlowFull } from '../types';
import { useGraphNodes } from './graphNodes';

// Read-only picture of a flow: states as boxes, transitions as arrows. Columns go right to left
// by distance from a start state. highlight = the current state of an event.
export default function FlowGraph({ flow, highlight, height = 320 }: { flow: FlowFull; highlight?: number; height?: number }) {
  const { nodes: computed, edges } = useMemo(() => {
    const level = new Map<number, number>();
    const queue: number[] = [];
    for (const s of flow.states) if (s.is_start) {
      level.set(s.id, 0);
      queue.push(s.id);
    }
    while (queue.length) {
      const cur = queue.shift()!;
      for (const t of flow.transitions) {
        if (t.from_state_id === cur && !level.has(t.to_state_id)) {
          level.set(t.to_state_id, level.get(cur)! + 1);
          queue.push(t.to_state_id);
        }
      }
    }
    const maxLevel = Math.max(0, ...level.values());
    for (const s of flow.states) if (!level.has(s.id)) level.set(s.id, maxLevel + 1);
    const perLevel = new Map<number, number>();
    const nodes: Node[] = flow.states.map((s) => {
      const l = level.get(s.id)!;
      const row = perLevel.get(l) ?? 0;
      perLevel.set(l, row + 1);
      const color = s.id === highlight ? '#2f5bea' : s.is_start ? '#2e7d32' : s.is_end ? '#6b7280' : '#1d2330';
      return {
        id: String(s.id),
        position: { x: -l * 200, y: row * 90 },
        data: { label: `${s.name}${s.is_start ? ' ▶' : ''}${s.is_end ? ' ■' : ''}` },
        style: {
          border: `2px solid ${color}`,
          background: s.id === highlight ? '#eaf0ff' : '#fff',
          borderRadius: 8,
          width: 140,
          fontWeight: s.id === highlight ? 700 : 400,
        },
        sourcePosition: Position.Left,
        targetPosition: Position.Right,
        draggable: true,
        connectable: false,
      };
    });
    const edges: Edge[] = flow.transitions.map((t) => ({
      id: String(t.id),
      source: String(t.from_state_id),
      target: String(t.to_state_id),
      markerEnd: { type: MarkerType.ArrowClosed },
    }));
    return { nodes, edges };
  }, [flow, highlight]);
  const { nodes, onNodesChange } = useGraphNodes(computed);

  return (
    <div style={{ height, background: '#fff', border: '1px solid var(--line)', borderRadius: 10 }} dir="ltr">
      <ReactFlow nodes={nodes} onNodesChange={onNodesChange} edges={edges} fitView nodesConnectable={false} proOptions={{ hideAttribution: true }}>
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
