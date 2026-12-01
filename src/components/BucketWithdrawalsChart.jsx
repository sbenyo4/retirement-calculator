import React, { useMemo, useState, useRef } from 'react';
import { Bar } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale, LinearScale,
    BarElement, Title, Tooltip, Legend
} from 'chart.js';
import { Layers } from 'lucide-react';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

/**
 * Extracts one clean yearly row per retirement year from decumulation history.
 */
export function buildYearlyBucketRows(history) {
    if (!Array.isArray(history) || history.length === 0) return [];
    const decum = history.filter((h) => h.phase === 'decumulation');
    if (decum.length === 0) return [];

    // Group by retirement year index (calendarYear or rounded age) to handle depletion months cleanly
    const byYear = new Map();
    for (const h of decum) {
        const key = h.calendarYear ?? Math.round(h.age);
        const existing = byYear.get(key);
        if (!existing) {
            byYear.set(key, {
                year: h.calendarYear ?? Math.round(h.age),
                age: Math.round(h.age),
                safeWithdrawal: h.safeWithdrawal || 0,
                surplusWithdrawal: h.surplusWithdrawal || 0,
                safeRefill: h.safeRefill || 0,
                safeRefillTax: h.safeRefillTax || 0,
                safeBucket: h.safeBucket || 0,
                surplusBucket: h.surplusBucket || 0,
                balance: h.balance || 0,
                surplusRatePct: h.surplusRatePct,
            });
        } else {
            existing.safeWithdrawal += h.safeWithdrawal || 0;
            existing.surplusWithdrawal += h.surplusWithdrawal || 0;
            existing.safeRefill += h.safeRefill || 0;
            existing.safeRefillTax += h.safeRefillTax || 0;
            existing.safeBucket = h.safeBucket || 0;
            existing.surplusBucket = h.surplusBucket || 0;
            existing.balance = h.balance || 0;
            if (h.surplusRatePct !== undefined) existing.surplusRatePct = h.surplusRatePct;
        }
    }

    return Array.from(byYear.values()).map((row) => {
        const totalDraw = row.safeWithdrawal + row.surplusWithdrawal;
        let source = 'surplus';
        if (totalDraw < 1 && row.balance <= 0) {
            source = 'depleted';
        } else if (row.safeWithdrawal > 1 && row.surplusWithdrawal > 1) {
            source = 'mixed';
        } else if (row.safeWithdrawal > 1) {
            source = 'safe';
        }
        return {
            ...row,
            totalDraw,
            source,
            isDownYear: typeof row.surplusRatePct === 'number' && row.surplusRatePct < 0,
        };
    });
}

export default function BucketWithdrawalsChart({
    history,
    scenarioLabel,
    onSelectCrashYear,
    isHe,
    isLight,
    language,
}) {
    const [view, setView] = useState('withdrawals'); // 'withdrawals' | 'balances'
    const [hoveredIdx, setHoveredIdx] = useState(null);

    const rows = useMemo(() => buildYearlyBucketRows(history), [history]);
    const rowsRef = useRef(rows);
    rowsRef.current = rows;
    const isLightRef = useRef(isLight);
    isLightRef.current = isLight;

    // Inline Chart.js plugin: shades down/crash years with a rose column band + top % label
    const crashHighlightPlugin = useMemo(() => ({
        id: 'crashHighlight',
        beforeDatasetsDraw(chart) {
            const curRows = rowsRef.current;
            if (!curRows || curRows.length === 0) return;
            const { ctx, chartArea, scales } = chart;
            const xScale = scales.x;
            if (!xScale || !chartArea) return;

            const step = curRows.length > 1
                ? Math.abs(xScale.getPixelForValue(1) - xScale.getPixelForValue(0))
                : chartArea.width;
            const bandW = Math.max(8, step * 0.86);

            ctx.save();
            curRows.forEach((r, idx) => {
                if (!r.isDownYear) return;
                const cx = xScale.getPixelForValue(idx);
                ctx.fillStyle = isLightRef.current
                    ? 'rgba(244, 63, 94, 0.12)'
                    : 'rgba(244, 63, 94, 0.18)';
                ctx.fillRect(cx - bandW / 2, chartArea.top, bandW, chartArea.height);

                // Subtle top accent bar on the crash column
                ctx.fillStyle = 'rgba(244, 63, 94, 0.85)';
                ctx.fillRect(cx - bandW / 2, chartArea.top, bandW, 2.5);
            });
            ctx.restore();
        },
        afterDatasetsDraw(chart) {
            const curRows = rowsRef.current;
            if (!curRows || curRows.length === 0) return;
            const { ctx, chartArea, scales } = chart;
            const xScale = scales.x;
            if (!xScale || !chartArea) return;

            ctx.save();
            ctx.font = 'bold 9px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = isLightRef.current ? '#e11d48' : '#fda4af';

            curRows.forEach((r, idx) => {
                if (!r.isDownYear || typeof r.surplusRatePct !== 'number') return;
                const cx = xScale.getPixelForValue(idx);
                const label = `${Math.round(r.surplusRatePct)}%`;
                ctx.fillText(label, cx, chartArea.top + 4);
            });
            ctx.restore();
        },
    }), []);

    const summary = useMemo(() => {
        let safe = 0;
        let surplus = 0;
        let mixed = 0;
        let depleted = 0;
        for (const r of rows) {
            if (r.source === 'safe') safe++;
            else if (r.source === 'surplus') surplus++;
            else if (r.source === 'mixed') mixed++;
            else if (r.source === 'depleted') depleted++;
        }
        return { safe, surplus, mixed, depleted };
    }, [rows]);

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);
    const fmtShort = (v) => {
        const abs = Math.abs(v || 0);
        const sign = v < 0 ? '-' : '';
        const sym = isHe ? '₪' : '$';
        if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
        if (abs >= 1_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
        return `${sign}${sym}${Math.round(abs)}`;
    };

    const chartData = useMemo(() => {
        const labels = rows.map((r) => String(r.year));
        if (view === 'withdrawals') {
            return {
                labels,
                datasets: [
                    {
                        label: isHe ? 'משיכה מדלי בטוח' : 'From Safe Bucket',
                        data: rows.map((r) => Math.round(r.safeWithdrawal)),
                        backgroundColor: 'rgba(16, 185, 129, 0.85)',
                        borderColor: '#10b981',
                        borderWidth: 1,
                        borderRadius: 3,
                    },
                    {
                        label: isHe ? 'משיכה מדלי עודף' : 'From Surplus Bucket',
                        data: rows.map((r) => Math.round(r.surplusWithdrawal)),
                        backgroundColor: 'rgba(168, 85, 247, 0.80)',
                        borderColor: '#a855f7',
                        borderWidth: 1,
                        borderRadius: 3,
                    },
                ],
            };
        }
        return {
            labels,
            datasets: [
                {
                    label: isHe ? 'יתרת דלי בטוח' : 'Safe Bucket Balance',
                    data: rows.map((r) => Math.round(r.safeBucket)),
                    backgroundColor: 'rgba(16, 185, 129, 0.78)',
                    borderColor: '#10b981',
                    borderWidth: 1,
                    borderRadius: 3,
                },
                {
                    label: isHe ? 'יתרת דלי עודף' : 'Surplus Bucket Balance',
                    data: rows.map((r) => Math.round(r.surplusBucket)),
                    backgroundColor: 'rgba(168, 85, 247, 0.70)',
                    borderColor: '#a855f7',
                    borderWidth: 1,
                    borderRadius: 3,
                },
            ],
        };
    }, [rows, view, isHe]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        onClick: (evt, elements, chart) => {
            if (!onSelectCrashYear) return;
            let idx = elements?.[0]?.index;
            if (idx === undefined && chart?.scales?.x) {
                const xVal = chart.scales.x.getValueForPixel(evt.x);
                if (typeof xVal === 'number' && !isNaN(xVal)) {
                    const rounded = Math.round(xVal);
                    if (rounded >= 0 && rounded < rows.length) idx = rounded;
                }
            }
            if (idx === undefined) return;
            const r = rows[idx];
            if (r?.year) onSelectCrashYear(r.year);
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
                    font: { size: 10 },
                },
            },
            tooltip: {
                rtl: isHe,
                textDirection: isHe ? 'rtl' : 'ltr',
                callbacks: {
                    title: (items) => {
                        const idx = items[0]?.dataIndex;
                        const r = rows[idx];
                        if (!r) return '';
                        const rateStr = typeof r.surplusRatePct === 'number'
                            ? ` • ${isHe ? 'תשואת עודף' : 'Surplus'}: ${r.surplusRatePct >= 0 ? '+' : ''}${r.surplusRatePct.toFixed(1)}%`
                            : '';
                        return isHe
                            ? `שנת ${r.year} (גיל ${r.age})${rateStr}`
                            : `${r.year} (Age ${r.age})${rateStr}`;
                    },
                    label: (ctx) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y)}`,
                    afterBody: (items) => {
                        const idx = items[0]?.dataIndex;
                        const r = rows[idx];
                        if (!r) return '';
                        const lines = [];
                        if (view === 'withdrawals') {
                            lines.push(isHe
                                ? `יתרה בסוף שנה — בטוח: ${fmtShort(r.safeBucket)} | עודף: ${fmtShort(r.surplusBucket)}`
                                : `Year-end — Safe: ${fmtShort(r.safeBucket)} | Surplus: ${fmtShort(r.surplusBucket)}`);
                        } else {
                            lines.push(isHe
                                ? `משיכה בשנה זו — בטוח: ${fmtShort(r.safeWithdrawal)} | עודף: ${fmtShort(r.surplusWithdrawal)}`
                                : `Drawn — Safe: ${fmtShort(r.safeWithdrawal)} | Surplus: ${fmtShort(r.surplusWithdrawal)}`);
                        }
                        if (r.safeRefill > 100) {
                            const taxPart = r.safeRefillTax > 10
                                ? (isHe ? ` (מס: ${fmtShort(r.safeRefillTax)})` : ` (tax: ${fmtShort(r.safeRefillTax)})`)
                                : '';
                            lines.push(isHe
                                ? `↻ מילוי מחדש לדלי בטוח: +${fmtShort(r.safeRefill)}${taxPart}`
                                : `↻ Refill to Safe: +${fmtShort(r.safeRefill)}${taxPart}`);
                        }
                        return lines;
                    },
                },
            },
        },
        scales: {
            x: {
                stacked: true,
                ticks: {
                    color: (ctx) => (rows[ctx.index]?.isDownYear
                        ? (isLight ? '#e11d48' : '#fb7185')
                        : (isLight ? '#475569' : '#94a3b8')),
                    font: (ctx) => ({
                        size: 9.5,
                        weight: rows[ctx.index]?.isDownYear ? 'bold' : 'normal',
                    }),
                    maxRotation: 0,
                    autoSkip: true,
                },
                grid: { display: false },
            },
            y: {
                stacked: true,
                grace: '14%',
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 9.5 },
                    callback: (v) => {
                        const abs = Math.abs(v);
                        if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
                        if (abs >= 1_000) return `${Math.round(v / 1_000)}K`;
                        return String(v);
                    },
                },
                grid: { color: isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)' },
            },
        },
    }), [rows, view, isHe, isLight]); // eslint-disable-line react-hooks/exhaustive-deps

    const chartPlugins = useMemo(() => [crashHighlightPlugin], [crashHighlightPlugin]);

    if (rows.length === 0) return null;

    const hoveredRow = hoveredIdx !== null ? rows[hoveredIdx] : null;

    return (
        <div className={`rounded-xl p-3 border space-y-2.5 ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-black/20 border-white/10'}`}>
            {/* Header + View Switcher */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                    <Layers size={13} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                    <span className={`text-[11px] font-semibold truncate ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? 'מאיזה דלי מושכים כל שנה' : 'Annual Bucket Withdrawals'}
                    </span>
                    {scenarioLabel && (
                        <span className={`text-[9.5px] px-1.5 py-0.5 rounded-md font-medium whitespace-nowrap ${isLight ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-rose-500/15 text-rose-300 border border-rose-400/25'}`}>
                            {scenarioLabel}
                        </span>
                    )}
                </div>
                <div className={`inline-flex gap-0.5 p-0.5 rounded-lg ${isLight ? 'bg-slate-200/70' : 'bg-black/30'}`}>
                    {[
                        { id: 'withdrawals', label: isHe ? 'משיכות' : 'Withdrawals' },
                        { id: 'balances',    label: isHe ? 'יתרות דליים' : 'Balances' },
                    ].map((opt) => (
                        <button
                            key={opt.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setView(opt.id)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${view === opt.id
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : (isLight ? 'text-slate-600 hover:bg-white/70' : 'text-gray-300 hover:bg-white/10')}`}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Summary Pills */}
            <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-medium ${isLight ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-emerald-500/15 text-emerald-300'}`}>
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    {isHe ? `${summary.safe} שנים מדלי בטוח` : `${summary.safe} yrs Safe`}
                </span>
                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-medium ${isLight ? 'bg-purple-50 text-purple-700 border border-purple-200' : 'bg-purple-500/15 text-purple-300'}`}>
                    <span className="w-2 h-2 rounded-full bg-purple-500" />
                    {isHe ? `${summary.surplus} שנים מדלי עודף` : `${summary.surplus} yrs Surplus`}
                </span>
                {summary.mixed > 0 && (
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-medium ${isLight ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-amber-500/15 text-amber-300'}`}>
                        <span className="w-2 h-2 rounded-full bg-gradient-to-tr from-emerald-500 to-purple-500" />
                        {isHe ? `${summary.mixed} מעורבות` : `${summary.mixed} mixed`}
                    </span>
                )}
                {summary.depleted > 0 && (
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-medium ${isLight ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-rose-500/15 text-rose-300'}`}>
                        <span className="w-2 h-2 rounded-full bg-rose-500" />
                        {isHe ? `${summary.depleted} התרוקנות` : `${summary.depleted} depleted`}
                    </span>
                )}
            </div>

            {/* Interactive Year-by-Year Color Timeline Strip */}
            <div className="space-y-1">
                <div className="flex items-end gap-[2px] h-5" onMouseLeave={() => setHoveredIdx(null)}>
                    {rows.map((r, idx) => {
                        const isHovered = hoveredIdx === idx;
                        let bg = 'bg-purple-500/80';
                        if (r.source === 'safe') bg = 'bg-emerald-500';
                        else if (r.source === 'mixed') bg = 'bg-gradient-to-t from-emerald-500 to-purple-500';
                        else if (r.source === 'depleted') bg = 'bg-rose-500/85';

                        return (
                            <div
                                key={`${r.year}-${idx}`}
                                onMouseEnter={() => setHoveredIdx(idx)}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => onSelectCrashYear?.(r.year)}
                                className="flex-1 flex flex-col items-center gap-[2px] cursor-pointer h-full justify-end"
                            >
                                {r.isDownYear ? (
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" title={isHe ? 'שנת ירידה בשוק' : 'Down market year'} />
                                ) : r.safeRefill > 100 ? (
                                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" title={isHe ? 'מילוי מחדש לדלי בטוח' : 'Safe Bucket Refill'} />
                                ) : null}
                                <div
                                    className={`w-full rounded-[3px] transition-all ${bg} ${isHovered ? 'h-4 ring-1 ring-amber-400 brightness-110' : 'h-3'}`}
                                />
                            </div>
                        );
                    })}
                </div>
                <div className={`min-h-[16px] text-[10px] tabular-nums flex items-center justify-between gap-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    {hoveredRow ? (
                        <span className="truncate">
                            <strong className={isLight ? 'text-slate-700' : 'text-white'}>{hoveredRow.year}</strong>
                            {' '}({isHe ? `גיל ${hoveredRow.age}` : `Age ${hoveredRow.age}`})
                            {typeof hoveredRow.surplusRatePct === 'number' && (
                                <>
                                    {' • '}
                                    <span className={hoveredRow.surplusRatePct < 0 ? 'text-rose-400 font-semibold' : 'text-emerald-400'}>
                                        {hoveredRow.surplusRatePct >= 0 ? '+' : ''}{hoveredRow.surplusRatePct.toFixed(1)}%
                                    </span>
                                </>
                            )}
                            {' • '}
                            {isHe ? 'בטוח:' : 'Safe:'} <strong className="text-emerald-500">{fmtShort(hoveredRow.safeWithdrawal)}</strong>
                            {' | '}
                            {isHe ? 'עודף:' : 'Surplus:'} <strong className="text-purple-400">{fmtShort(hoveredRow.surplusWithdrawal)}</strong>
                            {hoveredRow.safeRefill > 100 && (
                                <>
                                    {' • '}
                                    <strong className="text-sky-400">
                                        {isHe ? `↻ מילוי +${fmtShort(hoveredRow.safeRefill)}` : `↻ Refill +${fmtShort(hoveredRow.safeRefill)}`}
                                    </strong>
                                </>
                            )}
                        </span>
                    ) : (
                        <>
                            <span>{rows[0]?.year} ({isHe ? `גיל ${rows[0]?.age}` : `Age ${rows[0]?.age}`})</span>
                            <span className="opacity-75">
                                {isHe ? 'נקודה אדומה = שנת ירידה • רחף לפירוט' : 'Red dot = down year • Hover for details'}
                            </span>
                            <span>{rows[rows.length - 1]?.year} ({isHe ? `גיל ${rows[rows.length - 1]?.age}` : `Age ${rows[rows.length - 1]?.age}`})</span>
                        </>
                    )}
                </div>
            </div>

            {/* Stacked Bar Chart */}
            <div className={`h-44 ${onSelectCrashYear ? 'cursor-pointer' : ''}`}>
                <Bar data={chartData} options={chartOptions} plugins={chartPlugins} />
            </div>
        </div>
    );
}
