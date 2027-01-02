'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, Select } from '@components/Controls';
import { type Connection, useEdgesState, useNodesState } from '@xyflow/react';
import { History, List as ListIcon, Play, RotateCcw, Sparkles, Workflow } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FlowGraph, FlowNode, NodeResult, NodeType } from '@shared/flows';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Back, Badge, inputClass, Loading, type Row, useDialogs, useRun, useWords } from '../kit';
import { messageOf } from '../messages';
import FlowBoard, { type Place, StepIcon, useNames } from './board';
import { automations, type Board, type Branch, circles, errorOf, fromGraph, newEdge, NODES, nextKey, ordered, RESULT, RESULT_TONE, RUN, RUN_TONE, STARTED, type StepEdge, type StepNode, toGraph, tokensFor } from './flow';
import Inspector from './inspector';

const WIDE = '(min-width: 1024px)';
const START: Partial<Record<NodeType, Partial<FlowNode>>> = {
    action: { inputs: {} }, router: { config: { branches: [{ id: 'b1', label: '1' }, { id: 'b2', label: '2' }] } }, filter: { config: { condition: null } }, transform: { inputs: {} }, iterator: { config: { source: '', max: 1000 } }, aggregator: { config: { mode: 'array' } },
};
const going = (run: Row | null) => run !== null && ['queued', 'running'].includes(run.status);

/** The start holds how the flow begins, because that is where people look for it. */
function opened(flow: Row): { nodes: StepNode[]; edges: StepEdge[] } {
    const { nodes, edges } = fromGraph(flow.graph as FlowGraph | null);
    const config = { ...(flow.trigger_config ?? {}), trigger_type: flow.trigger_type ?? 'manual' };
    return { edges, nodes: nodes.map((n) => (n.data.node.type === 'trigger' ? { ...n, data: { node: { ...n.data.node, config } } } : n)) };
}

/** Draws one flow. `flow` has no id yet when it is a new one. */
export default function FlowEditor({ flow: given, onDone }: { flow: Row; onDone: () => void }) {
    const { tr, say, label, moment, lang } = useWords();
    const { title } = useNames();
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    const [board, setBoard] = useState<Board | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [flow, setFlow] = useState<Row>(given);
    const [first] = useState(() => opened(given));
    const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>(first.nodes);
    const [edges, setEdges, onEdgesChange] = useEdgesState<StepEdge>(first.edges);
    const [name, setName] = useState<string>(given.name ?? '');
    const [test, setTest] = useState<boolean>(given.is_test_mode !== false);
    const [signed, setSigned] = useState(Boolean(given.webhook_require_signature));
    const [chosen, setChosen] = useState<string | null>(null);
    const [line, setLine] = useState<string | null>(null);
    const [wish, setWish] = useState('');
    const [last, setLast] = useState<Row | null>(given.recent_runs?.[0] ?? null);
    const [turn, setTurn] = useState(0);
    // Pulling lines with a finger on a small screen is hard, so the list comes first there.
    const [drawing, setDrawing] = useState(() => window.matchMedia(WIDE).matches);
    const place = useRef<Place | null>(null);
    const live = useRef(true);

    const load = () => { setError(null); automations<Board>('get_board').then(setBoard, (e: unknown) => setError(messageOf(e, lang))); };
    useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

    /* ── What is saved ─────────────────────────────────────────────── */

    const body = () => {
        const { trigger_type, ...config } = (nodes.find((n) => n.data.node.type === 'trigger')?.data.node.config ?? {}) as Row;
        return { name: name.trim(), trigger_type: trigger_type ?? 'manual', trigger_config: config, is_test_mode: test, webhook_require_signature: signed, graph: toGraph(nodes, edges) };
    };
    const [saved, setSaved] = useState(() => JSON.stringify(body()));
    const now = JSON.stringify(body());
    const changed = now !== saved;
    const save = async (): Promise<string | null> => {
        const done = await run('save', () => automations(flow.id ? 'update_flow' : 'create_flow', { ...body(), ...(flow.id ? { flow_id: flow.id } : {}) }), tr('Saved.', 'حُفظ.'));
        if (!done || !live.current) return null;
        setFlow(done.flow);
        setSaved(now);
        if ((done.flow.graph?.nodes.length ?? 0) < nodes.length) notice(tr('Steps without an action were not saved.', 'الخطوات التي بلا إجراء لم تُحفظ.'), false);
        return done.flow_id;
    };
    const leave = () => (changed ? dialogs.confirm(tr('Leave without saving?', 'الخروج دون حفظ؟'), tr('What you changed in this flow will be lost.', 'ستفقد ما غيّرته في هذا المسار.'), tr('Leave', 'خروج'), async () => undefined, onDone) : onDone());

    /* ── Runs ──────────────────────────────────────────────────────── */

    const follow = async (first: Row) => {
        setLast(first);
        let at = first;
        // The work is done in the background; a long one is looked at less and less often.
        for (let i = 0; going(at) && live.current && i < 200; i++) {
            await new Promise((r) => setTimeout(r, i < 20 ? 700 : 3000));
            if (!live.current) return;
            const next = await automations('get_run', { run_id: at.id }).catch(() => null);
            if (next && live.current) setLast((at = next.run));
        }
        const fresh = live.current ? await automations('get_flow', { flow_id: flow.id ?? first.flow_id }).catch(() => null) : null;
        if (fresh && live.current) setFlow(fresh.flow);
    };
    const start = async () => {
        if (!test && !(await askFirst({ title: tr('Run it for real?', 'التشغيل الفعلي؟'), text: tr('Test mode is off: the steps are carried out at once, also those that write to customers.', 'وضع التجربة مغلق: تُنفَّذ الخطوات فورًا، بما فيها ما يراسل العملاء.'), action: tr('Run once', 'شغّله مرة'), calm: true }))) return;
        const id = !flow.id || changed ? await save() : flow.id;
        if (!id) return;
        const done = await run('run', () => automations('run_flow', { flow_id: id }));
        if (done) void follow({ ...done.run, flow_id: id });
    };
    const replay = async (id: string) => {
        const done = await run('replay', () => automations('replay_run', { run_id: id }));
        if (done) void follow({ ...done.run, flow_id: done.flow_id });
    };
    const results: Record<string, NodeResult> = last?.step_results ?? {};

    /* ── Changing the drawing ──────────────────────────────────────── */

    const step = nodes.find((n) => n.id === chosen) ?? null;
    const change = (key: string, part: Partial<FlowNode>) => setNodes((all) => all.map((n) => (n.id === key ? { ...n, data: { ...n.data, node: { ...n.data.node, ...part } } } : n)));
    const select = (key: string | null, edge: string | null) => {
        setLine(edge);
        // A line is changed at the step it leads to.
        setChosen(edge ? (edges.find((e) => e.id === edge)?.target ?? null) : key);
    };
    const connect = (source: string, target: string, branch?: string | null) => setEdges((all) => {
        const edge = newEdge(source, target, branch);
        return circles(source, target, all) || all.some((e) => e.id === edge.id) ? all : [...all, edge];
    });
    const add = (type: NodeType) => {
        const key = nextKey(nodes);
        // The first step follows the start. Later ones, with nothing chosen, are for whoever draws to join.
        const after = step ?? (drawing && nodes.length > 1 ? null : ordered(nodes, edges).at(-1)) ?? null;
        const spot = after ? { x: after.position.x + 260, y: after.position.y + edges.filter((e) => e.source === after.id).length * 110 } : (place.current?.() ?? { x: 40 + nodes.length * 60, y: 200 });
        while (nodes.some((n) => Math.abs(n.position.x - spot.x) < 220 && Math.abs(n.position.y - spot.y) < 70)) spot.y += 90;
        const branch = after?.data.node.type === 'router' ? (after.data.node.config?.branches as Branch[] | undefined)?.find((b) => !edges.some((e) => e.source === after.id && e.sourceHandle === b.id))?.id ?? 'b1' : undefined;
        setNodes((all) => [...all, { id: key, type: 'step', position: spot, data: { node: { key, type, ...START[type] } } }]);
        if (after) connect(after.id, key, branch);
        setLine(null);
        setChosen(key);
    };
    const away = (key: string) => {
        setNodes((all) => all.filter((n) => n.id !== key));
        setEdges((all) => all.filter((e) => e.source !== key && e.target !== key));
        setChosen(null);
    };
    const branches = (key: string, list: Branch[]) => {
        change(key, { config: { ...nodes.find((n) => n.id === key)?.data.node.config, branches: list } });
        setEdges((all) => all.filter((e) => e.source !== key || list.some((b) => b.id === e.sourceHandle)));
    };

    /* ── The AI ────────────────────────────────────────────────────── */

    const draw = async () => {
        const made = await run('draw', () => automations('ai_build_flow', { prompt: wish.trim() }));
        if (!made || !live.current) return;
        const put = async () => {
            const next = fromGraph(made.graph as FlowGraph);
            const config = nodes.find((n) => n.data.node.type === 'trigger')?.data.node.config;
            setNodes(next.nodes.map((n) => (n.data.node.type === 'trigger' ? { ...n, data: { node: { ...n.data.node, config } } } : n)));
            setEdges(next.edges);
            setLast(null);
            select(null, null);
            setWish('');
            setTurn((n) => n + 1);
        };
        if (nodes.length > 1) dialogs.confirm(tr('Replace this drawing?', 'استبدال هذا الرسم؟'), tr('The AI drew a new flow. It takes the place of the steps you have now, and is not saved until you save it.', 'رسم الذكاء الاصطناعي مسارًا جديدًا. سيحل محل خطواتك الحالية ولن يُحفظ حتى تحفظه.'), tr('Replace', 'استبدال'), put, () => undefined);
        else void put();
    };
    const configure = async (hint: string): Promise<boolean> => {
        if (!step?.data.node.tool || !board) return false;
        const { id } = step;
        const done = await run('configure', () => automations('ai_configure_node', { tool: step.data.node.tool, hint, upstream_outputs: tokensFor(id, nodes, edges, board, say, title) }));
        if (!done) return false;
        if (!Object.keys(done.inputs).length) notice(tr('The AI found nothing to fill in. Say it with more details.', 'لم يجد الذكاء الاصطناعي ما يملؤه. اكتب تفاصيل أكثر.'), false);
        setNodes((all) => all.map((n) => (n.id === id ? { ...n, data: { ...n.data, node: { ...n.data.node, inputs: { ...n.data.node.inputs, ...done.inputs } } } } : n)));
        return true;
    };

    if (!board) return <><Back onClick={onDone} /><Loading error={error} reload={load} /></>;
    const inspector = step && (
        <Inspector
            key={step.id} step={step} nodes={nodes} edges={edges} board={board} tokens={tokensFor(step.id, nodes, edges, board, say, title)} hook={{ url: flow.webhook_url ?? null, secret: flow.webhook_secret ?? null, signed, onSigned: setSigned }} result={results[step.id]} thinking={busy === 'configure'}
            onNode={(part) => change(step.id, part)} onBranches={(list) => branches(step.id, list)} onEdge={(id, part) => setEdges((all) => all.map((e) => (e.id === id ? { ...e, ...part } : e)))} onConnect={(source, branch) => connect(source, step.id, branch)} onDisconnect={(id) => setEdges((all) => all.filter((e) => e.id !== id))} onAsk={configure} onDelete={() => away(step.id)}
        />
    );
    const runs: Row[] = flow.recent_runs ?? [];
    const painted = nodes.map((n) => (n.data.status === results[n.id]?.status ? n : { ...n, data: { ...n.data, status: results[n.id]?.status } }));
    const wired = edges.map((e) => {
        const from = results[e.source];
        const taken = e.sourceHandle && from?.branches_taken ? from.branches_taken.includes(e.sourceHandle) : Boolean(results[e.target] && results[e.target].status !== 'skipped');
        return { ...e, data: { ...e.data, taken } };
    });
    return (
        <div className="space-y-4">
            <Back onClick={leave} />
            <div className="flex flex-wrap items-center gap-2">
                <input dir="auto" maxLength={200} aria-label={tr('Name of the flow', 'اسم المسار')} placeholder={tr('Name of the flow', 'اسم المسار')} value={name} onChange={(e) => setName(e.target.value)} className={cn(inputClass, 'h-10 basis-56 font-semibold sm:max-w-sm sm:flex-1')} />
                <label className="flex h-10 items-center gap-2 text-sm font-medium" title={tr('Shows what would happen. Only looks things up, and changes nothing.', 'يعرض ما سيحدث. يقرأ فقط ولا يغيّر شيئًا.')}><Check type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} />{tr('Test mode', 'وضع التجربة')}</label>
                <div className="ms-auto flex flex-wrap items-center gap-2">
                    <Button variant="secondary" loading={busy === 'save'} disabled={!name.trim()} onClick={() => void save()}>{tr('Save', 'حفظ')}</Button>
                    <Button loading={busy === 'run' || going(last)} disabled={!name.trim() || nodes.length < 2} onClick={() => void start()}><Play size={15} />{test ? tr('Try it', 'جرّبه') : tr('Run once', 'شغّله مرة')}</Button>
                </div>
            </div>
            {last && (
                <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-carbon-200 bg-card px-3 py-2 text-body-sm">
                    <Badge tone={RUN_TONE[last.status]}>{label(RUN, last.status)}</Badge>
                    <span className="text-xs text-carbon-500">{label(STARTED, last.trigger)} · {moment(last.ran_at)}</span>
                    {last.error && <span dir="auto" className="min-w-0 basis-full text-xs text-error [overflow-wrap:anywhere] sm:flex-1 sm:basis-0">{errorOf(last.error, lang)}</span>}
                    {!going(last) && <Button size="sm" variant="ghost" className="ms-auto" loading={busy === 'replay'} onClick={() => void replay(last.id)}><RotateCcw size={13} />{tr('Repeat this run', 'إعادة هذا التشغيل')}</Button>}
                </div>
            )}
            <form onSubmit={(e) => { e.preventDefault(); if (wish.trim()) void draw(); }} className="flex gap-2">
                <input dir="auto" maxLength={4000} aria-label={tr('Describe the flow', 'صف المسار')} placeholder={tr('When an order is paid, thank the customer and make a task…', 'عند دفع طلب، اشكر العميل وأنشئ مهمة…')} value={wish} onChange={(e) => setWish(e.target.value)} className={cn(inputClass, 'h-10')} />
                <Button type="submit" variant="secondary" className="shrink-0" loading={busy === 'draw'} disabled={!wish.trim()}><Sparkles size={15} />{tr('Draw it', 'ارسمه')}</Button>
            </form>
            <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label={tr('How it is shown', 'طريقة العرض')} className="flex rounded-lg bg-carbon-100 p-0.5">
                    {([[true, Workflow, tr('Drawing', 'رسم')], [false, ListIcon, tr('List', 'قائمة')]] as const).map(([on, Icon, text]) => <button key={text} type="button" aria-pressed={drawing === on} onClick={() => setDrawing(on)} className={cn('inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium', drawing === on ? 'bg-card text-carbon-900 shadow-card' : 'text-carbon-600')}><Icon size={13} />{text}</button>)}
                </div>
                <Select aria-label={tr('Add a step', 'إضافة خطوة')} value="" onChange={(e) => e.target.value && add(e.target.value as NodeType)} className={cn(inputClass, 'h-8 w-auto px-2 text-xs')}>
                    <option value="">{step ? tr('+ Add a step after this one', '+ إضافة خطوة بعد هذه') : tr('+ Add a step', '+ إضافة خطوة')}</option>
                    {(Object.keys(START) as NodeType[]).map((type) => <option key={type} value={type}>{say(NODES[type].name)}</option>)}
                </Select>
            </div>
            <div className={cn('grid grid-cols-1 gap-4', drawing && 'lg:grid-cols-[minmax(0,1fr)_20rem]')}>
                {drawing ? <FlowBoard nodes={painted} edges={wired} selected={chosen} line={line} onSelect={select} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={(c: Connection) => connect(c.source, c.target, c.sourceHandle)} onAdd={add} turn={turn} place={place} /> : (
                    <ol className="space-y-2">
                        {ordered(nodes, edges).map((n, i) => {
                            const open = n.id === chosen;
                            const result = results[n.id];
                            return (
                                <li key={n.id} className="rounded-2xl border border-carbon-200 bg-card">
                                    <button type="button" aria-expanded={open} onClick={() => select(open ? null : n.id, null)} className="flex w-full items-center gap-3 rounded-2xl p-3 text-start">
                                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-carbon-100 text-carbon-700"><StepIcon node={n.data.node} /></span>
                                        <span dir="auto" className="min-w-0 flex-1 text-body-sm font-semibold [overflow-wrap:anywhere]">{i + 1}. {title(n.data.node)}</span>
                                        {result && <Badge tone={RESULT_TONE[result.status]}>{label(RESULT, result.status)}</Badge>}
                                    </button>
                                    {open && <div className="border-t border-carbon-100 p-3">{inspector}</div>}
                                </li>
                            );
                        })}
                    </ol>
                )}
                {drawing && <aside aria-label={tr('The chosen step', 'الخطوة المختارة')} className="rounded-2xl border border-carbon-200 bg-card p-4 lg:max-h-[65vh] lg:min-h-[26rem] lg:overflow-y-auto">{inspector ?? <p className="text-body-sm text-carbon-500">{tr('Choose a step to fill it in. Pull a line from the dot of one step to the dot of another to join them.', 'اختر خطوة لتعبئتها. اسحب خطًا من نقطة خطوة إلى نقطة أخرى لربطهما.')}</p>}</aside>}
            </div>
            {runs.length > 0 && (
                <details className="rounded-2xl border border-carbon-200 bg-card p-4">
                    <summary className="flex cursor-pointer items-center gap-2 text-body-sm font-semibold"><History size={15} />{tr('Last runs', 'آخر مرات التشغيل')}</summary>
                    <ul className="mt-3 divide-y divide-carbon-100">
                        {runs.map((r) => (
                            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-body-sm">
                                <Badge tone={RUN_TONE[r.status]}>{label(RUN, r.status)}</Badge>
                                <span className="min-w-0 flex-1 text-xs text-carbon-500">{label(STARTED, r.trigger)} · {moment(r.ran_at)}</span>
                                <Button size="sm" variant="ghost" disabled={r.id === last?.id} onClick={() => setLast(r)}>{tr('Show on the flow', 'عرض على المسار')}</Button>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </div>
    );
}
