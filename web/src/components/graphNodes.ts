import { useEffect } from 'react';
import { useNodesState, type Node } from '@xyflow/react';

// Nodes for <ReactFlow> that are computed from our data (new objects every time something changes).
// React Flow hides a node until it was measured and reports the size through onNodesChange, so the size must be
// kept and carried over to the new objects. Without that the graph sometimes stayed empty.
// deletable: false - our data decides which nodes exist, the Delete key works only on arrows.
export function useGraphNodes<N extends Node>(computed: N[]) {
  const [nodes, setNodes, onNodesChange] = useNodesState<N>([]);
  useEffect(() => {
    setNodes((prev) => {
      const sizes = new Map(prev.map((n) => [n.id, n.measured]));
      return computed.map((n) => ({ ...n, deletable: false, measured: sizes.get(n.id) }));
    });
  }, [computed]);
  return { nodes, onNodesChange };
}
