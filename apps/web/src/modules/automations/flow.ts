import type { Edge, Node } from '@xyflow/react';
import { type FlowCondition, type FlowGraph, type FlowNode, inOrder, type NodeType } from '@shared/flows';
import { STEP_TOOLS, TOOLS } from '@shared/tools';
import type { Language } from '@stores/useThemeStore';
import { type Option, post, type Row, type Tone, type Words } from '../kit';
import { localize } from '../messages';

export const automations = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/smart-automations/run', { action, input });

export type FlowTool = { id: string; label: [string, string]; module: string; risk: string; reads: boolean; gives: string[]; fields: { name: string; type: 'text' | 'long' | 'number' | 'flag' | 'list' | 'object' | 'secret'; options?: string[]; needed: boolean }[] };
export type FlowEvent = { key: string; label: [string, string]; module: string; fields: string[] };
export type Board = { tools: FlowTool[]; events: FlowEvent[]; templates: Row[]; frequencies: string[]; timezone: string };
export type Token = { token: string; label: string };
export type Branch = { id: string; label: string };

export type StepNode = Node<{ node: FlowNode; status?: string }>;
export type StepEdge = Edge<{ condition?: FlowCondition; taken?: boolean }>;

export const NODES: Record<NodeType, { name: Words; about: Words }> = {
    trigger: { name: ['Start', 'البداية'], about: ['What starts this flow.', 'ما الذي يشغّل هذا المسار.'] },
    action: { name: ['Action', 'إجراء'], about: ['Does one thing in one of your sections.', 'ينفّذ شيئًا واحدًا في أحد أقسامك.'] },
    router: { name: ['Branches', 'تفرّع'], about: ['All branches run. Put a condition on a line to choose between them.', 'تعمل كل الفروع. ضع شرطًا على الخط للاختيار بينها.'] },
    filter: { name: ['Only if', 'فقط إذا'], about: ['Goes on only when this is true. Otherwise it stops here, without an error.', 'يكمل فقط إذا تحقق هذا، وإلا يتوقف هنا دون خطأ.'] },
    transform: { name: ['Prepare values', 'تجهيز القيم'], about: ['Makes new values from what came before, for the next steps.', 'يصنع قيمًا جديدة مما سبق لتستخدمها الخطوات التالية.'] },
    iterator: { name: ['For each', 'لكل عنصر'], about: ['Runs the steps after it once for every item of a list. Inside them use {{item}} and {{index}}.', 'يشغّل الخطوات التي بعده مرة لكل عنصر في القائمة. استخدم فيها {{item}} و{{index}}.'] },
    aggregator: { name: ['Gather', 'تجميع'], about: ['Makes one value out of the results of “For each”.', 'يجمع نتائج «لكل عنصر» في قيمة واحدة.'] },
};

export const TOOL_MODULES: readonly Option[] = [
    ['automations', ['Quick steps', 'خطوات سريعة']], ['operations-hub', ['Operations', 'العمليات']], ['marketing', ['Marketing', 'التسويق']], ['sales', ['Sales', 'المبيعات']], ['products', ['Products and orders', 'المنتجات والطلبات']], ['warehouse', ['Warehouse', 'المستودع']],
    ['finance', ['Finance', 'المالية']], ['collections', ['Collections', 'التحصيل']], ['support', ['Support', 'الدعم']], ['hr', ['Team', 'الفريق']], ['time', ['Time', 'الوقت']], ['legal', ['Legal', 'القانونية']], ['reputation', ['Reputation', 'السمعة']], ['website', ['Website', 'الموقع']],
    ['knowledge-base', ['Knowledge base', 'قاعدة المعرفة']], ['onboarding', ['Business profile', 'ملف النشاط']], ['operations', ['Overview', 'نظرة عامة']], ['integrations', ['Connected apps', 'التطبيقات المربوطة']],
];

export const TRIGGER_KINDS: readonly Option[] = [['manual', ['When I press Run', 'عندما أضغط تشغيل']], ['scheduled', ['At a set time', 'في وقت محدد']], ['event', ['When something happens', 'عند وقوع حدث']], ['webhook', ['When another system calls', 'عندما يتصل نظام آخر']]];

export const RUN: readonly Option[] = [
    ['queued', ['Waiting', 'بالانتظار']], ['running', ['Running', 'جارية']], ['done', ['Done', 'تمت']], ['success', ['Done', 'تمت']], ['partial', ['Partly done', 'تمت جزئيًا']], ['simulated', ['Tried only', 'تجربة فقط']], ['failed', ['Failed', 'فشلت']], ['waiting', ['Waiting for its time', 'تنتظر موعدها']], ['cancelled', ['Cancelled', 'أُلغيت']],
];
export const RUN_TONE: Record<string, Tone> = { queued: 'neutral', running: 'info', done: 'good', success: 'good', partial: 'warn', simulated: 'info', failed: 'bad', waiting: 'info', cancelled: 'neutral' };
export const STARTED: readonly Option[] = [['manual', ['By hand', 'يدويًا']], ['schedule', ['By the clock', 'في موعدها']], ['webhook', ['By another system', 'من نظام آخر']], ['event', ['By an event', 'بسبب حدث']], ['replay', ['Repeated', 'إعادة تشغيل']]];

export const RESULT: readonly Option[] = [
    ['executed', ['Done', 'تمت']], ['read', ['Read', 'قُرئت']], ['simulated', ['Tried only', 'تجربة فقط']], ['passed', ['True, went on', 'تحقق فأكمل']], ['filtered', ['Not true, stopped here', 'لم يتحقق فتوقف هنا']], ['skipped', ['Not reached', 'لم يصل إليها']], ['failed', ['Failed', 'فشلت']], ['refused', ['Not allowed', 'غير مسموح']], ['waiting', ['Waiting', 'تنتظر']],
];
export const RESULT_TONE: Record<string, Tone> = { executed: 'good', read: 'good', passed: 'good', simulated: 'info', waiting: 'info', filtered: 'warn', skipped: 'neutral', failed: 'bad', refused: 'bad' };

/** The name of a step in the reader's language, also when its section is switched off now. */
export function toolName(id: string | undefined, ar: boolean): string {
    const tool = id === undefined ? undefined : Object.hasOwn(STEP_TOOLS, id) ? STEP_TOOLS[id] : Object.hasOwn(TOOLS, id) ? TOOLS[id] : undefined;
    return tool ? tool.label[ar ? 1 : 0] : (id ?? '');
}

/** What a step said. The server writes the name of the tool in English before the number of what it made. */
export function detailOf(text: string | null | undefined, tool: string | undefined, lang: Language): string {
    if (!text) return '';
    const english = toolName(tool, false);
    return lang === 'ar' && english && text.startsWith(english) ? toolName(tool, true) + text.slice(english.length) : localize(text, lang);
}

/** Why a run failed. The step that failed is named before the reason. */
export function errorOf(text: string, lang: Language): string {
    const [, step, why] = /^([\w]+(?: \(\d+\))?): (.+)$/s.exec(text) ?? [];
    return step ? `${step}: ${localize(why, lang)}` : localize(text, lang);
}

export const branchesOf = (node: FlowNode): Branch[] => {
    const list = node.config?.branches;
    const known = Array.isArray(list) ? list.filter((b): b is Branch => typeof b?.id === 'string').map((b) => ({ id: b.id, label: String(b.label ?? b.id) })) : [];
    return known.length ? known : [{ id: 'b1', label: '1' }];
};

const edgeId = (e: { source: string; target: string; sourceHandle?: string | null }) => `${e.source}>${e.target}:${e.sourceHandle ?? ''}`;

export function fromGraph(graph: FlowGraph | null | undefined): { nodes: StepNode[]; edges: StepEdge[] } {
    const given: FlowNode[] = graph?.nodes.length ? graph.nodes : [{ key: 'trigger', type: 'trigger', position: { x: 40, y: 60 } }];
    const routers = new Map(given.filter((n) => n.type === 'router').map((n) => [n.key, branchesOf(n)]));
    const edges = (graph?.edges ?? []).map((e): StepEdge => {
        // A line that leaves a router at no branch in particular is drawn from the first one.
        const branches = routers.get(e.source);
        const sourceHandle = branches ? (branches.some((b) => b.id === e.sourceHandle) ? e.sourceHandle : branches[0].id) : undefined;
        return { id: edgeId({ ...e, sourceHandle }), source: e.source, target: e.target, sourceHandle, data: { condition: e.condition } };
    });
    return {
        nodes: given.map((n, i) => ({ id: n.key, type: 'step', position: n.position ?? { x: 40 + i * 260, y: 60 }, deletable: n.type !== 'trigger', data: { node: n } })),
        edges: edges.filter((e, i) => edges.findIndex((x) => x.id === e.id) === i),
    };
}

export function toGraph(nodes: StepNode[], edges: StepEdge[]): FlowGraph {
    return {
        nodes: nodes.map((n) => ({ ...n.data.node, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } })),
        edges: edges.map((e) => ({ source: e.source, target: e.target, ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}), ...(e.data?.condition ? { condition: e.data.condition } : {}) })),
    };
}

export const newEdge = (source: string, target: string, sourceHandle?: string | null): StepEdge => ({ id: edgeId({ source, target, sourceHandle }), source, target, sourceHandle: sourceHandle ?? undefined, data: {} });

/** Every node before this one, the nearest first. */
export function before(key: string, edges: StepEdge[]): string[] {
    const found: string[] = [];
    const queue = [key];
    while (queue.length) {
        const at = queue.shift();
        for (const e of edges) {
            if (e.target !== at || found.includes(e.source)) continue;
            found.push(e.source);
            queue.push(e.source);
        }
    }
    return found;
}

/** Whether a line from one to the other would close a circle. */
export const circles = (source: string, target: string, edges: StepEdge[]): boolean => source === target || before(source, edges).includes(target);

export const ordered = (nodes: StepNode[], edges: StepEdge[]): StepNode[] => {
    const place = inOrder({ nodes: nodes.map((n) => n.data.node), edges: edges.map(({ source, target }) => ({ source, target })) });
    return [...nodes].sort((a, b) => place.indexOf(a.id) - place.indexOf(b.id));
};

export function nextKey(nodes: StepNode[]): string {
    let n = 1;
    while (nodes.some((x) => x.id === `n${n}`)) n++;
    return `n${n}`;
}

/** What this step can take from those before it. */
export function tokensFor(key: string, nodes: StepNode[], edges: StepEdge[], board: Board, say: (words: Words) => string, name: (node: FlowNode) => string): Token[] {
    return before(key, edges).flatMap((k) => {
        const node = nodes.find((n) => n.id === k)?.data.node;
        if (!node) return [];
        const of = (fields: string[], from = `nodes.${k}`) => fields.map((f) => ({ token: `{{${from}.${f}}}`, label: `${name(node)} → ${f}` }));
        switch (node.type) {
            case 'trigger':
                return of(board.events.find((e) => e.key === node.config?.event && node.config?.trigger_type === 'event')?.fields ?? (node.config?.trigger_type === 'scheduled' ? ['frequency'] : []), 'trigger');
            case 'transform':
                return of(Object.keys(node.inputs ?? {}));
            case 'iterator':
                return [{ token: '{{item}}', label: `${say(['This item', 'العنصر الحالي'])}` }, { token: '{{index}}', label: say(['Its number, from 0', 'رقمه بدءًا من 0']) }, ...of(['count', 'items', 'results'])];
            case 'aggregator':
                return of(['value', 'count']);
            case 'action':
                return of(board.tools.find((t) => t.id === node.tool)?.gives ?? []);
            default:
                return [];
        }
    });
}
