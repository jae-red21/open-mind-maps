import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EdgeDoc, NodeDoc, StrokeDoc } from '../types';
import { NODE_COLORS } from '../types';
import { EyeIcon, FitIcon, LinkIcon, MinusIcon, PenIcon, PlusIcon, TrashIcon, XIcon } from './icons';

interface Props {
  focusNode?: { id: string; nonce: number } | null;
  nodes: NodeDoc[];
  edges: EdgeDoc[];
  strokes: StrokeDoc[];
  onAddNode: (x: number, y: number) => void;
  onUpdateNode: (node: NodeDoc) => void;
  onDeleteNode: (id: string) => void;
  onAddEdge: (from: string, to: string) => void;
  onDeleteEdge: (id: string) => void;
  onAddStroke: (points: { x: number; y: number }[]) => void;
  onClearStrokes: () => void;
  onOpenNote: (node: NodeDoc) => void;
  onMakeCard: (node: NodeDoc) => void;
}

type Mode = 'move' | 'connect' | 'sketch';

const NODE_W = 176;
const LINE_UNITS = 21; // approx. characters per line; wide (CJK) chars count double
const charUnits = (ch: string) =>
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]/.test(ch) ? 2 : 1;
const textUnits = (text: string) => [...text].reduce((sum, ch) => sum + charUnits(ch), 0);

export function wrapLabel(label: string): string[] {
  const text = label.trim();
  if (!text) return [''];
  // Tokenize into words, but split spaceless runs (e.g. Chinese) per character
  // so long labels wrap instead of overflowing the node.
  const tokens: string[] = [];
  for (const word of text.split(/\s+/)) {
    if (textUnits(word) <= LINE_UNITS) tokens.push(word);
    else {
      let chunk = '';
      for (const ch of word) {
        if (textUnits(chunk + ch) > LINE_UNITS && chunk) {
          tokens.push(chunk);
          chunk = ch;
        } else chunk += ch;
      }
      if (chunk) tokens.push(chunk);
    }
  }
  const lines: string[] = [];
  let cur = '';
  for (const token of tokens) {
    const joined = cur ? `${cur} ${token}` : token;
    if (textUnits(joined) > LINE_UNITS && cur) {
      lines.push(cur);
      cur = token;
      if (lines.length === 3) break;
    } else cur = joined;
  }
  if (cur && lines.length < 3) lines.push(cur);
  const shown = lines.join(' ').replace(/\s/g, '');
  if (shown.length < text.replace(/\s/g, '').length && lines.length === 3) {
    let last = lines[2];
    while (textUnits(last) > LINE_UNITS - 1) last = last.slice(0, -1);
    lines[2] = last + '…';
  }
  return lines.slice(0, 3);
}
const nodeH = (label: string) => 46 + (wrapLabel(label).length - 1) * 19;

export default function MapCanvas(props: Props) {
  const { nodes, edges, strokes } = props;
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState({ tx: 0, ty: 0, k: 1 });
  const [mode, setMode] = useState<Mode>('move');
  const [recall, setRecall] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [draftStroke, setDraftStroke] = useState<{ x: number; y: number }[]>([]);
  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null);

  const dragRef = useRef<{
    kind: 'pan' | 'node' | 'sketch' | 'pinch';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; k: number } | null>(null);

  const effectiveNodes = useMemo(
    () =>
      dragPos
        ? nodes.map((n) => (n.id === dragPos.id ? { ...n, x: dragPos.x, y: dragPos.y } : n))
        : nodes,
    [nodes, dragPos],
  );
  const nodeById = useMemo(() => new Map(effectiveNodes.map((n) => [n.id, n])), [effectiveNodes]);
  const selected = selectedId ? nodeById.get(selectedId) : undefined;

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - view.tx) / view.k,
        y: (clientY - rect.top - view.ty) / view.k,
      };
    },
    [view],
  );

  const fit = useCallback(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || nodes.length === 0) {
      setView({ tx: (rect?.width ?? 600) / 2, ty: (rect?.height ?? 400) / 2, k: 1 });
      return;
    }
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const minX = Math.min(...xs) - NODE_W / 2 - 40;
    const maxX = Math.max(...xs) + NODE_W / 2 + 40;
    const minY = Math.min(...ys) - 80;
    const maxY = Math.max(...ys) + 80;
    const k = Math.min(1.2, Math.max(0.25, Math.min(rect.width / (maxX - minX), rect.height / (maxY - minY))));
    setView({
      k,
      tx: rect.width / 2 - ((minX + maxX) / 2) * k,
      ty: rect.height / 2 - ((minY + maxY) / 2) * k,
    });
  }, [nodes]);

  // Center on first mount / when switching maps (nodes identity changes wholesale).
  const mapKey = nodes[0]?.mapId ?? 'empty';
  const fittedFor = useRef<string>('');
  useEffect(() => {
    if (fittedFor.current !== mapKey) {
      fittedFor.current = mapKey;
      const t = setTimeout(fit, 30);
      return () => clearTimeout(t);
    }
  }, [mapKey, fit]);

  const focusNonce = props.focusNode?.nonce;
  useEffect(() => {
    if (!props.focusNode) return;
    const node = nodes.find((n) => n.id === props.focusNode?.id);
    const rect = svgRef.current?.getBoundingClientRect();
    if (!node || !rect) return;
    setSelectedId(node.id);
    setView((v) => ({
      ...v,
      tx: rect.width / 2 - node.x * v.k,
      ty: rect.height / 2 - node.y * v.k,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce]);

  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    const px = cx ?? (rect ? rect.width / 2 : 0);
    const py = cy ?? (rect ? rect.height / 2 : 0);
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.2, v.k * factor));
      const scale = k / v.k;
      return { k, tx: px - (px - v.tx) * scale, ty: py - (py - v.ty) * scale };
    });
  };

  const onWheel = (e: React.WheelEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    zoomBy(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - rect.left, e.clientY - rect.top);
  };

  const onPointerDown = (e: React.PointerEvent, node?: NodeDoc) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
      dragRef.current = { kind: 'pinch', startX: e.clientX, startY: e.clientY, origX: view.tx, origY: view.ty, moved: true };
      return;
    }
    if (node) {
      if (mode === 'connect') {
        if (!connectFrom) setConnectFrom(node.id);
        else if (connectFrom !== node.id) {
          props.onAddEdge(connectFrom, node.id);
          setConnectFrom(null);
        }
        setSelectedId(node.id);
        return;
      }
      setSelectedId(node.id);
      setSelectedEdgeId(null);
      if (recall && !revealed.has(node.id)) {
        setRevealed((s) => new Set(s).add(node.id));
      }
      dragRef.current = {
        kind: 'node',
        nodeId: node.id,
        startX: e.clientX,
        startY: e.clientY,
        origX: node.x,
        origY: node.y,
        moved: false,
      };
    } else if (mode === 'sketch') {
      const p = toWorld(e.clientX, e.clientY);
      setDraftStroke([p]);
      dragRef.current = { kind: 'sketch', startX: e.clientX, startY: e.clientY, origX: 0, origY: 0, moved: true };
    } else {
      setSelectedId(null);
      setSelectedEdgeId(null);
      dragRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origX: view.tx,
        origY: view.ty,
        moved: false,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pinch' && pointersRef.current.size === 2 && pinchRef.current) {
      const [a, b] = [...pointersRef.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist > 0) {
        const rect = svgRef.current?.getBoundingClientRect();
        const cx = (a.x + b.x) / 2 - (rect?.left ?? 0);
        const cy = (a.y + b.y) / 2 - (rect?.top ?? 0);
        const targetK = Math.min(2.5, Math.max(0.2, pinchRef.current.k * (dist / pinchRef.current.dist)));
        setView((v) => {
          const scale = targetK / v.k;
          return { k: targetK, tx: cx - (cx - v.tx) * scale, ty: cy - (cy - v.ty) * scale };
        });
      }
      return;
    }
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.kind === 'pan') {
      setView((v) => ({ ...v, tx: drag.origX + dx, ty: drag.origY + dy }));
    } else if (drag.kind === 'node' && drag.nodeId && drag.moved) {
      // Local-only during the drag; persisted once on release.
      setDragPos({
        id: drag.nodeId,
        x: drag.origX + dx / view.k,
        y: drag.origY + dy / view.k,
      });
    } else if (drag.kind === 'sketch') {
      const p = toWorld(e.clientX, e.clientY);
      setDraftStroke((s) => [...s, p]);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    const drag = dragRef.current;
    if (drag?.kind === 'sketch' && draftStroke.length > 1) {
      props.onAddStroke(draftStroke);
    }
    if (drag?.kind === 'node' && drag.moved && dragPos && dragPos.id === drag.nodeId) {
      const node = nodes.find((n) => n.id === drag.nodeId);
      if (node) props.onUpdateNode({ ...node, x: dragPos.x, y: dragPos.y });
    }
    setDragPos(null);
    setDraftStroke([]);
    dragRef.current = null;
    pinchRef.current = null;
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (mode !== 'move') return;
    const p = toWorld(e.clientX, e.clientY);
    props.onAddNode(p.x, p.y);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        props.onDeleteNode(selectedId);
        setSelectedId(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEdgeId) {
        props.onDeleteEdge(selectedEdgeId);
        setSelectedEdgeId(null);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
        setSelectedEdgeId(null);
        setConnectFrom(null);
        setMode('move');
        setRecall(false);
      } else if (e.key === '+' || e.key === '=') zoomBy(1.15);
      else if (e.key === '-') zoomBy(0.87);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selectedEdgeId, view]);

  const groups = useMemo(() => {
    const byGroup = new Map<string, NodeDoc[]>();
    for (const n of effectiveNodes) {
      if (!n.group) continue;
      byGroup.set(n.group, [...(byGroup.get(n.group) ?? []), n]);
    }
    return [...byGroup.entries()].filter(([, members]) => members.length > 1);
  }, [effectiveNodes]);

  const addNodeAtCenter = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    const p = toWorld(
      (rect?.left ?? 0) + (rect?.width ?? 600) / 2 + (Math.random() * 80 - 40),
      (rect?.top ?? 0) + (rect?.height ?? 400) / 2 + (Math.random() * 80 - 40),
    );
    props.onAddNode(p.x, p.y);
  };

  const hint =
    mode === 'connect'
      ? connectFrom
        ? 'Tap the node to connect to'
        : 'Tap the first node, then the second'
      : mode === 'sketch'
        ? 'Draw on the map'
        : recall
          ? 'Say each label from memory, then tap to check'
          : nodes.length === 0
            ? 'Double-tap anywhere to add your first node'
            : null;

  return (
    <div
      className="canvas-wrap"
      style={{
        backgroundPosition: `${view.tx}px ${view.ty}px`,
        backgroundSize: `${24 * view.k}px ${24 * view.k}px`,
      }}
    >
      <div className="canvas-toolbar" role="toolbar" aria-label="Map tools">
        <button type="button" className="tool-btn primary-tool" onClick={addNodeAtCenter}>
          <PlusIcon size={15} /> Node
        </button>
        <span className="toolbar-sep" />
        <button
          type="button"
          className={mode === 'connect' ? 'tool-btn active' : 'tool-btn'}
          onClick={() => { setMode(mode === 'connect' ? 'move' : 'connect'); setConnectFrom(null); }}
          aria-pressed={mode === 'connect'}
          title="Connect two nodes"
        >
          <LinkIcon size={15} /> <span className="tool-label">Connect</span>
        </button>
        <button
          type="button"
          className={mode === 'sketch' ? 'tool-btn active' : 'tool-btn'}
          onClick={() => setMode(mode === 'sketch' ? 'move' : 'sketch')}
          aria-pressed={mode === 'sketch'}
          title="Sketch on the map"
        >
          <PenIcon size={15} /> <span className="tool-label">Sketch</span>
        </button>
        <button
          type="button"
          className={recall ? 'tool-btn active' : 'tool-btn'}
          onClick={() => { setRecall(!recall); setRevealed(new Set()); }}
          aria-pressed={recall}
          title="Hide labels and recall them from memory"
        >
          <EyeIcon size={15} /> <span className="tool-label">Recall</span>
        </button>
        {strokes.length > 0 && (
          <button type="button" className="tool-btn" onClick={props.onClearStrokes} title="Clear sketch">
            <TrashIcon size={15} /> <span className="tool-label">Sketch</span>
          </button>
        )}
      </div>

      <div className="zoom-controls" role="group" aria-label="Zoom">
        <button type="button" onClick={() => zoomBy(1.2)} aria-label="Zoom in">
          <PlusIcon size={15} />
        </button>
        <button type="button" className="zoom-level" onClick={fit} title="Fit map to screen">
          {Math.round(view.k * 100)}%
        </button>
        <button type="button" onClick={() => zoomBy(0.83)} aria-label="Zoom out">
          <MinusIcon size={15} />
        </button>
        <button type="button" onClick={fit} aria-label="Fit map to screen">
          <FitIcon size={15} />
        </button>
      </div>

      {hint && <p className="canvas-hint">{hint}</p>}

      <svg
        ref={svgRef}
        className="canvas"
        role="application"
        aria-label="Mind map canvas. Drag to pan, scroll or pinch to zoom, double-click to add a node."
        onWheel={onWheel}
        onPointerDown={(e) => onPointerDown(e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="edge-arrow" />
          </marker>
        </defs>
        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
          {groups.map(([name, members]) => {
            const minX = Math.min(...members.map((n) => n.x)) - NODE_W / 2 - 22;
            const maxX = Math.max(...members.map((n) => n.x)) + NODE_W / 2 + 22;
            const minY = Math.min(...members.map((n) => n.y)) - 58;
            const maxY = Math.max(...members.map((n) => n.y)) + 58;
            return (
              <g key={name} className="group-box">
                <rect x={minX} y={minY} width={maxX - minX} height={maxY - minY} rx={24} />
                <text x={minX + 16} y={minY + 24}>{name}</text>
              </g>
            );
          })}

          {strokes.map((s) => (
            <polyline
              key={s.id}
              points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.75}
            />
          ))}
          {draftStroke.length > 1 && (
            <polyline
              points={draftStroke.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="#475569"
              strokeWidth={3}
              strokeLinecap="round"
              opacity={0.75}
            />
          )}

          {edges.map((edge) => {
            const a = nodeById.get(edge.from);
            const b = nodeById.get(edge.to);
            if (!a || !b) return null;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const trim = Math.min(NODE_W / 2, len / 2);
            const x1 = a.x + (dx / len) * trim;
            const y1 = a.y + (dy / len) * (nodeH(a.label) / 2);
            const x2 = b.x - (dx / len) * trim;
            const y2 = b.y - (dy / len) * (nodeH(b.label) / 2);
            return (
              <g key={edge.id}>
                <line
                  x1={x1} y1={y1} x2={x2} y2={y2}
                  className={`edge-hit ${selectedEdgeId === edge.id ? 'selected' : ''}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedEdgeId(edge.id);
                    setSelectedId(null);
                  }}
                />
                <line x1={x1} y1={y1} x2={x2} y2={y2} className="edge" markerEnd="url(#arrow)" />
                {edge.label && (
                  <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} className="edge-label" textAnchor="middle">
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {effectiveNodes.map((node) => {
            const h = nodeH(node.label);
            const hidden = recall && !revealed.has(node.id);
            const lines = wrapLabel(node.label || 'Untitled');
            return (
              <g
                key={node.id}
                transform={`translate(${node.x - NODE_W / 2} ${node.y - h / 2})`}
                className={`node ${selectedId === node.id ? 'selected' : ''} ${connectFrom === node.id ? 'connect-from' : ''}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onPointerDown(e, node);
                }}
                role="button"
                aria-label={`Node: ${node.label}`}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setSelectedId(node.id);
                }}
              >
                {selectedId === node.id && (
                  <rect x={-3.5} y={-3.5} width={NODE_W + 7} height={h + 7} rx={17} className="node-ring" />
                )}
                <rect width={NODE_W} height={h} rx={14} className="node-box" />
                <circle cx={16} cy={h / 2} r={4} fill={node.color} />
                {hidden ? (
                  <text x={NODE_W / 2} y={h / 2 + 6} textAnchor="middle" className="node-hidden">?</text>
                ) : (
                  lines.map((line, i) => (
                    <text
                      key={i}
                      x={NODE_W / 2 + 8}
                      y={h / 2 + (i - (lines.length - 1) / 2) * 18 + 6}
                      textAnchor="middle"
                      className="node-label"
                    >
                      {line}
                    </text>
                  ))
                )}
                {node.group && !hidden && (
                  <text x={NODE_W - 10} y={16} textAnchor="end" className="node-group">{node.group}</text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {selectedEdgeId && (
        <div className="inspector edge-inspector">
          <span className="inspector-title">Connection</span>
          <button
            type="button"
            className="text-btn danger-text"
            onClick={() => { props.onDeleteEdge(selectedEdgeId); setSelectedEdgeId(null); }}
          >
            Delete
          </button>
          <button
            type="button"
            className="icon-btn subtle"
            onClick={() => setSelectedEdgeId(null)}
            aria-label="Close"
          >
            <XIcon size={15} />
          </button>
        </div>
      )}

      {selected && (
        <div className="inspector" aria-label="Selected node editor">
          <input
            aria-label="Node label"
            value={selected.label}
            onChange={(e) => props.onUpdateNode({ ...selected, label: e.target.value })}
            placeholder="Node label"
          />
          <input
            aria-label="Group name (optional)"
            value={selected.group ?? ''}
            onChange={(e) => props.onUpdateNode({ ...selected, group: e.target.value || undefined })}
            placeholder="Group (optional)"
            className="group-input"
          />
          <div className="swatches" role="group" aria-label="Node color">
            {NODE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                className={selected.color === c ? 'swatch selected' : 'swatch'}
                style={{ background: c }}
                onClick={() => props.onUpdateNode({ ...selected, color: c })}
              />
            ))}
          </div>
          <div className="panel-actions">
            <button type="button" className="text-btn" onClick={() => props.onOpenNote(selected)}>Note</button>
            <button type="button" className="text-btn" onClick={() => props.onMakeCard(selected)}>＋ Card</button>
            <button
              type="button"
              className="icon-btn subtle danger-hover"
              onClick={() => { props.onDeleteNode(selected.id); setSelectedId(null); }}
              aria-label="Delete node"
              title="Delete node"
            >
              <TrashIcon size={16} />
            </button>
            <button
              type="button"
              className="icon-btn subtle"
              onClick={() => setSelectedId(null)}
              aria-label="Close editor"
            >
              <XIcon size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
