import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { useTranslation } from '@hooks/useTranslation';
import dayjs from 'dayjs';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Tooltip,
    Legend,
    Title,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import type { ChartOptions } from 'chart.js';
import { AlertTriangle, CalendarClock, CheckCircle2, Layers } from 'lucide-react';
import PageHeader from '@components/UI/PageHeader';
import Panel from '@components/UI/Panel';
import KpiCard from '@components/UI/KpiCard';
import { useThemeStore } from '@stores/useThemeStore';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend, Title);

interface Overview {
    totals: { total: number; published: number; errors: number; queued: number };
    daily_published: { date: string; count: number }[];
}

const DAYS_WINDOW = 30;

export default function AnalyticsPanel() {
    const { t } = useTranslation();
    const dark = useThemeStore(s => s.theme) === 'dark';
    const [data, setData]       = useState<Overview | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        axios.get('/api/analytics/overview')
            .then(r => setData(r.data))
            .finally(() => setLoading(false));
    }, []);

    // Fill in every day of the window so the X-axis is continuous (zeros included).
    const chartData = useMemo(() => {
        if (!data) return null;

        const lookup = new Map(data.daily_published.map(d => [d.date.slice(0, 10), d.count]));
        const labels: string[] = [];
        const counts: number[] = [];

        for (let i = DAYS_WINDOW - 1; i >= 0; i--) {
            const d = dayjs().subtract(i, 'day');
            labels.push(d.format('MM-DD'));
            counts.push(lookup.get(d.format('YYYY-MM-DD')) ?? 0);
        }

        return {
            labels,
            datasets: [
                {
                    label: t('analytics.daily'),
                    data: counts,
                    backgroundColor: 'rgba(232, 28, 140, 0.85)',     // pulse-500
                    hoverBackgroundColor: 'rgba(245, 146, 30, 1)',   // blaze-500
                    borderRadius: 6,
                    borderSkipped: false,
                    maxBarThickness: 28,
                },
            ],
        };
    }, [data, t]);

    const grid  = dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
    const axis  = dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)';
    const tick  = dark ? '#8f8f8f' : '#737373';

    const chartOptions = useMemo<ChartOptions<'bar'>>(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: { display: false },
            tooltip: {
                backgroundColor: 'rgba(23, 23, 23, 0.95)',
                titleColor:  '#fff',
                bodyColor:   '#e5e5e5',
                borderWidth: 0,
                cornerRadius: 10,
                padding: 10,
                displayColors: false,
                callbacks: {
                    title: (items) => items[0].label,
                    label: (item) => `${item.parsed.y} ${t('analytics.posts') ?? 'posts'}`,
                },
            },
        },
        scales: {
            x: {
                grid:   { display: false },
                ticks:  { color: tick, font: { size: 10 }, maxRotation: 45, minRotation: 45 },
                border: { color: axis },
            },
            y: {
                beginAtZero: true,
                ticks: {
                    color: tick,
                    font: { size: 11 },
                    precision: 0,
                    stepSize: 1,
                },
                grid:   { color: grid },
                border: { display: false },
            },
        },
    }), [t, grid, axis, tick]);

    return (
        <div>
            <PageHeader eyebrow={t('page.eyebrow.insights')} title={t('analytics.title')} />

            {loading ? (
                <div className="space-y-5">
                    <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
                        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-[118px] animate-pulse rounded-2xl bg-carbon-100" />)}
                    </div>
                    <div className="h-[360px] animate-pulse rounded-2xl bg-carbon-100" />
                </div>
            ) : data && chartData ? (
                <div className="space-y-5">
                    {/* Stat cards */}
                    <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
                        <KpiCard label={t('analytics.total')}     value={data.totals.total}     icon={Layers}        accent="neutral" />
                        <KpiCard label={t('analytics.published')} value={data.totals.published} icon={CheckCircle2}  accent="success" />
                        <KpiCard label={t('analytics.queued')}    value={data.totals.queued}    icon={CalendarClock} accent="info" />
                        <KpiCard label={t('analytics.errors')}    value={data.totals.errors}    icon={AlertTriangle} accent={data.totals.errors > 0 ? 'error' : 'neutral'} />
                    </div>

                    {/* Daily chart */}
                    <Panel title={t('analytics.daily')}>
                        <div className="h-[280px]" dir="ltr">
                            <Bar data={chartData} options={chartOptions} />
                        </div>
                    </Panel>
                </div>
            ) : (
                <div className="rounded-2xl border border-error-border bg-error-bg px-5 py-4 text-sm text-error">{t('analytics.loadFail')}</div>
            )}
        </div>
    );
}
