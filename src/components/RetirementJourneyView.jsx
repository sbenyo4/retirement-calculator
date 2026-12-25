import React, { useCallback, useEffect, useMemo, useState, useLayoutEffect, useRef } from 'react';
import {
    AlertTriangle,
    ArrowLeft,
    ArrowRight,
    CalendarRange,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Landmark,
    Sparkles,
    Table2,
    TrendingUp,
    Wallet,
} from 'lucide-react';
import { formatCurrency } from '../utils/formatters';
import { buildRetirementJourney } from '../utils/retirementJourney';
import { planReturnText } from '../utils/postPlanGrowth';
import { planAverageRates } from '../utils/planRates';
import { ValueViewToggle } from './common/ValueViewToggle';

function formatShortCurrency(amount, language, showPlus = false) {
    const n = Number(amount) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : (showPlus && n > 0 ? '+' : '');
    const isHe = language === 'he';
    if (abs >= 1_000_000) {
        const val = (abs / 1_000_000).toFixed(2);
        return isHe ? `\u200E${sign}${val}M\u200E\u00a0₪` : `${sign}$${val}M`;
    }
    if (abs >= 10_000) {
        const val = Math.round(abs / 1_000);
        return isHe ? `\u200E${sign}${val}K\u200E\u00a0₪` : `${sign}$${val}K`;
    }
    const rounded = Math.round(abs);
    if (isHe) {
        return `\u200E${sign}${rounded.toLocaleString('he-IL')}\u200E\u00a0₪`;
    }
    return `${sign}${formatCurrency(rounded, language)}`;
}

/** An age or a number of years as entered: 53.7 stays 53.7, never rounded to another age */
const fmtYears = (n) => String(Math.round((Number(n) || 0) * 10) / 10);

function formatSignedCurrency(amount, language) {
    const n = Math.round(Number(amount) || 0);
    const sign = n < 0 ? '-' : (n > 0 ? '+' : '');
    const abs = Math.abs(n);
    if (language === 'he') {
        return `\u200E${sign}${abs.toLocaleString('he-IL')}\u200E\u00a0₪`;
    }
    return `${sign}${formatCurrency(abs, language)}`;
}

const PHASE_META = {
    accumulation: {
        he: 'צבירה',
        en: 'Accumulation',
        pillLight: 'bg-blue-50 text-blue-700 border-blue-200',
        pillDark: 'bg-blue-500/15 text-blue-300 border-blue-400/30',
        bandLight: 'rgba(59, 130, 246, 0.055)',
        bandDark: 'rgba(59, 130, 246, 0.08)',
        accent: '#3b82f6',
    },
    bridge: {
        he: 'גישור / פרישה',
        en: 'Retirement Bridge',
        pillLight: 'bg-amber-50 text-amber-800 border-amber-200',
        pillDark: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
        bandLight: 'rgba(245, 158, 11, 0.065)',
        bandDark: 'rgba(245, 158, 11, 0.085)',
        accent: '#f59e0b',
    },
    pension: {
        he: 'תחילת פנסיה',
        en: 'Early Pension',
        pillLight: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        pillDark: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
        bandLight: 'rgba(16, 185, 129, 0.06)',
        bandDark: 'rgba(16, 185, 129, 0.08)',
        accent: '#10b981',
    },
};

function statusBadgeMeta(status, isHe, isLight) {
    if (status === 'deficit') {
        return {
            label: isHe ? 'גירעון' : 'Deficit',
            cls: isLight ? 'bg-rose-100 text-rose-700 border-rose-200' : 'bg-rose-500/20 text-rose-300 border-rose-400/30',
            dot: 'bg-rose-500',
        };
    }
    if (status === 'tight') {
        return {
            label: isHe ? 'גבולי' : 'Tight',
            cls: isLight ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-amber-500/20 text-amber-300 border-amber-400/30',
            dot: 'bg-amber-500',
        };
    }
    if (status === 'healthy') {
        return {
            label: isHe ? 'מאוזן' : 'On track',
            cls: isLight ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
            dot: 'bg-emerald-500',
        };
    }
    return {
        label: isHe ? 'צבירה' : 'Saving',
        cls: isLight ? 'bg-blue-100 text-blue-700 border-blue-200' : 'bg-blue-500/20 text-blue-300 border-blue-400/30',
        dot: 'bg-blue-500',
    };
}

const CHART_MIN_WIDTH = 960;

/** Drawing width that fills the element; below the minimum the whole chart shrinks instead. */
function useChartWidth() {
    const ref = useRef(null);
    const [width, setWidth] = useState(CHART_MIN_WIDTH);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const measure = () => setWidth(Math.max(CHART_MIN_WIDTH, el.clientWidth));
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    return [ref, width];
}

const fmtAverage = (rate) => `${Math.round(rate * 100) / 100}%`;

/**
 * Full-width SVG Capital & Milestones Timeline across Accumulation -> Bridge -> Early Pension.
 * Supports mouse hover/click AND keyboard Left/Right arrow navigation.
 */
function JourneyTimelineChart({
    rows,
    summary,
    inputs,
    hasBuckets,
    selectedYear,
    hoveredYear,
    onHoverYear,
    onSelectYear,
    isLight,
    isHe,
    language,
}) {
    const [chartRef, W] = useChartWidth();
    const H = 300;
    const padL = 62;
    const padR = 20;
    const padTop = 50;
    const padBot = 72;
    const plotW = W - padL - padR;
    const plotH = H - padTop - padBot;

    const maxBal = Math.max(1, ...rows.map((r) => r.balanceAtAge || 0));
    const count = rows.length;
    const xOfIdx = (idx) => (count <= 1 ? padL + plotW / 2 : padL + (idx / (count - 1)) * plotW);
    const yOf = (val) => padTop + (1 - Math.max(0, val) / maxBal) * plotH;

    const phaseRanges = useMemo(() => {
        const bands = [];
        for (let i = 0; i < rows.length; i++) {
            const p = rows[i].phase;
            const prev = bands[bands.length - 1];
            if (!prev || prev.phase !== p) {
                bands.push({ phase: p, startIdx: i, endIdx: i });
            } else {
                prev.endIdx = i;
            }
        }
        return bands;
    }, [rows]);

    // 4 logical timeline segments matching the vertical milestone dividers:
    // accumulation | bridge | post-bridge early pension (< officialAge) | official pension (67+)
    const chartSegments = useMemo(() => {
        const offIdx = rows.findIndex((r) => r.milestones.some((m) => m.key === 'official_age'));
        const segs = [];
        const getSegKey = (row, idx) => {
            if (row.phase === 'accumulation') return 'accumulation';
            if (row.phase === 'bridge') return 'bridge';
            if (offIdx >= 0 && idx >= offIdx) return 'official_pension';
            return 'early_pension';
        };
        for (let i = 0; i < rows.length; i++) {
            const key = getSegKey(rows[i], i);
            const prev = segs[segs.length - 1];
            if (!prev || prev.key !== key) {
                segs.push({ key, phase: rows[i].phase, startIdx: i, endIdx: i });
            } else {
                prev.endIdx = i;
            }
        }
        return segs.map((seg) => {
            const slice = rows.slice(seg.startIdx, seg.endIdx + 1);
            const n = Math.max(1, slice.length);
            if (seg.key === 'accumulation') {
                const totalContrib = slice.reduce((s, r) => s + (r.yearlyContribution || 0), 0);
                const avgMonthlyContrib = Math.round(slice.reduce((s, r) => s + (r.monthlyContribution || 0), 0) / n);
                return {
                    ...seg,
                    isAccum: true,
                    totalNetFlow: Math.round(totalContrib),
                    avgMonthlyIncome: avgMonthlyContrib,
                };
            }
            const totalNetFlow = Math.round(slice.reduce((s, r) => s + ((r.monthlyGap ?? 0) * r.periodMonths), 0));
            const avgMonthlyIncome = Math.round(slice.reduce((s, r) => s + (r.totalMonthlyIncome ?? 0) * r.periodMonths, 0)
                / Math.max(1, slice.reduce((s, r) => s + r.periodMonths, 0)));
            return {
                ...seg,
                isAccum: false,
                totalNetFlow,
                avgMonthlyIncome,
            };
        });
    }, [rows]);

    const postPlanGrowth = summary?.postPlanGrowth;
    const planRates = useMemo(() => planAverageRates(inputs || {}), [inputs]);
    // Without buckets one series of yearly rates covers the plan, so its average is written once across it
    const planEndIdx = rows.findLastIndex((r) => r.phase === 'accumulation' || r.phase === 'bridge');
    const planRateText = planRates.whole?.variable && planEndIdx >= 0
        ? (isHe ? `תשואה משתנה · ממוצע ${fmtAverage(planRates.whole.rate)}` : `Variable return · average ${fmtAverage(planRates.whole.rate)}`)
        : null;
    const formatRateLabel = useCallback((segKey, fromAge, toAge) => {
        const fmtPct = (v) => {
            const n = parseFloat(v);
            if (!Number.isFinite(n)) return '0%';
            return `${Number.isInteger(n) ? n : Math.round(n * 10) / 10}%`;
        };
        const annual = parseFloat(inputs?.annualReturnRate) || 0;
        const safeRate = parseFloat(inputs?.bucketSafeRate);
        const surplusRate = parseFloat(inputs?.bucketSurplusRate ?? inputs?.annualReturnRate);
        if (planRateText && (segKey === 'accumulation' || segKey === 'bridge')) return '';
        if (segKey === 'accumulation') {
            const { accumulation } = planRates;
            if (accumulation?.variable) return isHe ? `ממוצע ${fmtAverage(accumulation.rate)}` : `avg ${fmtAverage(accumulation.rate)}`;
            return fmtPct(annual);
        }
        if (segKey === 'bridge' && (planRates.safe?.variable || planRates.surplus?.variable)) {
            const part = ({ rate, variable }) => (variable ? `${isHe ? 'ממוצע' : 'avg'} ${fmtAverage(rate)}` : fmtPct(rate));
            return isHe
                ? `משתנה · בטוח ${part(planRates.safe)} · עודף ${part(planRates.surplus)}`
                : `Variable · Safe ${part(planRates.safe)} · Surplus ${part(planRates.surplus)}`;
        }
        if (segKey === 'bridge') {
            if (hasBuckets && Number.isFinite(safeRate) && Number.isFinite(surplusRate) && Math.abs(safeRate - surplusRate) > 0.01) {
                return isHe
                    ? `בטוח ${fmtPct(safeRate)} · עודף ${fmtPct(surplusRate)}`
                    : `Safe ${fmtPct(safeRate)} · Surplus ${fmtPct(surplusRate)}`;
            }
            return fmtPct(annual);
        }
        const { startAge, pensionRatePct } = postPlanGrowth;
        if (fromAge >= startAge) return fmtPct(pensionRatePct);
        const planText = planReturnText(inputs, isHe);
        if (toAge < startAge) return planText;
        return isHe ? `${planText} · מגיל ${startAge} ${fmtPct(pensionRatePct)}` : `${planText} · from ${startAge} ${fmtPct(pensionRatePct)}`;
    }, [inputs, postPlanGrowth, hasBuckets, isHe, planRates, planRateText]);

    const linePath = rows
        .map((r, i) => `${i === 0 ? 'M' : 'L'}${xOfIdx(i).toFixed(1)},${yOf(r.balanceAtAge).toFixed(1)}`)
        .join(' ');
    const areaPath = `${linePath} L${xOfIdx(count - 1).toFixed(1)},${(padTop + plotH).toFixed(1)} L${xOfIdx(0).toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;

    const safeLinePath = hasBuckets
        ? rows.map((r, i) => ({ r, i })).filter(({ r }) => r.hasBuckets).map(({ r, i }, n) => `${n === 0 ? 'M' : 'L'}${xOfIdx(i).toFixed(1)},${yOf(r.safeBucketAtAge || 0).toFixed(1)}`).join(' ')
        : null;

    const markers = useMemo(() => {
        const out = [];
        const retIdx = rows.findIndex((r) => r.milestones.some((m) => m.key === 'ret_start'));
        if (retIdx >= 0) {
            out.push({
                idx: retIdx,
                color: isLight ? '#d97706' : '#fbbf24',
                bg: isLight ? '#fffbeb' : 'rgba(120, 53, 15, 0.85)',
                label: isHe ? `פרישה · ${fmtYears(summary.retirementAge)}` : `Retire · ${fmtYears(summary.retirementAge)}`,
            });
        }
        const bridgeEndIdx = rows.findIndex((r) => r.milestones.some((m) => m.key === 'bridge_end'));
        if (bridgeEndIdx >= 0 && bridgeEndIdx !== retIdx) {
            out.push({
                idx: bridgeEndIdx,
                color: isLight ? '#059669' : '#34d399',
                bg: isLight ? '#ecfdf5' : 'rgba(6, 78, 59, 0.85)',
                label: isHe ? `סיום גישור · ${fmtYears(summary.endAge)}` : `Bridge end · ${fmtYears(summary.endAge)}`,
            });
        }
        const offIdx = rows.findIndex((r) => r.milestones.some((m) => m.key === 'official_age'));
        if (offIdx >= 0 && offIdx !== bridgeEndIdx && offIdx !== retIdx) {
            out.push({
                idx: offIdx,
                color: isLight ? '#7c3aed' : '#a78bfa',
                bg: isLight ? '#f5f3ff' : 'rgba(76, 29, 149, 0.85)',
                label: isHe ? `פנסיה · ${rows[offIdx].ageInt}` : `Pension · ${rows[offIdx].ageInt}`,
            });
        }
        return out;
    }, [rows, summary.retirementAge, summary.endAge, isLight, isHe]);

    const selectedIdx = rows.findIndex((r) => r.year === selectedYear);
    const hoveredIdx = hoveredYear != null ? rows.findIndex((r) => r.year === hoveredYear) : -1;

    const handlePointer = (clientX, rect) => {
        if (!rect || rect.width <= 0 || count === 0) return;
        const relX = ((clientX - rect.left) / rect.width) * W;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < count; i++) {
            const dist = Math.abs(xOfIdx(i) - relX);
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = i;
            }
        }
        onHoverYear(rows[bestIdx].year);
    };

    const yTicks = [0, 0.5, 1];
    const xStep = Math.max(1, Math.ceil(count / 12));

    return (
        <div className="relative select-none">
            <div
                ref={chartRef}
                tabIndex={0}
                role="slider"
                aria-label={isHe ? 'בחר שנה בציר הזמן' : 'Select year on timeline'}
                aria-valuemin={rows[0]?.year}
                aria-valuemax={rows[rows.length - 1]?.year}
                aria-valuenow={selectedYear ?? rows[0]?.year}
                onMouseMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
                onMouseLeave={() => onHoverYear(null)}
                onClick={() => {
                    if (hoveredYear != null) onSelectYear(hoveredYear);
                }}
                className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 rounded-lg"
            >
                <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto overflow-visible" dir="ltr">
                    <defs>
                        <linearGradient id="rcJourneyAreaGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={isLight ? '#2563eb' : '#60a5fa'} stopOpacity="0.28" />
                            <stop offset="100%" stopColor={isLight ? '#2563eb' : '#60a5fa'} stopOpacity="0.02" />
                        </linearGradient>
                    </defs>

                    {/* Phase shaded background bands */}
                    {phaseRanges.map((b) => {
                        const x1 = b.startIdx === 0 ? padL : (xOfIdx(b.startIdx - 1) + xOfIdx(b.startIdx)) / 2;
                        const x2 = b.endIdx === count - 1 ? padL + plotW : (xOfIdx(b.endIdx) + xOfIdx(b.endIdx + 1)) / 2;
                        const meta = PHASE_META[b.phase];
                        const width = Math.max(0, x2 - x1);
                        return (
                            <g key={`${b.phase}_${b.startIdx}`}>
                                <rect
                                    x={x1}
                                    y={padTop}
                                    width={width}
                                    height={plotH}
                                    fill={isLight ? meta.bandLight : meta.bandDark}
                                />
                                {width > 64 && (
                                    <text
                                        x={x1 + width / 2}
                                        y={padTop + 14}
                                        textAnchor="middle"
                                        fontSize="10"
                                        fontWeight="600"
                                        fill={meta.accent}
                                        opacity={isLight ? 0.85 : 0.9}
                                    >
                                        {isHe ? meta.he : meta.en}
                                    </text>
                                )}
                            </g>
                        );
                    })}

                    {/* Segment summary annotations: top = total (income - expenses), bottom row 1 = avg monthly income, bottom row 2 = uniform rate row */}
                    {chartSegments.map((seg) => {
                        const x1 = seg.startIdx === 0 ? padL : (xOfIdx(seg.startIdx - 1) + xOfIdx(seg.startIdx)) / 2;
                        const x2 = seg.endIdx === count - 1 ? padL + plotW : (xOfIdx(seg.endIdx) + xOfIdx(seg.endIdx + 1)) / 2;
                        const width = Math.max(0, x2 - x1);
                        const cx = x1 + width / 2;
                        const rateText = formatRateLabel(seg.key, rows[seg.startIdx].ageInt, rows[seg.endIdx].ageInt);
                        const showRate = width >= 44;
                        const rateY = H - 5;
                        const avgY = H - 20;

                        if (seg.isAccum) {
                            return showRate ? (
                                <text
                                    key={`seg_rate_${seg.key}_${seg.startIdx}`}
                                    textAnchor="middle"
                                    fontSize="9.5"
                                    fontWeight="600"
                                    fill={isLight ? '#64748b' : '#94a3b8'}
                                >
                                    {planRates.accumulation?.variable && (
                                        <tspan x={cx} y={avgY}>{isHe ? 'משתנה' : 'Variable'}</tspan>
                                    )}
                                    <tspan x={cx} y={rateY}>{rateText}</tspan>
                                </text>
                            ) : null;
                        }
                        if (width < 58) return null;
                        const topText = isHe
                            ? `נטו: ${formatShortCurrency(seg.totalNetFlow, language, true)}`
                            : `Net: ${formatShortCurrency(seg.totalNetFlow, language, true)}`;
                        const botText = isHe
                            ? `ממוצע ${formatShortCurrency(seg.avgMonthlyIncome, language)}/ח׳`
                            : `Avg ${formatShortCurrency(seg.avgMonthlyIncome, language)}/mo`;
                        const topColor = seg.totalNetFlow >= 0
                            ? (isLight ? '#047857' : '#6ee7b7')
                            : (isLight ? '#be123c' : '#fda4af');
                        const botColor = isLight ? '#1d4ed8' : '#7dd3fc';
                        return (
                            <g key={`seg_stats_${seg.key}_${seg.startIdx}`}>
                                <text
                                    x={cx}
                                    y={padTop - 8}
                                    textAnchor="middle"
                                    fontSize="10.5"
                                    fontWeight="700"
                                    fill={topColor}
                                >
                                    {topText}
                                </text>
                                <text
                                    x={cx}
                                    y={avgY}
                                    textAnchor="middle"
                                    fontSize="10.5"
                                    fontWeight="700"
                                    fill={botColor}
                                >
                                    {botText}
                                </text>
                                {showRate && (
                                    <text
                                        x={cx}
                                        y={rateY}
                                        textAnchor="middle"
                                        fontSize="9.5"
                                        fontWeight="600"
                                        fill={isLight ? '#64748b' : '#94a3b8'}
                                    >
                                        {rateText}
                                    </text>
                                )}
                            </g>
                        );
                    })}

                    {planRateText && (
                        <text
                            data-testid="journey-plan-rate"
                            x={(padL + (planEndIdx === count - 1 ? padL + plotW : (xOfIdx(planEndIdx) + xOfIdx(planEndIdx + 1)) / 2)) / 2}
                            y={H - 5}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="600"
                            fill={isLight ? '#64748b' : '#94a3b8'}
                        >
                            {planRateText}
                        </text>
                    )}

                    {/* Horizontal grid & Y axis labels */}
                    {yTicks.map((f) => {
                        const y = yOf(maxBal * f);
                        return (
                            <g key={f}>
                                <line
                                    x1={padL}
                                    x2={padL + plotW}
                                    y1={y}
                                    y2={y}
                                    stroke={isLight ? '#e2e8f0' : 'rgba(255,255,255,0.08)'}
                                    strokeDasharray={f === 0 ? undefined : '3 3'}
                                />
                                <text
                                    x={padL - 8}
                                    y={y + 3.5}
                                    textAnchor="end"
                                    fontSize="10"
                                    fill={isLight ? '#64748b' : '#94a3b8'}
                                >
                                    {formatShortCurrency(maxBal * f, language)}
                                </text>
                            </g>
                        );
                    })}

                    {/* Area + Main Balance Line */}
                    <path d={areaPath} fill="url(#rcJourneyAreaGrad)" />
                    <path
                        d={linePath}
                        fill="none"
                        stroke={isLight ? '#2563eb' : '#60a5fa'}
                        strokeWidth="2.4"
                        strokeLinejoin="round"
                    />

                    {/* Optional Safe Bucket sub-line */}
                    {safeLinePath && (
                        <path
                            d={safeLinePath}
                            fill="none"
                            stroke={isLight ? '#0d9488' : '#2dd4bf'}
                            strokeWidth="1.5"
                            strokeDasharray="4 3"
                            opacity="0.8"
                        />
                    )}

                    {/* Vertical milestone lines */}
                    {markers.map((m, idx) => {
                        const x = xOfIdx(m.idx);
                        const labelW = Math.max(66, m.label.length * 6.2 + 14);
                        const pillX = Math.max(padL, Math.min(padL + plotW - labelW, x - labelW / 2));
                        return (
                            <g key={idx}>
                                <line
                                    x1={x}
                                    x2={x}
                                    y1={padTop}
                                    y2={padTop + plotH}
                                    stroke={m.color}
                                    strokeWidth="1.4"
                                    strokeDasharray="4 3"
                                />
                                <rect
                                    x={pillX}
                                    y={4}
                                    width={labelW}
                                    height={19}
                                    rx="9.5"
                                    fill={m.bg}
                                    stroke={m.color}
                                    strokeWidth="1"
                                />
                                <text
                                    x={pillX + labelW / 2}
                                    y={16.5}
                                    textAnchor="middle"
                                    fontSize="10"
                                    fontWeight="600"
                                    fill={m.color}
                                >
                                    {m.label}
                                </text>
                            </g>
                        );
                    })}

                    {/* Accumulated balance callouts at Start (today), every milestone, and End of chart */}
                    {(() => {
                        const pointMap = new Map();
                        const addPoint = (idx, color) => {
                            if (idx < 0 || idx >= count) return;
                            if (!pointMap.has(idx)) pointMap.set(idx, { idx, color });
                        };
                        addPoint(0, isLight ? '#2563eb' : '#60a5fa');
                        markers.forEach((m) => addPoint(m.idx, m.color));
                        addPoint(count - 1, isLight ? '#2563eb' : '#60a5fa');

                        const sorted = Array.from(pointMap.values()).sort((a, b) => a.idx - b.idx);
                        const placedRects = [];

                        return sorted.map((pt) => {
                            const row = rows[pt.idx];
                            const x = xOfIdx(pt.idx);
                            const balVal = row.balanceAtAge;
                            const y = yOf(row.balanceAtAge);
                            const valText = formatShortCurrency(balVal, language);
                            const pillW = Math.max(48, valText.length * 6.0 + 12);
                            const pillH = 16;
                            const pillX = Math.max(padL + 2, Math.min(padL + plotW - pillW - 2, x - pillW / 2));

                            const aboveY = Math.max(padTop + 2, y - pillH - 8);
                            const belowY = Math.min(padTop + plotH - pillH - 2, y + 9);
                            const overlapsAny = (candY) => placedRects.some((r) => (
                                pillX < r.right + 6 &&
                                (pillX + pillW) > r.left - 6 &&
                                candY < r.bottom + 4 &&
                                (candY + pillH) > r.top - 4
                            ));

                            // Prefer below for the very first point (stays clear of Y-axis labels) or when near top ceiling;
                            // otherwise prefer above and flip below if overlapping a previously placed pill.
                            const nearTop = (y - pillH - 8) < (padTop + 14);
                            let pillY = (pt.idx === 0 || nearTop) ? belowY : aboveY;
                            if (overlapsAny(pillY)) {
                                pillY = pillY === aboveY ? belowY : aboveY;
                            }
                            placedRects.push({
                                left: pillX,
                                right: pillX + pillW,
                                top: pillY,
                                bottom: pillY + pillH,
                            });

                            return (
                                <g key={`bal_pt_${pt.idx}`} pointerEvents="none">
                                    <circle
                                        cx={x}
                                        cy={y}
                                        r="3.5"
                                        fill={pt.color}
                                        stroke={isLight ? '#ffffff' : '#0f172a'}
                                        strokeWidth="1.5"
                                    />
                                    <rect
                                        x={pillX}
                                        y={pillY}
                                        width={pillW}
                                        height={pillH}
                                        rx="4"
                                        fill={isLight ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.88)'}
                                        stroke={pt.color}
                                        strokeWidth="0.9"
                                    />
                                    <text
                                        x={pillX + pillW / 2}
                                        y={pillY + 11.2}
                                        textAnchor="middle"
                                        fontSize="9.5"
                                        fontWeight="700"
                                        fill={isLight ? '#0f172a' : '#f8fafc'}
                                    >
                                        {valText}
                                    </text>
                                </g>
                            );
                        });
                    })()}

                    {/* Per-year status & event dots along bottom rail */}
                    {rows.map((r, i) => {
                        const x = xOfIdx(i);
                        const hasEvents = r.events.length > 0;
                        const isSelected = r.year === selectedYear;
                        const statusColor =
                            r.status === 'deficit' ? '#f43f5e'
                                : r.status === 'tight' ? '#f59e0b'
                                    : r.status === 'healthy' ? '#10b981'
                                        : '#3b82f6';
                        return (
                            <g key={r.year}>
                                <rect
                                    x={x - 3}
                                    y={padTop + plotH + 2}
                                    width={6}
                                    height={isSelected ? 6 : 4}
                                    rx="1.5"
                                    fill={statusColor}
                                    opacity={isSelected ? 1 : 0.72}
                                />
                                {hasEvents && (
                                    <circle
                                        cx={x}
                                        cy={yOf(r.balanceAtAge)}
                                        r={isSelected ? 5 : 3.5}
                                        fill={r.events.some((e) => e.isExpense) ? '#f43f5e' : '#10b981'}
                                        stroke={isLight ? '#ffffff' : '#0f172a'}
                                        strokeWidth="1.4"
                                    />
                                )}
                                {((i % xStep === 0 && (count - 1 - i) >= Math.max(1, xStep * 0.6)) || i === count - 1) && (
                                    <text
                                        x={x}
                                        y={padTop + plotH + 22}
                                        textAnchor="middle"
                                        fontSize="10"
                                        fill={isLight ? '#64748b' : '#94a3b8'}
                                    >
                                        {r.year} ({r.ageInt})
                                    </text>
                                )}
                            </g>
                        );
                    })}

                    {/* Subtle hover guide when hovering a different year */}
                    {hoveredIdx >= 0 && hoveredIdx !== selectedIdx && (
                        <g opacity="0.55">
                            <line
                                x1={xOfIdx(hoveredIdx)}
                                x2={xOfIdx(hoveredIdx)}
                                y1={padTop}
                                y2={padTop + plotH}
                                stroke={isLight ? '#64748b' : '#cbd5e1'}
                                strokeWidth="1"
                                strokeDasharray="3 3"
                            />
                            <circle
                                cx={xOfIdx(hoveredIdx)}
                                cy={yOf(rows[hoveredIdx].balanceAtAge)}
                                r="4"
                                fill={isLight ? '#ffffff' : '#0f172a'}
                                stroke={isLight ? '#64748b' : '#cbd5e1'}
                                strokeWidth="2"
                            />
                        </g>
                    )}

                    {/* Active selected year crosshair (solid + prominent ring) */}
                    {selectedIdx >= 0 && (
                        <g>
                            <line
                                x1={xOfIdx(selectedIdx)}
                                x2={xOfIdx(selectedIdx)}
                                y1={padTop}
                                y2={padTop + plotH}
                                stroke={isLight ? '#4f46e5' : '#818cf8'}
                                strokeWidth="1.8"
                            />
                            <circle
                                cx={xOfIdx(selectedIdx)}
                                cy={yOf(rows[selectedIdx].balanceAtAge)}
                                r="6.5"
                                fill={isLight ? '#4f46e5' : '#818cf8'}
                                opacity="0.22"
                            />
                            <circle
                                cx={xOfIdx(selectedIdx)}
                                cy={yOf(rows[selectedIdx].balanceAtAge)}
                                r="4.8"
                                fill={isLight ? '#ffffff' : '#0f172a'}
                                stroke={isLight ? '#4f46e5' : '#818cf8'}
                                strokeWidth="2.5"
                            />
                        </g>
                    )}
                </svg>
            </div>
        </div>
    );
}

/**
 * Rich, full-width Selected Year Status Card showing Income vs Expenses,
 * Capital flow, Buckets, and Events/Milestones.
 */
function SelectedYearCard({
    row,
    rowIndex,
    totalRows,
    hasBudget,
    isLight,
    isHe,
    language,
    onPrev,
    onNext,
    quickJumps,
    onJumpYear,
}) {
    const cardCls = isLight
        ? 'bg-white border border-slate-200/90 shadow-sm'
        : 'bg-slate-900/65 border border-white/10';
    const subCardCls = isLight
        ? 'bg-slate-50/90 border border-slate-200/80'
        : 'bg-white/[0.04] border border-white/10';
    const textPrimary = isLight ? 'text-slate-900' : 'text-white';
    const textMuted = isLight ? 'text-slate-500' : 'text-slate-400';
    const navBtnCls = isLight
        ? 'inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed transition-colors'
        : 'inline-flex items-center justify-center w-8 h-8 rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/15 disabled:opacity-35 disabled:cursor-not-allowed transition-colors';

    const fmt = (val) => formatCurrency(Math.round(val || 0), language);
    const phaseMeta = PHASE_META[row.phase];
    const statusMeta = statusBadgeMeta(row.status, isHe, isLight);
    const netBalanceDelta = row.endBalance - row.startBalance;

    const totalMonthlyIncome = row.totalMonthlyIncome ?? 0;
    const totalMonthlyExpense = row.monthlyExpense ?? row.targetMonthlyIncome ?? 0;
    // The last plan year may be only a few months long: its totals cover those months, like its withdrawal
    const months = row.periodMonths;
    const perPeriod = months < 12 ? (isHe ? `ל-${months} חודשים` : `for ${months} mos`) : (isHe ? '/שנה' : '/yr');
    const totalYearlyIncome = totalMonthlyIncome * months;
    const totalYearlyExpense = totalMonthlyExpense * months;
    const monthlyGap = row.monthlyGap ?? (totalMonthlyIncome - totalMonthlyExpense);
    const yearlyGap = monthlyGap * months;

    const maxBar = Math.max(1, totalMonthlyIncome, totalMonthlyExpense);
    const incomeBarPct = Math.min(100, Math.round((totalMonthlyIncome / maxBar) * 100));
    const expenseBarPct = Math.min(100, Math.round((totalMonthlyExpense / maxBar) * 100));
    const expenseRatioPct = totalMonthlyIncome > 0
        ? Math.round((totalMonthlyExpense / totalMonthlyIncome) * 100)
        : null;

    const incomeSourcesList = useMemo(() => {
        if (row.phase === 'accumulation') return [];
        const items = [];
        if ((row.portfolioNetMonthly || 0) > 0) {
            items.push({
                key: 'portfolio',
                label: isHe ? 'משיכה מהתיק (נטו)' : 'Portfolio withdrawal (net)',
                monthly: row.portfolioNetMonthly,
                color: 'bg-amber-500',
            });
        }
        if (Array.isArray(row.activePensionSources) && row.activePensionSources.length > 0) {
            row.activePensionSources.forEach((src, idx) => {
                if ((src.netMonthly || 0) <= 0) return;
                const isNI = src.type === 'nationalInsurance';
                items.push({
                    key: `ps_${src.id || idx}`,
                    label: isHe ? src.name : src.nameEn,
                    monthly: src.netMonthly,
                    grossMonthly: src.grossMonthly,
                    color: isNI ? 'bg-indigo-500' : (idx % 2 === 0 ? 'bg-purple-500' : 'bg-fuchsia-500'),
                });
            });
        } else {
            if ((row.pensionNetMonthly || 0) > 0) {
                items.push({
                    key: 'pension',
                    label: isHe ? 'קצבת פנסיה (נטו)' : 'Pension annuity (net)',
                    monthly: row.pensionNetMonthly,
                    color: 'bg-purple-500',
                });
            }
            if ((row.niMonthly || 0) > 0) {
                items.push({
                    key: 'ni',
                    label: isHe ? 'ביטוח לאומי' : 'National Insurance',
                    monthly: row.niMonthly,
                    color: 'bg-indigo-500',
                });
            }
        }
        if ((row.additionalIncomeMonthly || 0) > 0) {
            items.push({
                key: 'additional',
                label: isHe ? 'הכנסה נוספת' : 'Additional income',
                monthly: row.additionalIncomeMonthly,
                color: 'bg-cyan-500',
            });
        }
        return items;
    }, [row, isHe]);

    const safePct = row.hasBuckets && row.endBalance > 0
        ? Math.round(((row.safeBucket || 0) / row.endBalance) * 100)
        : 0;

    const statusTooltip = row.statusReason === 'over_ratio' && row.expenseRatioPct != null
        ? (isHe ? `הוצאות ${row.expenseRatioPct}% מההכנסות (מעל סף ${row.budgetTargetPct}%)` : `Expenses ${row.expenseRatioPct}% of income (above ${row.budgetTargetPct}% target)`)
        : row.statusReason === 'below_target'
            ? (isHe ? 'ההכנסה בפועל נמוכה מ-95% מיעד המשיכה' : 'Actual income is below 95% of withdrawal target')
            : row.statusReason === 'depleted'
                ? (isHe ? 'ההון אזל בשנה זו' : 'Capital depleted this year')
                : undefined;

    return (
        <div
            data-testid="journey-selected-year-card"
            className={`${cardCls} rounded-2xl overflow-hidden`}
        >
            {/* Card Header with Year Navigation + Quick Phase Jumps */}
            <div className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3 ${isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-white/[0.03] border-white/10'}`}>
                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-1.5" dir="ltr">
                        <button
                            type="button"
                            onClick={onPrev}
                            disabled={rowIndex <= 0}
                            data-testid="journey-prev-year-btn"
                            className={navBtnCls}
                            title={isHe ? 'שנה קודמת (חץ שמאלה)' : 'Previous year (Left arrow)'}
                            aria-label={isHe ? 'שנה קודמת' : 'Previous year'}
                        >
                            <ChevronLeft size={16} />
                        </button>
                        <button
                            type="button"
                            onClick={onNext}
                            disabled={rowIndex >= totalRows - 1}
                            data-testid="journey-next-year-btn"
                            className={navBtnCls}
                            title={isHe ? 'שנה הבאה (חץ ימינה)' : 'Next year (Right arrow)'}
                            aria-label={isHe ? 'שנה הבאה' : 'Next year'}
                        >
                            <ChevronRight size={16} />
                        </button>
                    </div>

                    <div className="flex items-center gap-2 tabular-nums">
                        <span className={`text-2xl font-extrabold leading-none ${textPrimary}`}>{row.year}</span>
                        <span className={`text-base font-bold leading-none px-2.5 py-1 rounded-lg border ${isLight
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35'}`}
                        >
                            {isHe ? `גיל ${row.ageInt}` : `Age ${row.ageInt}`}
                        </span>
                    </div>

                    <span className={`px-2 py-0.5 rounded-md text-xs font-semibold border ${isLight ? phaseMeta.pillLight : phaseMeta.pillDark}`}>
                        {isHe ? phaseMeta.he : phaseMeta.en}
                    </span>

                    <span
                        title={statusTooltip}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusMeta.cls}`}
                    >
                        <span className={`w-2 h-2 rounded-full ${statusMeta.dot}`} />
                        {statusMeta.label}
                    </span>

                    <span className={`text-[11px] tabular-nums ${textMuted}`}>
                        {isHe ? `שנה ${rowIndex + 1} מתוך ${totalRows}` : `Year ${rowIndex + 1} of ${totalRows}`}
                    </span>
                </div>

                {/* Quick Jump Buttons to Key Milestones */}
                <div className="flex flex-wrap items-center gap-1.5">
                    {quickJumps.map((jmp) => {
                        const isCurrent = row.year === jmp.year;
                        return (
                            <button
                                key={jmp.id}
                                type="button"
                                onClick={() => onJumpYear(jmp.year)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                                    isCurrent
                                        ? (isLight ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-500 text-white border-indigo-400')
                                        : (isLight ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100' : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10')
                                }`}
                            >
                                {jmp.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Card Body */}
            <div className="p-4 space-y-4">
                {/* SECTION 1: Income vs Expenses (Bridge & Pension) OR Accumulation Summary */}
                {row.phase === 'accumulation' ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 tabular-nums">
                        <div className={`${subCardCls} rounded-xl p-3.5`}>
                            <div className={`text-xs font-medium ${textMuted}`}>
                                {isHe ? 'הפקדה לחיסכון' : 'Savings Deposit'}
                            </div>
                            <div className={`text-2xl font-extrabold mt-1 ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                {fmt(row.yearlyContribution)}
                                <span className={`text-xs font-normal ms-1.5 ${textMuted}`}>{isHe ? '/שנה' : '/yr'}</span>
                            </div>
                            <div className={`text-xs mt-1 ${textMuted}`}>
                                {isHe ? `כ-${fmt(row.monthlyContribution)} בחודש` : `~${fmt(row.monthlyContribution)} / month`}
                            </div>
                        </div>

                        <div className={`${subCardCls} rounded-xl p-3.5`}>
                            <div className={`text-xs font-medium ${textMuted}`}>
                                {isHe ? 'תשואה שנתית על התיק' : 'Annual Portfolio Return'}
                            </div>
                            <div className={`text-2xl font-extrabold mt-1 ${row.interestEarned >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : 'text-rose-500'}`}>
                                {formatSignedCurrency(row.interestEarned, language)}
                            </div>
                            <div className={`text-xs mt-1 ${textMuted}`}>
                                {row.startBalance > 0
                                    ? `${isHe ? 'תשואה אפקטיבית' : 'Effective'}: ${((row.interestEarned / row.startBalance) * 100).toFixed(1)}%`
                                    : (isHe ? 'צמיחת התיק בשנה זו' : 'Portfolio growth this year')}
                            </div>
                        </div>

                        <div className={`${subCardCls} rounded-xl p-3.5`}>
                            <div className={`text-xs font-medium ${textMuted}`}>
                                {isHe ? 'צמיחה כוללת בהון השנה' : 'Net Capital Growth'}
                            </div>
                            <div className={`text-2xl font-extrabold mt-1 ${netBalanceDelta >= 0 ? textPrimary : 'text-rose-500'}`}>
                                {formatSignedCurrency(netBalanceDelta, language)}
                            </div>
                            <div className={`text-xs mt-1 ${textMuted}`}>
                                {isHe
                                    ? 'שלב צבירה — הפקדות ואירועי חיים בלבד'
                                    : 'Saving phase — deposits & life events only'}
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {/* Prominent Income vs Expenses vs Gap Headline */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 tabular-nums">
                            {/* Total Income (Annual headline + monthly subtitle + inline source breakdown) */}
                            <div className={`rounded-xl p-3.5 border ${isLight ? 'bg-emerald-50/60 border-emerald-200/90' : 'bg-emerald-500/10 border-emerald-400/25'}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <span className={`text-xs font-bold ${isLight ? 'text-emerald-800' : 'text-emerald-300'}`}>
                                        {isHe ? 'סך הכנסות (נטו)' : 'Total Income (Net)'}
                                    </span>
                                    <span className={`px-3 py-1 rounded-full text-sm sm:text-[15px] font-extrabold border tabular-nums shadow-sm ${isLight
                                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                        : 'bg-emerald-500/25 text-emerald-100 border-emerald-400/50'}`}
                                    >
                                        {isHe ? `${fmt(totalMonthlyIncome)}/חו׳` : `${fmt(totalMonthlyIncome)}/mo`}
                                    </span>
                                </div>
                                <div className={`text-2xl font-extrabold mt-1 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                    {fmt(totalYearlyIncome)}
                                    <span className="text-xs font-normal opacity-80 ms-1">{perPeriod}</span>
                                </div>
                                <div className="mt-2 h-2 rounded-full bg-emerald-500/15 overflow-hidden">
                                    <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${incomeBarPct}%` }} />
                                </div>
                                {incomeSourcesList.length > 0 && (
                                    <div className={`mt-2.5 pt-2 border-t space-y-1 text-[11px] ${isLight ? 'border-emerald-200/70' : 'border-emerald-400/20'}`}>
                                        {incomeSourcesList.map((src) => (
                                            <div key={src.key} className="flex items-center justify-between gap-2">
                                                <span className="flex items-center gap-1.5 min-w-0">
                                                    <span className={`w-2 h-2 rounded-full shrink-0 ${src.color}`} />
                                                    <span className={`truncate ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>{src.label}</span>
                                                </span>
                                                <span className="shrink-0 font-semibold whitespace-nowrap">
                                                    <span className={textPrimary}>{fmt(src.monthly * months)}</span>
                                                    <span className={`text-[10px] font-normal ms-1 ${textMuted}`}>
                                                        ({isHe ? `${fmt(src.monthly)}/חו׳` : `${fmt(src.monthly)}/mo`}
                                                        {src.grossMonthly > src.monthly
                                                            ? (isHe ? ` · ברוטו ${fmt(src.grossMonthly * months)}` : ` · gross ${fmt(src.grossMonthly * months)}`)
                                                            : ''})
                                                    </span>
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Total Expenses (Annual headline + monthly subtitle) */}
                            <div className={`rounded-xl p-3.5 border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.04] border-white/15'}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <span className={`text-xs font-bold ${textPrimary}`}>
                                        {isHe ? 'סך הוצאות' : 'Total Expenses'}
                                    </span>
                                    <span className={`px-3 py-1 rounded-full text-sm sm:text-[15px] font-extrabold border tabular-nums shadow-sm ${isLight
                                        ? 'bg-slate-200/90 text-slate-900 border-slate-300'
                                        : 'bg-white/15 text-white border-white/25'}`}
                                    >
                                        {isHe ? `${fmt(totalMonthlyExpense)}/חו׳` : `${fmt(totalMonthlyExpense)}/mo`}
                                    </span>
                                </div>
                                <div className={`text-2xl font-extrabold mt-1 ${textPrimary}`}>
                                    {fmt(totalYearlyExpense)}
                                    <span className={`text-xs font-normal ms-1 ${textMuted}`}>{perPeriod}</span>
                                </div>
                                <div className="mt-2 h-2 rounded-full bg-slate-400/20 overflow-hidden">
                                    <div
                                        className={`h-full rounded-full transition-all duration-300 ${monthlyGap < 0 ? 'bg-rose-500' : (isLight ? 'bg-blue-600' : 'bg-blue-400')}`}
                                        style={{ width: `${expenseBarPct}%` }}
                                    />
                                </div>
                                <div className={`text-[10px] mt-1 ${textMuted}`}>
                                    {row.monthlyExpense != null
                                        ? (expenseRatioPct != null
                                            ? (isHe ? `${expenseRatioPct}% מסך ההכנסות` : `${expenseRatioPct}% of total income`)
                                            : (isHe ? 'לפי פירוט ההוצאות שהוזן' : 'Based on entered expenses'))
                                        : (isHe ? 'לפי יעד ההכנסה השנתי (לא הוזנו הוצאות)' : 'Based on annual target (no expenses entered)')}
                                </div>
                            </div>

                            {/* Surplus / Deficit (Annual headline + monthly subtitle) */}
                            <div className={`rounded-xl p-3.5 border ${
                                monthlyGap >= 0
                                    ? (isLight ? 'bg-blue-50/60 border-blue-200/90' : 'bg-blue-500/10 border-blue-400/25')
                                    : (isLight ? 'bg-rose-50/80 border-rose-200' : 'bg-rose-500/15 border-rose-400/30')
                            }`}>
                                <div className="flex items-center justify-between gap-2">
                                    <span className={`text-xs font-bold ${monthlyGap >= 0 ? (isLight ? 'text-blue-800' : 'text-blue-300') : (isLight ? 'text-rose-700' : 'text-rose-300')}`}>
                                        {monthlyGap >= 0
                                            ? (isHe ? 'עודף שנתי (הכנסות מול הוצאות)' : 'Annual Surplus')
                                            : (isHe ? 'גירעון שנתי (הכנסות מול הוצאות)' : 'Annual Deficit')}
                                    </span>
                                    <span className={`px-3 py-1 rounded-full text-sm sm:text-[15px] font-extrabold border tabular-nums shadow-sm ${monthlyGap >= 0
                                        ? (isLight ? 'bg-blue-100 text-blue-800 border-blue-300' : 'bg-blue-500/25 text-blue-100 border-blue-400/50')
                                        : (isLight ? 'bg-rose-100 text-rose-800 border-rose-300' : 'bg-rose-500/25 text-rose-100 border-rose-400/50')}`}
                                    >
                                        {isHe ? `${formatSignedCurrency(monthlyGap, language)}/חו׳` : `${formatSignedCurrency(monthlyGap, language)}/mo`}
                                    </span>
                                </div>
                                <div className={`text-2xl font-extrabold mt-1 ${monthlyGap >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : (isLight ? 'text-rose-600' : 'text-rose-400')}`}>
                                    {formatSignedCurrency(yearlyGap, language)}
                                    <span className="text-xs font-normal opacity-80 ms-1">{perPeriod}</span>
                                </div>
                                <div className={`text-xs mt-1.5 ${textMuted}`}>
                                    {isHe
                                        ? `פער חודשי: ${formatSignedCurrency(monthlyGap, language)}/חו׳`
                                        : `Monthly balance: ${formatSignedCurrency(monthlyGap, language)}/mo`}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* SECTION 2: Capital Movement & Portfolio Status */}
                <div className={`${subCardCls} rounded-xl p-3.5 space-y-3 tabular-nums`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className={`text-xs font-bold ${textPrimary}`}>
                            {isHe ? 'תנועת ההון הצבור בשנה זו' : 'Capital Movement This Year'}
                        </span>
                        {row.yearlyTaxPaid > 0 && (
                            <span className={`text-[11px] font-medium ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                {isHe ? `מס רווחי הון משוער השנה: ${fmt(row.yearlyTaxPaid)}` : `Est. capital gains tax: ${fmt(row.yearlyTaxPaid)}`}
                            </span>
                        )}
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                        <div className={`rounded-lg px-3 py-2 border ${isLight ? 'bg-white border-slate-200/80' : 'bg-black/20 border-white/10'}`}>
                            <div className={`text-[10px] ${textMuted}`}>{isHe ? 'יתרת פתיחה' : 'Start Balance'}</div>
                            <div className={`text-base font-bold mt-0.5 ${textPrimary}`}>{fmt(row.startBalance)}</div>
                        </div>

                        <div className={`rounded-lg px-3 py-2 border ${isLight ? 'bg-white border-slate-200/80' : 'bg-black/20 border-white/10'}`}>
                            <div className={`text-[10px] ${textMuted}`}>
                                {isHe ? 'תשואה שנתית (נצברת בתיק)' : 'Annual Return (reinvested)'}
                                {row.periodMonths > 0 && row.periodMonths < 12 && (
                                    <span className="ms-1">({isHe ? `${row.periodMonths} חודשים` : `${row.periodMonths} mos`})</span>
                                )}
                            </div>
                            <div className={`text-base font-bold mt-0.5 ${row.interestEarned >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : 'text-rose-500'}`}>
                                {formatSignedCurrency(row.interestEarned, language)}
                            </div>
                            <div className={`text-[10px] ${textMuted}`}>
                                {isHe ? 'נשאר בתיק · לא נספר כהכנסה' : 'Compounds in portfolio · not income'}
                            </div>
                        </div>

                        <div className={`rounded-lg px-3 py-2 border ${isLight ? 'bg-white border-slate-200/80' : 'bg-black/20 border-white/10'}`}>
                            <div className={`text-[10px] ${textMuted}`}>
                                {row.phase === 'accumulation'
                                    ? (isHe ? 'הפקדה שנתית' : 'Annual Deposit')
                                    : (isHe ? 'משיכה מהתיק (ברוטו)' : 'Portfolio Draw (Gross)')}
                                {row.periodMonths > 0 && row.periodMonths < 12 && (
                                    <span className="ms-1">({isHe ? `${row.periodMonths} חודשים` : `${row.periodMonths} mos`})</span>
                                )}
                            </div>
                            <div className={`text-base font-bold mt-0.5 ${
                                row.phase === 'accumulation'
                                    ? (isLight ? 'text-blue-700' : 'text-blue-300')
                                    : row.yearlyGrossWithdrawal > 0
                                        ? (isLight ? 'text-amber-700' : 'text-amber-300')
                                        : textMuted
                            }`}>
                                {row.phase === 'accumulation'
                                    ? formatSignedCurrency(row.yearlyContribution, language)
                                    : row.yearlyGrossWithdrawal > 0
                                        ? formatSignedCurrency(-row.yearlyGrossWithdrawal, language)
                                        : (row.injectedCommutation > 0 ? formatSignedCurrency(row.injectedCommutation, language) : '—')}
                            </div>
                            {row.yearlySurplusAdded > 0.5 && (
                                <div data-testid="journey-surplus-to-savings" className={`text-[10px] ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                    {isHe ? `עודף הקצבה שנוסף לחיסכון: ${fmt(row.yearlySurplusAdded)}` : `Pension surplus added to savings: ${fmt(row.yearlySurplusAdded)}`}
                                </div>
                            )}
                            {row.yearlyGrossWithdrawal > 0 && row.yearlyNetWithdrawal > 0 && (
                                <div className={`text-[10px] ${textMuted}`}>
                                    {isHe ? `נטו: ${fmt(row.yearlyNetWithdrawal)}` : `Net: ${fmt(row.yearlyNetWithdrawal)}`}
                                </div>
                            )}
                        </div>

                        <div className={`rounded-lg px-3 py-2 border ${isLight ? 'bg-indigo-50/70 border-indigo-200' : 'bg-indigo-500/15 border-indigo-400/30'}`}>
                            <div className={`text-[10px] font-semibold ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                {isHe ? 'יתרת סוף שנה' : 'End Balance'}
                            </div>
                            <div className={`text-base font-extrabold mt-0.5 ${textPrimary}`}>{fmt(row.endBalance)}</div>
                            <div className={`text-[10px] ${netBalanceDelta >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : (isLight ? 'text-rose-600' : 'text-rose-400')}`}>
                                {formatSignedCurrency(netBalanceDelta, language)} {isHe ? 'השנה' : 'this yr'}
                            </div>
                        </div>
                    </div>

                    {/* Buckets Breakdown if enabled */}
                    {row.hasBuckets && row.phase !== 'accumulation' && row.endBalance > 0 && (
                        <div className="pt-1 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className={textMuted}>
                                    {isHe ? 'חלוקת דליים בסוף השנה:' : 'End-of-year buckets:'}
                                </span>
                                <div className="flex items-center gap-3">
                                    <span className={isLight ? 'text-teal-700 font-semibold' : 'text-teal-300 font-semibold'}>
                                        {isHe ? `דלי בטוח: ${fmt(row.safeBucket)} (${safePct}%)` : `Safe: ${fmt(row.safeBucket)} (${safePct}%)`}
                                    </span>
                                    <span className={isLight ? 'text-blue-700 font-semibold' : 'text-blue-300 font-semibold'}>
                                        {isHe ? `דלי עודף: ${fmt(row.surplusBucket)} (${100 - safePct}%)` : `Surplus: ${fmt(row.surplusBucket)} (${100 - safePct}%)`}
                                    </span>
                                </div>
                            </div>
                            <div className="h-2 rounded-full overflow-hidden flex bg-slate-300/30">
                                <div className="bg-teal-500 h-full" style={{ width: `${safePct}%` }} />
                                <div className="bg-blue-500 h-full" style={{ width: `${100 - safePct}%` }} />
                            </div>
                        </div>
                    )}
                </div>

                {/* SECTION 3: Milestones & Life Events for Selected Year */}
                {(row.milestones.length > 0 || row.events.length > 0) && (
                    <div className={`${subCardCls} rounded-xl p-3.5 space-y-2`}>
                        <div className={`text-xs font-bold ${textPrimary}`}>
                            {isHe ? 'אבני דרך ואירועי חיים בשנה זו' : 'Milestones & Life Events This Year'}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {row.milestones.map((ms) => (
                                <span
                                    key={ms.key}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                                        ms.type === 'warning'
                                            ? (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                                            : ms.type === 'pension' || ms.type === 'ni'
                                                ? (isLight ? 'bg-purple-100 text-purple-700' : 'bg-purple-500/20 text-purple-300')
                                                : (isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300')
                                    }`}
                                >
                                    {ms.type === 'warning' ? <AlertTriangle size={12} /> : <Landmark size={12} />}
                                    <span>{isHe ? ms.labelHe : ms.labelEn}</span>
                                </span>
                            ))}
                            {row.events.map((ev) => (
                                <span
                                    key={`${ev.id}_${ev.label}`}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                                        ev.isExpense
                                            ? (isLight ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-rose-500/15 text-rose-300 border-rose-400/25')
                                            : (isLight ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25')
                                    }`}
                                >
                                    <span>{ev.label}</span>
                                    {ev.amount > 0 && (
                                        <strong className="tabular-nums">
                                            {formatSignedCurrency(ev.isExpense ? -ev.amount : ev.amount, language)}
                                        </strong>
                                    )}
                                </span>
                            ))}
                        </div>
                    </div>
                )}

                {!hasBudget && row.phase !== 'accumulation' && (
                    <div className={`text-[11px] flex items-center gap-1.5 ${textMuted}`}>
                        <Wallet size={12} />
                        <span>
                            {isHe
                                ? 'לא הוזנו הוצאות מפורטות — ההשוואה מוצגת מול יעד ההכנסה החודשי.'
                                : 'No detailed expenses entered — comparing against the monthly income target.'}
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
}

export default function RetirementJourneyView({
    inputs,
    results,
    budgetData,
    fiscalParameters,
    familyStatus,
    purchasingPowerView,
    budgetInflationRatePct = 0,
    budgetTargetRatio = 0.75,
    valueViewEnabled = true,
    language = 'he',
    isLight = false,
    onBack,
    backLabel = language === 'he' ? 'חזרה לסיכום' : 'Back to Summary',
    keepValueViewToggle = false,
    onOpenAgeHorizon,
}) {
    const isHe = language === 'he';
    const [hoveredYear, setHoveredYear] = useState(null);
    const [selectedYear, setSelectedYear] = useState(null);
    const [showTable, setShowTable] = useState(false);

    const journey = useMemo(
        () => buildRetirementJourney({
            inputs,
            results,
            budgetData,
            fiscalParameters,
            familyStatus,
            purchasingPowerView,
            budgetInflationRatePct,
            budgetTargetRatio,
        }),
        [inputs, results, budgetData, fiscalParameters, familyStatus, purchasingPowerView, budgetInflationRatePct, budgetTargetRatio]
    );

    const rows = journey.rows;

    // Resolve active selected year (defaults to first year if unset or out of bounds)
    const activeYear = useMemo(() => {
        if (!rows.length) return null;
        if (selectedYear != null && rows.some((r) => r.year === selectedYear)) {
            return selectedYear;
        }
        return rows[0].year;
    }, [rows, selectedYear]);

    const selectedIdx = useMemo(
        () => (activeYear != null ? rows.findIndex((r) => r.year === activeYear) : -1),
        [rows, activeYear]
    );

    const stepYear = useCallback((delta) => {
        if (!rows.length) return;
        const curIdx = selectedIdx >= 0 ? selectedIdx : 0;
        const nextIdx = Math.max(0, Math.min(rows.length - 1, curIdx + delta));
        setSelectedYear(rows[nextIdx].year);
        setHoveredYear(null);
    }, [rows, selectedIdx]);

    // Global keyboard navigation on the chart: Left/Right arrows move along the timeline (LTR chart)
    useEffect(() => {
        if (!rows.length) return undefined;
        const onKeyDown = (e) => {
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
                return;
            }
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                stepYear(1);
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                stepYear(-1);
            } else if (e.key === 'Home') {
                e.preventDefault();
                setSelectedYear(rows[0].year);
                setHoveredYear(null);
            } else if (e.key === 'End') {
                e.preventDefault();
                setSelectedYear(rows[rows.length - 1].year);
                setHoveredYear(null);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [rows, stepYear]);

    const quickJumps = useMemo(() => {
        if (!rows.length) return [];
        const jumps = [];
        const add = (id, row, label) => {
            if (!row || jumps.some((j) => j.year === row.year)) return;
            jumps.push({ id, year: row.year, label });
        };
        add('today', rows[0], isHe ? `היום (${rows[0].ageInt})` : `Today (${rows[0].ageInt})`);
        const retRow = rows.find((r) => r.milestones.some((m) => m.key === 'ret_start'))
            || rows.find((r) => r.phase === 'bridge');
        add('retire', retRow, isHe ? `פרישה (${fmtYears(journey.retStartAge)})` : `Retire (${fmtYears(journey.retStartAge)})`);
        const bridgeEndRow = rows.find((r) => r.milestones.some((m) => m.key === 'bridge_end'))
            || rows.find((r) => r.ageInt >= Math.round(journey.retEndAge))
            || [...rows].reverse().find((r) => r.phase === 'bridge');
        add('bridgeEnd', bridgeEndRow, isHe ? `סיום גישור (${fmtYears(journey.retEndAge)})` : `Bridge End (${fmtYears(journey.retEndAge)})`);
        const officialRow = rows.find((r) => r.milestones.some((m) => m.key === 'official_age'))
            || rows.find((r) => r.ageInt >= Math.round(journey.officialAge));
        add('pension', officialRow, isHe ? `פנסיה (${officialRow?.ageInt})` : `Pension (${officialRow?.ageInt})`);
        return jumps;
    }, [rows, journey.retStartAge, journey.retEndAge, journey.officialAge, isHe]);

    const cardCls = isLight
        ? 'bg-white border border-slate-200/90 shadow-sm'
        : 'bg-slate-900/65 border border-white/10';
    const textPrimary = isLight ? 'text-slate-900' : 'text-white';
    const textMuted = isLight ? 'text-slate-500' : 'text-slate-400';
    const btnCls = isLight
        ? 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors'
        : 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 transition-colors';

    const BackIcon = isHe ? ArrowRight : ArrowLeft;
    const fmt = (val) => formatCurrency(Math.round(val || 0), language);

    if (!rows.length) {
        return (
            <div dir={isHe ? 'rtl' : 'ltr'} className={`${cardCls} rounded-xl p-6 text-center space-y-3`}>
                <p className={`text-sm ${textMuted}`}>
                    {isHe ? 'אין מספיק נתונים לבניית ציר הזמן.' : 'Not enough data to build the timeline.'}
                </p>
                {onBack && (
                    <button type="button" onClick={onBack} className={btnCls}>
                        <BackIcon size={14} />
                        <span>{backLabel}</span>
                    </button>
                )}
            </div>
        );
    }

    const { summary } = journey;
    const selectedRow = rows[Math.max(0, selectedIdx)];

    return (
        <div
            dir={isHe ? 'rtl' : 'ltr'}
            data-testid="retirement-journey-view"
            className={`space-y-3 pb-4 ${isHe ? 'text-right' : 'text-left'}`}
        >
            {/* Header Bar */}
            <div className={`${cardCls} rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5`}>
                <div className="flex items-center gap-2.5 min-w-0">
                    {onBack && (
                        <button
                            type="button"
                            onClick={onBack}
                            data-testid="journey-back-btn"
                            className={btnCls}
                        >
                            <BackIcon size={14} />
                            <span>{backLabel}</span>
                        </button>
                    )}
                    <div className="min-w-0">
                        <h2 className={`text-[16px] sm:text-[17px] font-bold leading-tight truncate flex items-center gap-2 ${textPrimary}`}>
                            <Sparkles size={16} className={isLight ? 'text-indigo-600 shrink-0' : 'text-indigo-400 shrink-0'} />
                            <span>{isHe ? 'מסע לפרישה — ציר זמן שנתי מלא' : 'Retirement Journey — Full Annual Timeline'}</span>
                        </h2>
                        <div className={`text-[11px] tabular-nums ${textMuted}`}>
                            {isHe
                                ? `גיל ${summary.startAge} ← פרישה בגיל ${fmtYears(journey.retStartAge)} ← סיום גישור ${fmtYears(journey.retEndAge)} ← תחילת פנסיה עד ${journey.journeyEndAge}`
                                : `Age ${summary.startAge} → Retire ${fmtYears(journey.retStartAge)} → Bridge end ${fmtYears(journey.retEndAge)} → Early pension to ${journey.journeyEndAge}`}
                        </div>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {valueViewEnabled && (
                        <ValueViewToggle inputs={inputs} language={language} isLight={isLight} variant="pill" keepPlace={keepValueViewToggle} />
                    )}
                    <button
                        type="button"
                        onClick={() => setShowTable((prev) => !prev)}
                        data-testid="journey-toggle-table-btn"
                        className={`${btnCls} ${showTable ? (isLight ? '!bg-indigo-50 !text-indigo-700 !border-indigo-200' : '!bg-indigo-500/20 !text-indigo-200 !border-indigo-400/35') : ''}`}
                    >
                        <Table2 size={13} />
                        <span>{showTable ? (isHe ? 'הסתר טבלה' : 'Hide Table') : (isHe ? 'טבלת כל השנים' : 'All Years Table')}</span>
                    </button>
                    {onOpenAgeHorizon && (
                        <button
                            type="button"
                            onClick={onOpenAgeHorizon}
                            className={btnCls}
                            title={isHe ? 'המשך תחזית עד גיל 100' : 'Continue projection to age 100'}
                        >
                            <CalendarRange size={13} />
                            <span>{isHe ? 'עד גיל 100' : 'To Age 100'}</span>
                        </button>
                    )}
                </div>
            </div>

            {/* 4 Key Milestone KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className={`${cardCls} rounded-xl px-3.5 py-2.5`}>
                    <div className={`text-[11px] font-medium ${textMuted}`}>
                        {isHe ? `הון היום (גיל ${summary.startAge})` : `Today (Age ${summary.startAge})`}
                    </div>
                    <div className={`text-lg font-bold tabular-nums mt-0.5 ${textPrimary}`}>
                        {formatShortCurrency(summary.startBalance, language)}
                    </div>
                    <div className={`text-[10px] ${textMuted}`}>
                        {isHe ? `${fmtYears(summary.savingYears)} שנות צבירה` : `${fmtYears(summary.savingYears)} saving years`}
                    </div>
                </div>

                <div className={`${cardCls} rounded-xl px-3.5 py-2.5`}>
                    <div className={`text-[11px] font-medium ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                        {isHe ? `הון בפרישה (גיל ${fmtYears(journey.retStartAge)})` : `At Retirement (Age ${fmtYears(journey.retStartAge)})`}
                    </div>
                    <div className={`text-lg font-bold tabular-nums mt-0.5 ${textPrimary}`}>
                        {formatShortCurrency(summary.balanceAtRetirement, language)}
                    </div>
                    <div className={`text-[10px] ${textMuted}`}>
                        {isHe ? `${fmtYears(journey.retEndAge - journey.retStartAge)} שנות גישור/פרישה` : `${fmtYears(journey.retEndAge - journey.retStartAge)} bridge years`}
                    </div>
                </div>

                <div className={`${cardCls} rounded-xl px-3.5 py-2.5`}>
                    <div className={`text-[11px] font-medium ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                        {isHe ? `יתרה בסיום גישור (גיל ${fmtYears(journey.retEndAge)})` : `Bridge End (Age ${fmtYears(journey.retEndAge)})`}
                    </div>
                    <div className={`text-lg font-bold tabular-nums mt-0.5 ${textPrimary}`}>
                        {formatShortCurrency(summary.balanceAtBridgeEnd, language)}
                    </div>
                    <div className={`text-[10px] ${summary.deficitYears > 0 ? (isLight ? 'text-rose-600 font-semibold' : 'text-rose-400 font-semibold') : (isLight ? 'text-emerald-600' : 'text-emerald-400')}`}>
                        {summary.deficitYears > 0
                            ? (isHe ? `${summary.deficitYears} שנים בגירעון` : `${summary.deficitYears} deficit years`)
                            : (isHe ? 'ללא שנות גירעון' : 'No deficit years')}
                    </div>
                </div>

                <div className={`${cardCls} rounded-xl px-3.5 py-2.5`}>
                    <div className={`text-[11px] font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                        {isHe ? `הכנסה חודשית בגיל ${summary.officialAge}` : `Monthly Income at Age ${summary.officialAge}`}
                    </div>
                    <div className={`text-lg font-bold tabular-nums mt-0.5 ${textPrimary}`}>
                        {fmt(summary.officialMonthlyIncome)}
                    </div>
                    <div className={`text-[10px] ${textMuted}`}>
                        {journey.hasPension || summary.officialPortfolioDraw > 0
                            ? (summary.officialPortfolioDraw > 0
                                ? (isHe
                                    ? `קצבאות ${fmt(summary.officialPensionOnly)} + השלמה מהחיסכון ${fmt(summary.officialPortfolioDraw)}`
                                    : `Pensions ${fmt(summary.officialPensionOnly)} + from savings ${fmt(summary.officialPortfolioDraw)}`)
                                : (isHe ? 'הקצבאות מכסות את היעד' : 'Pensions cover the target'))
                            : (isHe ? 'ללא מקורות פנסיה מוגדרים' : 'No pension sources configured')}
                    </div>
                </div>
            </div>

            {/* Full-Width Capital & Milestones Timeline Chart */}
            <div className={`${cardCls} rounded-xl p-3.5 space-y-2`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                        <TrendingUp size={16} className={isLight ? 'text-blue-600' : 'text-blue-400'} />
                        <h3 className={`text-sm font-bold ${textPrimary}`}>
                            {isHe ? 'מסלול ההון הצבור ואבני דרך' : 'Accumulated Capital & Milestones'}
                        </h3>
                        <span className={`text-[11px] ${textMuted}`}>
                            {isHe ? '(לחץ על שנה או זוז עם חיצי ← → במקלדת)' : '(click a year or use ← → arrow keys)'}
                        </span>
                    </div>
                    <div className={`flex flex-wrap items-center gap-3 text-[11px] ${textMuted}`}>
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" />
                            {isHe ? 'צבירה' : 'Saving'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
                            {isHe ? 'מאוזן' : 'On track'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
                            {isHe ? 'גבולי' : 'Tight'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
                            {isHe ? 'גירעון' : 'Deficit'}
                        </span>
                        {journey.hasBuckets && (
                            <span className="inline-flex items-center gap-1">
                                <span className="w-3 border-t-2 border-dashed border-teal-400 inline-block" />
                                {isHe ? 'דלי בטוח' : 'Safe bucket'}
                            </span>
                        )}
                    </div>
                </div>

                <JourneyTimelineChart
                    rows={rows}
                    summary={summary}
                    inputs={inputs}
                    hasBuckets={journey.hasBuckets}
                    selectedYear={activeYear}
                    hoveredYear={hoveredYear}
                    onHoverYear={setHoveredYear}
                    onSelectYear={(yr) => {
                        setSelectedYear(yr);
                        setHoveredYear(null);
                    }}
                    isLight={isLight}
                    isHe={isHe}
                    language={language}
                />
            </div>

            {/* Single Rich Selected Year Status Card */}
            <SelectedYearCard
                row={selectedRow}
                rowIndex={Math.max(0, selectedIdx)}
                totalRows={rows.length}
                hasBudget={journey.hasBudget}
                isLight={isLight}
                isHe={isHe}
                language={language}
                onPrev={() => stepYear(-1)}
                onNext={() => stepYear(1)}
                quickJumps={quickJumps}
                onJumpYear={(yr) => {
                    setSelectedYear(yr);
                    setHoveredYear(null);
                }}
            />

            {/* Optional Compact All-Years Table (only when toggled on) */}
            {showTable && (
                <div className={`${cardCls} rounded-xl overflow-hidden`}>
                    <div className="overflow-x-auto max-h-[55vh] overflow-y-auto custom-scrollbar">
                        <table className="w-full text-xs tabular-nums">
                            <thead className={`sticky top-0 z-10 ${isLight ? 'bg-slate-50 text-slate-600 border-b border-slate-200' : 'bg-slate-800/95 text-slate-300 border-b border-white/10'}`}>
                                <tr>
                                    <th className="px-3 py-2.5 text-start font-semibold">{isHe ? 'שנה / גיל' : 'Year / Age'}</th>
                                    <th className="px-3 py-2.5 text-start font-semibold">{isHe ? 'שלב' : 'Phase'}</th>
                                    <th className="px-3 py-2.5 text-end font-semibold">{isHe ? 'הון צבור' : 'Balance'}</th>
                                    <th className="px-3 py-2.5 text-end font-semibold">{isHe ? 'הפקדה / משיכה (שנתי)' : 'Deposit / Draw (yr)'}</th>
                                    <th className="px-3 py-2.5 text-end font-semibold">{isHe ? 'הכנסות/שנה' : 'Income/yr'}</th>
                                    <th className="px-3 py-2.5 text-end font-semibold">{isHe ? 'הוצאות/שנה' : 'Expenses/yr'}</th>
                                    <th className="px-3 py-2.5 text-end font-semibold">{isHe ? 'פער/שנה' : 'Gap/yr'}</th>
                                    <th className="px-3 py-2.5 text-start font-semibold">{isHe ? 'אירועים ואבני דרך' : 'Events & Milestones'}</th>
                                    <th className="px-3 py-2.5 text-center font-semibold">{isHe ? 'סטטוס' : 'Status'}</th>
                                </tr>
                            </thead>
                            <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                                {rows.map((row) => {
                                    const phaseMeta = PHASE_META[row.phase];
                                    const statusMeta = statusBadgeMeta(row.status, isHe, isLight);
                                    const isSelected = activeYear === row.year;
                                    const displayMonthlyIncome = row.totalMonthlyIncome;

                                    return (
                                        <tr
                                            key={row.year}
                                            onClick={() => {
                                                setSelectedYear(row.year);
                                                setHoveredYear(null);
                                            }}
                                            className={`cursor-pointer transition-colors ${
                                                isSelected
                                                    ? (isLight ? 'bg-indigo-50/90' : 'bg-indigo-500/15')
                                                    : (isLight ? 'hover:bg-slate-50' : 'hover:bg-white/[0.04]')
                                            }`}
                                        >
                                            <td className={`px-3 py-2 font-semibold whitespace-nowrap ${textPrimary}`}>
                                                {row.year} <span className={`font-normal ${textMuted}`}>({row.ageInt})</span>
                                                {row.phase !== 'accumulation' && row.periodMonths < 12 && (
                                                    <span className={`block text-[10px] font-normal ${textMuted}`}>{isHe ? `${row.periodMonths} חודשים` : `${row.periodMonths} months`}</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 whitespace-nowrap">
                                                <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold border ${isLight ? phaseMeta.pillLight : phaseMeta.pillDark}`}>
                                                    {isHe ? phaseMeta.he : phaseMeta.en}
                                                </span>
                                            </td>
                                            <td className={`px-3 py-2 text-end font-bold whitespace-nowrap ${textPrimary}`}>
                                                {formatShortCurrency(row.endBalance, language)}
                                            </td>
                                            <td className="px-3 py-2 text-end whitespace-nowrap">
                                                {row.phase === 'accumulation' ? (
                                                    <span className={isLight ? 'text-blue-700 font-medium' : 'text-blue-300 font-medium'}>
                                                        {formatShortCurrency(row.yearlyContribution, language, true)}
                                                    </span>
                                                ) : row.yearlyNetWithdrawal > 0 ? (
                                                    <span className={isLight ? 'text-amber-700 font-medium' : 'text-amber-300 font-medium'}>
                                                        {formatShortCurrency(-row.yearlyNetWithdrawal, language)}
                                                    </span>
                                                ) : row.yearlySurplusAdded > 0.5 ? (
                                                    <span className={isLight ? 'text-emerald-700 font-medium' : 'text-emerald-300 font-medium'} title={isHe ? 'עודף הקצבה שנוסף לחיסכון' : 'Pension surplus added to savings'}>
                                                        {formatShortCurrency(row.yearlySurplusAdded, language, true)}
                                                    </span>
                                                ) : (
                                                    <span className={textMuted}>—</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 text-end whitespace-nowrap">
                                                {row.phase === 'accumulation' ? (
                                                    <span className={textMuted}>—</span>
                                                ) : (
                                                    <span className={isLight ? 'text-emerald-700 font-semibold' : 'text-emerald-300 font-semibold'} title={`${fmt(displayMonthlyIncome)}/${isHe ? 'חו׳' : 'mo'}`}>
                                                        {fmt((displayMonthlyIncome || 0) * row.periodMonths)}
                                                    </span>
                                                )}
                                            </td>
                                            <td className={`px-3 py-2 text-end whitespace-nowrap ${textPrimary}`}>
                                                {row.phase === 'accumulation' ? (
                                                    <span className={textMuted}>—</span>
                                                ) : (
                                                    <span title={`${fmt(row.monthlyExpense ?? row.targetMonthlyIncome ?? 0)}/${isHe ? 'חו׳' : 'mo'}`}>
                                                        {fmt((row.monthlyExpense ?? row.targetMonthlyIncome ?? 0) * row.periodMonths)}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 text-end whitespace-nowrap font-semibold">
                                                {row.phase === 'accumulation' ? (
                                                    <span className={textMuted}>—</span>
                                                ) : (
                                                    <span className={row.monthlyGap >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : (isLight ? 'text-rose-600' : 'text-rose-400')} title={`${formatSignedCurrency(row.monthlyGap, language)}/${isHe ? 'חו׳' : 'mo'}`}>
                                                        {formatSignedCurrency((row.monthlyGap || 0) * row.periodMonths, language)}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2">
                                                <div className="flex flex-wrap gap-1">
                                                    {row.milestones.map((ms) => (
                                                        <span key={ms.key} className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'}`}>
                                                            {isHe ? ms.labelHe : ms.labelEn}
                                                        </span>
                                                    ))}
                                                    {row.events.map((ev) => (
                                                        <span key={`${ev.id}_${ev.label}`} className={`px-1.5 py-0.5 rounded text-[10px] ${ev.isExpense ? (isLight ? 'bg-rose-50 text-rose-700' : 'bg-rose-500/15 text-rose-300') : (isLight ? 'bg-emerald-50 text-emerald-700' : 'bg-emerald-500/15 text-emerald-300')}`}>
                                                            {ev.label}{ev.amount > 0 ? ` (${formatShortCurrency(ev.isExpense ? -ev.amount : ev.amount, language, true)})` : ''}
                                                        </span>
                                                    ))}
                                                    {row.milestones.length === 0 && row.events.length === 0 && (
                                                        <span className={textMuted}>—</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-3 py-2 text-center whitespace-nowrap">
                                                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${statusMeta.cls}`}>
                                                    <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                                                    {statusMeta.label}
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Footer Note */}
            <div className={`flex flex-wrap items-center justify-between gap-2 text-[11px] px-1 ${textMuted}`}>
                <span className="inline-flex items-center gap-1.5">
                    <Wallet size={12} />
                    {isHe
                        ? 'בשנות הצבירה מוצגים הפקדה, תשואה ואירועי חיים בלבד. הכנסות והוצאות מוצגות החל משנת הפרישה.'
                        : 'Accumulation years show deposits, return, and life events only. Income and expenses begin at retirement.'}
                </span>
                <span className="inline-flex items-center gap-1">
                    <CheckCircle2 size={12} />
                    {journey.hasBudget
                        ? (isHe ? 'ההוצאות מבוססות על הנתונים שהוזנו' : 'Expenses based on your entered items')
                        : (isHe ? 'לא הוזנו הוצאות — משווה ליעד ההכנסה' : 'No expenses entered — comparing against income target')}
                </span>
            </div>
        </div>
    );
}
