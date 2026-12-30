'use client';

import '@xyflow/react/dist/style.css';
import { Background, type Connection, Handle, type NodeProps, type OnEdgesChange, type OnNodesChange, Position, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { Boxes, Clock, Filter, GitBranch, Layers, type LucideIcon, Maximize2, Minus, Play, Plus, Repeat, Shuffle, Webhook, Zap } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useMemo } from 'react';
import type { FlowNode, NodeType } from '@shared/flows';
import { cn } from '@/lib/utils';
import { useWords } from '../kit';
import { branchesOf, circles, NODES, RESULT, type StepEdge, type StepNode, toolName, TRIGGER_KINDS } from './flow';

const ICONS: Record<NodeType, LucideIcon> = { trigger: Play, action: Boxes, router: GitBranch, filter: Filter, transform: Shuffle, iterator: Repeat, aggregator: Layers };
const STARTS: Record<string, LucideIcon> = { scheduled: Clock, webhook: Webhook, event: Zap };
const RINGS: Record<string, string> = { executed: 'border-success', read: 'border-success', passed: 'border-success', simulated: 'border-info', waiting: 'border-info', filtered: 'border-warning', failed: 'border-error', refused: 'border-error' };

export function StepIcon({ node, size = 16 }: { node: FlowNode; size?: number }) {
    const Icon = (node.type === 'trigger' && STARTS[String(node.config?.trigger_type)]) || ICONS[node.type];
    return <Icon size={size} aria-hidden />;
}

/** The name of a step, and what kind it is. */
export function useNames() {
    const { say, label, lang, tr } = useWords();
    const kind = (node: FlowNode) => say(NODES[node.type].name);
    return {
        kind,
        title: (node: FlowNode) => (node.type === 'action' ? (node.tool ? toolName(node.tool, lang === 'ar') : tr('Choose an action', 'اختر إجراءً')) : kind(node)),
        about: (node: FlowNode) => (node.type === 'trigger' ? label(TRIGGER_KINDS, node.config?.trigger_type ?? 'manual') : node.type === 'router' ? tr(`${branchesOf(node).length} branches`, `عدد الفروع ${branchesOf(node).length}`) : node.key),
    };
}

const DOT = '!size-2.5 !border-2 !border-card !bg-carbon-500';

/** One look for every step; the shape of the flow says the rest. */
function Step({ data: { node, status }, selected }: NodeProps<StepNode>) {
    const { title, about } = useNames();
    const { label } = useWords();
    return (
        <div className={cn('flex w-52 items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-start shadow-card', (status && RINGS[status]) || 'border-carbon-200', status === 'skipped' && 'opacity-60', selected && 'ring-2 ring-carbon-900/70')}>
            {node.type !== 'trigger' && <Handle type="target" position={Position.Left} className={DOT} />}
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-carbon-100 text-carbon-700"><StepIcon node={node} /></span>
            <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-xs font-semibold text-carbon-900">{title(node)}</span>
                <span className="block truncate text-[11px] text-carbon-500">{status ? label(RESULT, status) : about(node)}</span>
            </span>
            {node.type === 'router'
                ? branchesOf(node).map((b, i, all) => <Handle key={b.id} id={b.id} type="source" position={Position.Right} title={b.label} className={DOT} style={{ top: `${((i + 1) / (all.length + 1)) * 100}%` }} />)
                : <Handle type="source" position={Position.Right} className={DOT} />}
        </div>
    );
}
const nodeTypes = { step: Step };

/** Where a new step goes: the middle of what is on the screen. */
export type Place = () => { x: number; y: number };

function Tools({ label, place, children }: { label: string; place: RefObject<Place | null>; children: ReactNode }) {
    const rf = useReactFlow();
    const { tr } = useWords();
    useEffect(() => {
        place.current = () => {
            const box = document.querySelector('[data-flow-board]')?.getBoundingClientRect();
            return rf.screenToFlowPosition({ x: box ? box.left + box.width / 2 : 300, y: box ? box.top + box.height / 2 : 300 });
        };
        return () => { place.current = null; };
    }, [place, rf]);
    const button = 'flex size-8 items-center justify-center rounded-lg text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900';
    const all: [string, LucideIcon, () => unknown][] = [[tr('Show all', 'عرض الكل'), Maximize2, () => rf.fitView(FIT)], [tr('Zoom in', 'تكبير'), Plus, () => rf.zoomIn()], [tr('Zoom out', 'تصغير'), Minus, () => rf.zoomOut()]];
    return (
        <div role="toolbar" aria-label={label} className="absolute left-3 top-3 z-10 flex flex-col gap-0.5 rounded-xl border border-carbon-200 bg-card p-1 shadow-card">
            {all.map(([name, Icon, go]) => <button key={name} type="button" title={name} aria-label={name} className={button} onClick={() => void go()}><Icon size={15} /></button>)}
            {children}
        </div>
    );
}

/** The tools lie over the left side, so no step is put under them. */
const FIT = { padding: { left: '64px', right: '24px', top: '24px', bottom: '24px' }, maxZoom: 1 } as const;

export type BoardProps = {
    nodes: StepNode[]; edges: StepEdge[]; selected: string | null; line: string | null; onSelect: (key: string | null, line: string | null) => void;
    onNodesChange: OnNodesChange<StepNode>; onEdgesChange: OnEdgesChange<StepEdge>; onConnect: (c: Connection) => void; onAdd: (type: NodeType) => void;
    /** Changes when the whole drawing is another one, so that all of it is shown. */
    turn: number;
    place: RefObject<Place | null>;
};

function Drawing({ nodes, edges, selected, line, onSelect, onNodesChange, onEdgesChange, onConnect, onAdd, turn, place }: BoardProps) {
    const { tr, say } = useWords();
    const rf = useReactFlow();
    useEffect(() => {
        if (!turn) return;
        const wait = setTimeout(() => void rf.fitView(FIT), 80);
        return () => clearTimeout(wait);
    }, [turn, rf]);
    const shown = useMemo(() => edges.map((e): StepEdge => {
        const on = e.id === line;
        const color = `rgb(var(--carbon-${on ? 900 : 400}))`;
        return { ...e, selected: on, animated: Boolean(e.data?.taken), label: e.data?.condition ? tr('if', 'إذا') : undefined, style: { stroke: e.data?.taken ? '#16A34A' : color, strokeWidth: on ? 2.5 : 1.75 }, labelStyle: { fill: 'rgb(var(--carbon-800))', fontSize: 11 }, labelBgStyle: { fill: 'rgb(var(--carbon-100))' } };
    }), [edges, line]); // eslint-disable-line react-hooks/exhaustive-deps
    // The keyboard picks a step too, and that comes only as a change.
    const moved: OnNodesChange<StepNode> = (changes) => {
        for (const c of changes) if (c.type === 'select' && c.selected) onSelect(c.id, null);
        onNodesChange(changes);
    };
    const rewired: OnEdgesChange<StepEdge> = (changes) => {
        for (const c of changes) if (c.type === 'select' && c.selected) onSelect(null, c.id);
        onEdgesChange(changes);
    };
    const picked = useMemo(() => nodes.map((n) => (Boolean(n.selected) === (n.id === selected) ? n : { ...n, selected: n.id === selected })), [nodes, selected]);
    return (
        <>
            <ReactFlow<StepNode, StepEdge>
                nodes={picked} edges={shown} nodeTypes={nodeTypes} onNodesChange={moved} onEdgesChange={rewired} onConnect={onConnect} isValidConnection={(c) => !circles(c.source, c.target, edges)}
                onNodeClick={(_, n) => onSelect(n.id, null)} onEdgeClick={(_, e) => onSelect(null, e.id)} onPaneClick={() => onSelect(null, null)} fitView fitViewOptions={FIT} minZoom={0.2} maxZoom={1.75} preventScrolling={false} zoomOnScroll={false} proOptions={{ hideAttribution: true }}
            >
                <Background gap={18} size={1} color="rgb(var(--carbon-300))" />
            </ReactFlow>
            <Tools label={tr('Tools of the drawing', 'أدوات الرسم')} place={place}>
                <span className="mx-1 my-0.5 border-t border-carbon-200" />
                {(['router', 'filter', 'transform', 'iterator', 'aggregator'] as const).map((type) => {
                    const Icon = ICONS[type];
                    const name = `${tr('Add', 'إضافة')}: ${say(NODES[type].name)}`;
                    return <button key={type} type="button" title={name} aria-label={name} className="flex size-8 items-center justify-center rounded-lg text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900" onClick={() => onAdd(type)}><Icon size={15} /></button>;
                })}
            </Tools>
        </>
    );
}

/** Drawn from left to right in both languages, as numbers and code are. */
export default function FlowBoard(props: BoardProps) {
    return <div dir="ltr" data-flow-board className="relative h-[65vh] min-h-[26rem] overflow-hidden rounded-2xl border border-carbon-200 bg-carbon-50"><ReactFlowProvider><Drawing {...props} /></ReactFlowProvider></div>;
}
