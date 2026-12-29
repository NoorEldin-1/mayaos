import { ALWAYS_ON, AXES, type Axis, AXIS_MINIMUMS, BANK, findQuestion, type Question, sizeOf } from "./bank";

/** Which questions of the bank a business is asked. No AI and no chance: the same business always gets the same ones. */
export type Answers = Record<string, unknown>;
export type Weights = Record<Axis, number>;

const TARGET = 40;
export const MIN_TOTAL = 35;
export const MAX_TOTAL = 45;
const BASE: Weights = { visual: 0.15, voice: 0.15, content: 0.15, support: 0.1, sales: 0.1, operations: 0.1, finance: 0.08, compliance: 0.07, carousel: 0.1 };
const CAROUSEL_CHANNELS = ["instagram", "facebook", "linkedin"];

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map((v) => String(v).trim().toLowerCase()).filter(Boolean) : []);
const noCarousel = (scene2: Answers): boolean => {
  const channels = listOf(scene2.active_channels);
  return channels.length > 0 && !channels.some((c) => CAROUSEL_CHANNELS.includes(c));
};

export function weightsFor(scene1: Answers, scene2: Answers): Weights {
  const w = { ...BASE };
  const answer = (key: string) => String(scene1[key] ?? scene2[key] ?? "");
  const is = (key: string, value: string) => answer(key).toLowerCase() === value.toLowerCase();
  const shift = (by: Partial<Weights>) => {
    for (const [axis, delta] of Object.entries(by) as [Axis, number][]) w[axis] = Math.max(0.01, w[axis] + delta);
  };
  if (is("business_type", "B2B") && ["21-50", "50+"].includes(String(scene1.company_size ?? ""))) shift({ operations: 0.15, finance: 0.1, compliance: 0.1, visual: -0.1, carousel: -0.05 });
  if (is("business_type", "B2C") && is("price_range", "Luxury")) shift({ visual: 0.2, voice: 0.1, content: 0.15, finance: -0.08, compliance: -0.05 });
  if (is("company_age", "Startup")) shift({ content: 0.1, sales: 0.1, finance: -0.05, operations: -0.05 });
  // Where a wrong sentence can cost a licence, what may not be said matters most.
  if (/finance|legal|health|medical|bank|insur/.test(String(scene1.industry ?? "").toLowerCase())) shift({ compliance: 0.2, carousel: -0.05 });
  if (is("main_challenge", "retention")) shift({ support: 0.15, finance: 0.1, visual: -0.08 });
  if (is("business_model", "Online Only")) shift({ visual: 0.1, carousel: 0.15 });
  if (listOf(scene2.active_channels).some((c) => c === "instagram" || c === "tiktok")) shift({ visual: 0.1, carousel: 0.1 });
  if (noCarousel(scene2)) shift({ carousel: -0.15 });
  if (answer("maya_primary_goal") === "grow_audience") shift({ content: 0.15, visual: 0.1 });
  if (answer("maya_primary_goal") === "collect_overdue_payments") shift({ finance: 0.2, sales: 0.05, visual: -0.1 });
  const sum = AXES.reduce((s, a) => s + w[a], 0) || 1;
  return Object.fromEntries(AXES.map((a) => [a, Math.round((w[a] / sum) * 10_000) / 10_000])) as Weights;
}

/** How many questions each subject gets: never below its minimum, never more than the bank has. */
export function allocate(weights: Weights): Record<Axis, number> {
  const plan = Object.fromEntries(AXES.map((a) => [a, Math.max(AXIS_MINIMUMS[a], Math.min(sizeOf(a), Math.round(weights[a] * TARGET)))])) as Record<Axis, number>;
  const total = () => AXES.reduce((s, a) => s + plan[a], 0);
  const heaviest = [...AXES].sort((a, b) => weights[b] - weights[a]);
  const nudge = (axes: Axis[], done: () => boolean, can: (a: Axis) => boolean, by: 1 | -1) => {
    while (!done()) {
      let moved = false;
      for (const axis of axes) {
        if (done()) break;
        if (!can(axis)) continue;
        plan[axis] += by;
        moved = true;
      }
      if (!moved) break;
    }
  };
  nudge(heaviest, () => total() >= MIN_TOTAL, (a) => plan[a] < sizeOf(a), 1);
  nudge([...heaviest].reverse(), () => total() <= MAX_TOTAL, (a) => plan[a] > AXIS_MINIMUMS[a], -1);
  return plan;
}

/** Questions that make no sense for this business. */
export function pruned(scene1: Answers, scene2: Answers): string[] {
  return [
    ...(scene1.company_size === "1-5" ? ["ops_01"] : []),
    ...(noCarousel(scene2) ? ["car_07", "car_08", "car_09", "car_13"] : []),
    ...((scene2.price_range ?? scene1.price_range) === "Budget" ? ["fin_02"] : []),
  ].filter((id) => !ALWAYS_ON.includes(id));
}

export function select(scene1: Answers, scene2: Answers, plan: Record<Axis, number>): Question[] {
  const skip = pruned(scene1, scene2);
  const chosen = new Set(ALWAYS_ON);
  for (const axis of AXES) {
    const own = BANK.filter((q) => q.axis === axis);
    let need = plan[axis] - own.filter((q) => chosen.has(q.id)).length;
    for (const q of own) {
      if (need <= 0) break;
      if (chosen.has(q.id) || skip.includes(q.id)) continue;
      chosen.add(q.id);
      need--;
    }
  }
  // Questions left out for this business can leave the list short: the subjects that matter most to it fill the gap.
  const spare = AXES.flatMap((axis) => BANK.filter((q) => q.axis === axis && !chosen.has(q.id) && !skip.includes(q.id))).sort((a, b) => plan[b.axis] - plan[a.axis]);
  for (const q of spare.slice(0, Math.max(0, MIN_TOTAL - chosen.size))) chosen.add(q.id);
  return BANK.filter((q) => chosen.has(q.id));
}

/** What is wrong with a set of questions. Only for the log: a short list is better than none. */
export function problems(questions: { id: string; axis: string }[]): string[] {
  const ids = questions.map((q) => q.id);
  return [
    ...ALWAYS_ON.filter((id) => !ids.includes(id)).map((id) => `missing question ${id}`),
    ...(questions.length < MIN_TOTAL || questions.length > MAX_TOTAL ? [`${questions.length} questions, outside ${MIN_TOTAL} to ${MAX_TOTAL}`] : []),
    ...AXES.filter((a) => !questions.some((q) => q.axis === a)).map((a) => `nothing about ${a}`),
    ...ids.filter((id) => !findQuestion(id)).map((id) => `unknown question ${id}`),
  ];
}
