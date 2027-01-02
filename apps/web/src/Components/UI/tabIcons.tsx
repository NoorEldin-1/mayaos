import {
    Activity, AlarmClock, Archive, ArrowLeftRight, BarChart3, BellRing, BookOpen, Boxes, Briefcase, Building2, Calendar, CalendarCheck, CalendarDays, CalendarOff, CalendarRange, ChartNoAxesCombined, ClipboardList, Clock, Coins, Contact, Cpu, CreditCard, Eye, FileCheck, FileSignature, FileText, Files, Flag, FolderKanban, FormInput, Gauge, Globe, Goal, Hammer, Hash, HeartPulse, History, IdCard, KeyRound, Landmark, LayoutDashboard, LayoutGrid, LifeBuoy, ListChecks, type LucideIcon, Mail, Map as MapIcon, MapPin, MessageCircleQuestion, MessageSquare, MessageSquareReply, Mic, Package, PackagePlus, Phone, PiggyBank, Play, Plug, Plus, Receipt, Repeat, Route, Scale, ScrollText, Send, Settings, ShieldCheck, ShoppingCart, SlidersHorizontal, Sparkles, Star, StickyNote, Sun, Tags, Target, Ticket, Timer, Truck, User, UserPlus, UserRoundCheck, Users, Wallet, Warehouse, Workflow, Wrench, Zap,
} from 'lucide-react';

/** One picture for each part of a section, so a part is found again by its shape. */
const ICONS: Record<string, LucideIcon> = {
    access: KeyRound, accounts: Building2, activity: Activity, add: Plus, additions: PackagePlus, agent: Sparkles, all: LayoutGrid, appointments: CalendarCheck, approvals: ListChecks, apps: Plug, articles: BookOpen, ask: MessageCircleQuestion, assistant: Sparkles, attendance: UserRoundCheck, automations: Workflow, autopilot: Zap,
    bank: Landmark, budgets: PiggyBank, build: Hammer, calendar: Calendar, calls: Phone, categories: Boxes, check: FileCheck, collections: HeartPulse, companies: Briefcase, competitors: Scale, connected: Plug, connections: Plug, contacts: Contact, costs: Coins,
    dates: AlarmClock, day: Sun, deals: Briefcase, documents: FileSignature, domains: Globe, email: Mail, employees: Users, engines: Cpu, expenses: Receipt, fields: FormInput, 'follow-up': BellRing, forecast: ChartNoAxesCombined,
    general: Building2, goals: Goal, guard: ShieldCheck, health: HeartPulse, help: LifeBuoy, hiring: UserPlus, hub: SlidersHorizontal, insights: BarChart3, invoices: FileText, items: Package, keys: KeyRound,
    leads: Target, leaves: CalendarOff, ledger: BookOpen, legal: Scale, libraries: ScrollText, licenses: IdCard, list: LayoutGrid, log: History, macros: MessageSquareReply, map: MapIcon, me: User, meetings: Mic, models: Cpu, money: Coins, moves: ArrowLeftRight,
    next: Flag, notes: StickyNote, notifications: BellRing, numbers: Hash, options: SlidersHorizontal, orders: ShoppingCart, outreach: Send, overview: LayoutDashboard, pages: Files, papers: FileText, payslips: Wallet, people: Users, performance: Gauge, pipeline: Route, places: MapPin, plan: CreditCard, planner: CalendarRange, plans: CreditCard, procedures: ClipboardList, products: Package, profile: User, project: FolderKanban, projects: FolderKanban, prompts: MessageSquare, purchases: Receipt,
    quotes: FileText, recurring: Repeat, reports: BarChart3, reviews: Star, rules: ListChecks, runs: Play, score: Gauge, sections: LayoutGrid, security: ShieldCheck, services: Wrench, settings: Settings, setup: SlidersHorizontal, shifts: Clock, shipments: Truck, sources: MapPin, stock: Boxes, subscription: CreditCard, suppliers: Truck,
    tags: Tags, tasks: ListChecks, team: Users, templates: Files, tenants: Building2, tickets: Ticket, timeline: History, timer: Timer, timesheet: CalendarDays, today: Sun, tokens: KeyRound, tools: Wrench, usage: Activity, users: Users, versions: Archive, visitors: Eye, voice: Mic, warehouses: Warehouse, watch: Eye, website: Globe, week: CalendarDays, workspace: Building2,
};

/** All of them or none: one tab without a picture would look forgotten. */
export function iconsFor(keys: readonly string[]): LucideIcon[] | null {
    return keys.every((key) => Object.hasOwn(ICONS, key)) ? keys.map((key) => ICONS[key]) : null;
}
