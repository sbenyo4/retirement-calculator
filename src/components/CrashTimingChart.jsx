import React, { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import { CalendarClock } from 'lucide-react';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';

export default function CrashTimingChart({
    sweep,
    crashLabel,
    activeCrashYear,
    onSelectYear,
    isHe,
    isLight,
    language,
}) {
    const points = useMemo(() => sweep?.points || [], [sweep]);
    const normalEnd = sweep?.normalEnd || 0;
    const worstPoint = sweep?.worstPoint || null;
    const maxBenefitPoint = sweep?.maxBenefitPoint || null;

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);
    const fmtShort = (v) => {
        const abs = Math.abs(v || 0);
        const sign = v < 0 ? '-' : '';
        const sym = isHe ? '₪' : '$';
        if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
        if (abs >= 1_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
        return `${sign}${sym}${Math.round(abs)}`;
    };

    const activeIdx = useMemo(
        () => points.findIndex((p) => p.year === activeCrashYear),
        [points, activeCrashYear]
    );

    const chartData = useMemo(() => ({
        labels: points.map((p) => String(p.year)),
        datasets: [
            {
                label: isHe ? 'הבחירה שלך' : 'Your Choice',
                data: points.map((p) => Math.round(p.curEnd)),
                borderColor: '#10b981',
                backgroundColor: isLight ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.12)',
                pointBackgroundColor: points.map((_, i) => (i === activeIdx ? '#f59e0b' : '#10b981')),
                pointBorderColor: points.map((_, i) => (i === activeIdx ? '#ffffff' : '#10b981')),
                pointBorderWidth: points.map((_, i) => (i === activeIdx ? 2 : 1)),
                pointRadius: points.map((_, i) => (i === activeIdx ? 6 : 2.5)),
                pointHoverRadius: 6,
                tension: 0.25,
                fill: false,
            },
            {
                label: isHe ? 'בלי דלי (0)' : 'No Safe (0)',
                data: points.map((p) => Math.round(p.zeroEnd)),
                borderColor: '#f43f5e',
                borderDash: [5, 4],
                pointBackgroundColor: points.map((_, i) => (i === activeIdx ? '#f59e0b' : '#f43f5e')),
                pointBorderColor: points.map((_, i) => (i === activeIdx ? '#ffffff' : '#f43f5e')),
                pointBorderWidth: points.map((_, i) => (i === activeIdx ? 2 : 1)),
                pointRadius: points.map((_, i) => (i === activeIdx ? 5.5 : 2)),
                pointHoverRadius: 6,
                tension: 0.25,
                fill: false,
            },
            {
                label: isHe ? 'מצב רגיל (ללא משבר)' : 'Normal (No Crash)',
                data: points.map(() => Math.round(normalEnd)),
                borderColor: isLight ? 'rgba(100, 116, 139, 0.5)' : 'rgba(148, 163, 184, 0.55)',
                borderDash: [2, 3],
                borderWidth: 1.5,
                pointRadius: 0,
                pointHoverRadius: 0,
                fill: false,
            },
        ],
    }), [points, normalEnd, activeIdx, isHe, isLight]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        onClick: (evt, elements, chart) => {
            let idx = elements?.[0]?.index;
            if (idx === undefined && chart?.scales?.x) {
                const xVal = chart.scales.x.getValueForPixel(evt.x);
                if (typeof xVal === 'number' && !isNaN(xVal)) {
                    const rounded = Math.round(xVal);
                    if (rounded >= 0 && rounded < points.length) idx = rounded;
                }
            }
            if (idx === undefined) return;
            const pt = points[idx];
            if (pt && onSelectYear) onSelectYear(pt.year);
        },
        plugins: {
            legend: {
                display: true,
                position: 'top',
                labels: {
                    boxWidth: 10,
                    boxHeight: 10,
                    usePointStyle: true,
                    padding: 8,
                    color: isLight ? '#475569' : '#cbd5e1',
                    font: { size: 9.5 },
                },
            },
            tooltip: {
                rtl: isHe,
                textDirection: isHe ? 'rtl' : 'ltr',
                callbacks: {
                    title: (items) => {
                        const pt = points[items[0]?.dataIndex];
                        if (!pt) return '';
                        return isHe
                            ? `אם ${crashLabel} מתחיל ב-${pt.year}`
                            : `If ${crashLabel} starts in ${pt.year}`;
                    },
                    label: (ctx) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y)}`,
                    afterBody: (items) => {
                        const pt = points[items[0]?.dataIndex];
                        if (!pt) return '';
                        const sign = pt.savedVsZero >= 0 ? '+' : '';
                        return isHe
                            ? `יתרון הדלי הבטוח: ${sign}${fmtShort(pt.savedVsZero)}`
                            : `Safe Bucket edge: ${sign}${fmtShort(pt.savedVsZero)}`;
                    },
                },
            },
        },
        scales: {
            x: {
                title: {
                    display: true,
                    text: isHe ? 'שנת התחלת המשבר' : 'Crash Start Year',
                    color: isLight ? '#64748b' : '#94a3b8',
                    font: { size: 10 },
                },
                ticks: {
                    color: (ctx) => (ctx.index === activeIdx ? '#f59e0b' : (isLight ? '#475569' : '#94a3b8')),
                    font: (ctx) => ({ size: 9.5, weight: ctx.index === activeIdx ? 'bold' : 'normal' }),
                    maxRotation: 0,
                    autoSkip: true,
                },
                grid: { color: isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)' },
            },
            y: {
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 9.5 },
                    callback: (v) => {
                        const abs = Math.abs(v);
                        if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
                        if (abs >= 1_000) return `${Math.round(v / 1_000)}K`;
                        return String(v);
                    },
                },
                grid: { color: isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)' },
            },
        },
    }), [points, activeIdx, crashLabel, onSelectYear, isHe, isLight]); // eslint-disable-line react-hooks/exhaustive-deps

    if (points.length < 2) return null;

    return (
        <div className={`rounded-xl p-3 border space-y-2 ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-black/20 border-white/10'}`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                    <CalendarClock size={13} className={isLight ? 'text-rose-600' : 'text-rose-400'} />
                    <span className={`text-[11px] font-semibold truncate ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? `מתי ${crashLabel} הכי מסוכן? (יתרה סופית לפי שנת משבר)` : `When is ${crashLabel} most dangerous? (End Balance by Crash Year)`}
                    </span>
                </div>
                <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                    {isHe ? 'לחץ על שנה לקפיצה' : 'Click a year to jump'}
                </span>
            </div>

            {/* Key Insight Pills */}
            <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                {worstPoint && (
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onSelectYear?.(worstPoint.year)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition-colors border ${isLight
                            ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                            : 'bg-rose-500/15 text-rose-300 border-rose-400/25 hover:bg-rose-500/25'}`}
                    >
                        {isHe ? 'אזור סכנה מירבי:' : 'Worst year:'}{' '}
                        <strong>{worstPoint.year}</strong>{' '}
                        (<span dir="ltr" className="inline-block">{fmtShort(worstPoint.curEnd)}</span>)
                    </button>
                )}
                {maxBenefitPoint && maxBenefitPoint.savedVsZero > 500 && (
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onSelectYear?.(maxBenefitPoint.year)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition-colors border ${isLight
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25 hover:bg-emerald-500/25'}`}
                    >
                        {isHe ? 'מקסימום הגנת דלי:' : 'Peak shield:'}{' '}
                        <strong>{maxBenefitPoint.year}</strong>{' '}
                        (<span dir="ltr" className="inline-block">+{fmtShort(maxBenefitPoint.savedVsZero)}</span>)
                    </button>
                )}
            </div>

            <div className="h-44 cursor-pointer">
                <Line data={chartData} options={chartOptions} />
            </div>
        </div>
    );
}
