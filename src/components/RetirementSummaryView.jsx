import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
    Activity,
    AlertTriangle,
    ArrowUpLeft,
    ArrowUpRight,
    BrainCircuit,
    CalendarRange,
    CheckCircle2,
    ClipboardCheck,
    Clock,
    Flame,
    Gauge,
    History,
    Layers,
    Loader2,
    Landmark,
    Printer,
    ReceiptText,
    ShieldAlert,
    ShieldCheck,
    Sliders,
    Sparkles,
    Target,
    TrendingUp,
    Wallet,
    XCircle,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getBudgetItems, getChecklistState } from '../utils/db';
import { formatCurrency } from '../utils/formatters';
import { MonthlyBreakEven } from './MonthlyBreakEven';
import { RetirementIncomeCoverageStatus, RetirementStatusBadge } from './RetirementIncomeCoverageStatus';
import { isPlanFunded } from '../utils/calculators/helpers.js';
import { applyResolvedWithdrawalTarget } from '../utils/calculators/goalSeek.js';
import { getProjectedYear } from '../utils/dateUtils';
import { computeEndBalanceRange, resolveEndBalanceRangeMode, getDisplayedRangeMin } from '../utils/endBalanceRange';
import { useSummaryAnalytics } from '../hooks/useSummaryAnalytics';
import { useDisplayPref } from '../utils/displayPrefs';
import { Assumptions } from './results/Assumptions';
import { ValueViewToggle } from './common/ValueViewToggle';
import { computeReadinessScore, STRONG_SCORE } from '../utils/readinessScore';
import { ScoreCompareWindow } from './ScoreCompareWindow';
import { cleanHebrewDeep } from '../utils/hebrewText';
import { useBudgetTargetPct } from '../utils/budgetTargetSetting';
import { validateInputs } from '../utils/calculators/validators';
import { generateScenarioRates } from '../utils/scenarioUtils';
import {
    calculateIncomeAtAge,
    calculateRetirementIncomeSummary,
    getIncomeSourcesWithProvidentAnnuities,
    isCountedPensionSource,
    getPensionView,
} from '../utils/pensionCalculator';
import { getPostPlanGrowth } from '../utils/postPlanGrowth';
import { simulatePostPlanSavings } from '../utils/postPlanSavings';
import {
    computeBucketHealthSummary,
    computeFireAndSafetyMetrics,
    computeTopSensitivityDrivers,
    budgetBreakEvenInflation,
    budgetInflationRate,
    summarizeBudgetData,
    summarizeChecklistData,
    summarizeLifeEvents,
    summarizePlanVsActual,
} from '../utils/retirementSummary';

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

function formatSignedCurrency(amount, language) {
    const n = Math.round(Number(amount) || 0);
    const sign = n < 0 ? '-' : (n > 0 ? '+' : '');
    const abs = Math.abs(n);
    if (language === 'he') {
        return `\u200E${sign}${abs.toLocaleString('he-IL')}\u200E\u00a0₪`;
    }
    return `${sign}${formatCurrency(abs, language)}`;
}

/**
 * Compact SVG area chart showing capital trajectory from today -> retirement -> bridge end.
 */
function CapitalTrajectoryChart({ history, retStartAge, isLight, isHe, fmt, fmtShort }) {
    const [hoveredIdx, setHoveredIdx] = useState(null);

    const points = useMemo(() => {
        if (!Array.isArray(history) || history.length < 2) return [];
        // Aggregate by calendarYear (fallback to floored age) so partial end-of-horizon months never create overlapping bars
        const byYear = new Map();
        for (let idx = 0; idx < history.length; idx++) {
            const h = history[idx];
            const age = Math.round((h.age ?? 0) * 10) / 10;
            const key = h.calendarYear ?? Math.floor(age);
            const prev = byYear.get(key);
            const isDecum = h.phase === 'decumulation';
            const grossW = isDecum ? Math.max(0, h.yearlyGrossWithdrawal ?? h.withdrawal ?? 0) : 0;
            const taxW = isDecum ? Math.max(0, (h.yearlyTaxPaid || 0) + (h.safeRefillTax || 0)) : 0;
            const netW = isDecum ? Math.max(0, h.yearlyNetWithdrawal ?? (grossW - (h.yearlyTaxPaid || 0))) : 0;
            const contrib = !isDecum ? (h.contribution || 0) : 0;
            let rowGain = 0;
            if (typeof h.interestEarned === 'number' && Number.isFinite(h.interestEarned)) {
                rowGain = h.interestEarned;
            } else if (idx > 0) {
                const prevBal = Math.max(0, history[idx - 1].balance ?? 0);
                rowGain = Math.max(0, h.balance ?? 0) - prevBal - contrib + grossW + (h.safeRefillTax || 0);
            }
            byYear.set(key, {
                age,
                year: h.calendarYear ?? prev?.year ?? null,
                balance: Math.max(0, h.balance ?? 0),
                phase: h.phase,
                withdrawal: (prev?.withdrawal || 0) + grossW,
                netWithdrawal: (prev?.netWithdrawal || 0) + netW,
                tax: (prev?.tax || 0) + taxW,
                gain: (prev?.gain || 0) + rowGain,
            });
        }
        return Array.from(byYear.values()).sort((a, b) => a.age - b.age);
    }, [history]);

    if (points.length < 2) return null;

    const W = 360;
    const H = 80;
    const padX = 10;
    const padTop = 12;
    const padBot = 3;
    const plotH = H - padTop - padBot;
    const maxBal = Math.max(1, ...points.map((p) => p.balance));
    const maxW = Math.max(0, ...points.map((p) => p.withdrawal));
    const minAge = points[0].age;
    const maxAge = points[points.length - 1].age;
    const ageSpan = Math.max(1, maxAge - minAge);

    const xOf = (age) => padX + ((age - minAge) / ageSpan) * (W - padX * 2);
    const yOf = (bal) => padTop + (1 - bal / maxBal) * plotH;

    const linePath = points
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.age).toFixed(1)},${yOf(p.balance).toFixed(1)}`)
        .join(' ');
    const areaPath = `${linePath} L${xOf(maxAge).toFixed(1)},${(H - padBot).toFixed(1)} L${xOf(minAge).toFixed(1)},${(H - padBot).toFixed(1)} Z`;

    const retX = xOf(Math.min(maxAge, Math.max(minAge, retStartAge)));
    const first = points[0];
    const last = points[points.length - 1];
    const barW = Math.max(4, Math.min(12, ((W - padX * 2) / Math.max(4, points.length)) * 0.55));
    const maxBarH = plotH * 0.38;

    // Prevent overlapping bars when the final partial year (< 0.5 yr) sits right next to the previous year's bar
    const withdrawalBars = [];
    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (p.withdrawal <= 0) continue;
        const cx = Math.max(padX, Math.min(W - padX - barW, xOf(p.age) - barW / 2));
        const prev = withdrawalBars[withdrawalBars.length - 1];
        if (prev && Math.abs(cx - prev.x) < barW + 2) {
            prev.withdrawal += p.withdrawal;
            prev.gain += (p.gain || 0);
            prev.indices.push(i);
        } else {
            withdrawalBars.push({ key: p.age, x: cx, withdrawal: p.withdrawal, gain: p.gain || 0, indices: [i] });
        }
    }
    const maxBarW = Math.max(0, ...withdrawalBars.map((b) => b.withdrawal));

    const handlePointerMove = (clientX, rect) => {
        if (!rect || rect.width <= 0) return;
        const relX = ((clientX - rect.left) / rect.width) * W;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < points.length; i++) {
            const dist = Math.abs(xOf(points[i].age) - relX);
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = i;
            }
        }
        setHoveredIdx(bestIdx);
    };

    const active = hoveredIdx != null ? points[hoveredIdx] : null;
    const activeX = active ? xOf(active.age) : 0;
    const activeY = active ? yOf(active.balance) : 0;
    const activePctX = active ? (activeX / W) * 100 : 0;

    return (
        <div className="space-y-1">
            <div
                className="relative select-none"
                onMouseMove={(e) => handlePointerMove(e.clientX, e.currentTarget.getBoundingClientRect())}
                onMouseLeave={() => setHoveredIdx(null)}
                onTouchMove={(e) => {
                    if (e.touches?.[0]) handlePointerMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
                }}
                onTouchEnd={() => setHoveredIdx(null)}
            >
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[80px] overflow-hidden cursor-crosshair" dir="ltr">
                    <defs>
                        <linearGradient id="rcSummaryCapGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={isLight ? '#2563eb' : '#60a5fa'} stopOpacity="0.32" />
                            <stop offset="100%" stopColor={isLight ? '#2563eb' : '#60a5fa'} stopOpacity="0.02" />
                        </linearGradient>
                    </defs>
                    <path d={areaPath} fill="url(#rcSummaryCapGrad)" />
                    {/* Yearly withdrawal overlay bars along bottom — orange bars with ✓ when annual gain covers withdrawal */}
                    {maxBarW > 0 && withdrawalBars.map((b) => {
                        const bh = Math.max(3, (b.withdrawal / maxBarW) * maxBarH);
                        const by = H - padBot - bh;
                        const isActiveBar = b.indices.includes(hoveredIdx);
                        const isCovered = b.gain >= b.withdrawal;
                        const fill = isActiveBar
                            ? (isLight ? 'rgba(234, 88, 12, 0.9)' : 'rgba(251, 146, 60, 0.95)')
                            : (isLight ? 'rgba(234, 88, 12, 0.42)' : 'rgba(251, 146, 60, 0.48)');
                        const showCheck = isCovered && barW >= 6 && bh >= 10;
                        const cx = b.x + barW / 2;
                        const cy = by + bh / 2;
                        const s = Math.min(barW * 0.28, 2.6);
                        return (
                            <g key={b.key}>
                                <rect
                                    x={b.x}
                                    y={by}
                                    width={barW}
                                    height={bh}
                                    rx="1.5"
                                    fill={fill}
                                />
                                {showCheck && (
                                    <path
                                        d={`M${(cx - s).toFixed(1)},${(cy + 0.1).toFixed(1)} L${(cx - s * 0.25).toFixed(1)},${(cy + s * 0.75).toFixed(1)} L${(cx + s).toFixed(1)},${(cy - s * 0.65).toFixed(1)}`}
                                        fill="none"
                                        stroke={isActiveBar ? '#ffffff' : (isLight ? '#7c2d12' : '#fff7ed')}
                                        strokeWidth="1.3"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                )}
                            </g>
                        );
                    })}
                    <path
                        d={linePath}
                        fill="none"
                        stroke={isLight ? '#2563eb' : '#60a5fa'}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    {/* Retirement start marker */}
                    <line
                        x1={retX}
                        y1={padTop - 2}
                        x2={retX}
                        y2={H - padBot}
                        stroke={isLight ? '#ea580c' : '#fb923c'}
                        strokeWidth="1.4"
                        strokeDasharray="3 3"
                    />
                    <text
                        x={Math.min(W - 36, Math.max(36, retX))}
                        y={10}
                        textAnchor="middle"
                        direction="ltr"
                        fontSize="9"
                        fontWeight="600"
                        fill={isLight ? '#c2410c' : '#fdba74'}
                    >
                        {isHe ? `${retStartAge} פרישה` : `Retire ${retStartAge}`}
                    </text>

                    {/* Interactive crosshair & active dot */}
                    {active && (
                        <>
                            <line
                                x1={activeX}
                                y1={padTop - 2}
                                x2={activeX}
                                y2={H - padBot}
                                stroke={isLight ? 'rgba(37, 99, 235, 0.55)' : 'rgba(147, 197, 253, 0.65)'}
                                strokeWidth="1.2"
                                strokeDasharray="2 2"
                            />
                            <circle
                                cx={activeX}
                                cy={activeY}
                                r="4"
                                fill={isLight ? '#2563eb' : '#60a5fa'}
                                stroke={isLight ? '#ffffff' : '#0f172a'}
                                strokeWidth="1.8"
                            />
                        </>
                    )}
                </svg>

                {/* Floating interactive tooltip — edge-anchored near chart sides so it never clips */}
                {active && (() => {
                    const tooltipStyle = activePctX >= 62
                        ? { right: 0, transform: 'translateY(-100%)' }
                        : activePctX <= 38
                            ? { left: 0, transform: 'translateY(-100%)' }
                            : { left: `${activePctX}%`, transform: 'translate(-50%, -100%)' };
                    return (
                    <div
                        className={`pointer-events-none absolute -top-2 z-20 max-w-full rounded-lg border px-2.5 py-1.5 text-[11px] shadow-lg whitespace-nowrap ${
                            isLight
                                ? 'bg-white/95 border-slate-200 text-slate-800'
                                : 'bg-slate-900/95 border-white/15 text-slate-100'
                        }`}
                        style={tooltipStyle}
                        dir={isHe ? 'rtl' : 'ltr'}
                    >
                        <div className="font-bold flex items-center justify-between gap-2 mb-0.5">
                            <span>
                                {isHe ? `גיל ${Math.round(active.age)}` : `Age ${Math.round(active.age)}`}
                                {active.year ? ` (${active.year})` : ''}
                            </span>
                            <span className={`text-[10px] font-medium ${active.withdrawal > 0 ? (isLight ? 'text-orange-600' : 'text-orange-300') : (isLight ? 'text-blue-600' : 'text-blue-300')}`}>
                                {active.withdrawal > 0 ? (isHe ? 'משיכה' : 'Draw') : (isHe ? 'צבירה' : 'Accum')}
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 tabular-nums">
                            <span className={isLight ? 'text-slate-500' : 'text-slate-400'}>{isHe ? 'יתרה:' : 'Balance:'}</span>
                            <span className="font-bold">{fmt(active.balance)}</span>
                        </div>
                        {hoveredIdx > 0 && (() => {
                            const gain = active.gain || 0;
                            const diff = active.withdrawal > 0 ? gain - active.withdrawal : null;
                            const currencySym = isHe ? '₪' : '$';
                            const fmtSigned = (v) => `${v >= 0 ? '+' : '-'}${currencySym}${Math.round(Math.abs(v)).toLocaleString()}`;
                            const gainCls = gain >= 0
                                ? (isLight ? 'text-emerald-700' : 'text-emerald-300')
                                : (isLight ? 'text-rose-600' : 'text-rose-400');
                            const diffCls = diff != null && diff >= 0
                                ? (isLight ? 'text-emerald-600' : 'text-emerald-400')
                                : (isLight ? 'text-rose-600' : 'text-rose-400');
                            return (
                                <div className="flex items-center justify-between gap-3 tabular-nums">
                                    <span className={isLight ? 'text-slate-500' : 'text-slate-400'}>
                                        {isHe ? 'רווח שנתי:' : 'Annual gain:'}
                                    </span>
                                    <span className="inline-flex items-center gap-1.5" dir="ltr">
                                        <span className={`font-semibold ${gainCls}`} dir={isHe ? 'rtl' : 'ltr'}>
                                            {fmt(gain)}
                                        </span>
                                        {diff !== null && (
                                            <span className={`text-[10px] font-medium ${diffCls}`} style={{ unicodeBidi: 'isolate' }}>
                                                ({fmtSigned(diff)})
                                            </span>
                                        )}
                                    </span>
                                </div>
                            );
                        })()}
                        {active.withdrawal > 0 && (() => {
                            const startOfYearBal = hoveredIdx > 0 ? (points[hoveredIdx - 1]?.balance ?? active.balance) : active.balance;
                            const yearRatePct = startOfYearBal > 0 ? (active.withdrawal / startOfYearBal) * 100 : null;
                            const rateCls = yearRatePct == null
                                ? ''
                                : yearRatePct <= 4.0
                                    ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                    : yearRatePct <= 5.0
                                        ? (isLight ? 'text-amber-700' : 'text-amber-400')
                                        : (isLight ? 'text-rose-600' : 'text-rose-400');
                            return (
                            <>
                                <div className="flex items-center justify-between gap-3 tabular-nums">
                                    <span className={isLight ? 'text-slate-500' : 'text-slate-400'}>{isHe ? 'משיכה שנתית:' : 'Annual draw:'}</span>
                                    <span className={`font-semibold ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{fmt(active.withdrawal)}</span>
                                </div>
                                <div className="flex items-center justify-between gap-3 tabular-nums text-[10px]">
                                    <span className={isLight ? 'text-slate-500' : 'text-slate-400'}>{isHe ? 'נטו לחודש:' : 'Net/mo:'}</span>
                                    <span>{fmt(active.netWithdrawal / 12)}</span>
                                </div>
                                {yearRatePct !== null && (
                                    <div className="flex items-center justify-between gap-3 tabular-nums text-[10px]">
                                        <span className={isLight ? 'text-slate-500' : 'text-slate-400'}>{isHe ? 'שיעור משיכה:' : 'Withdrawal rate:'}</span>
                                        <span dir="ltr" className={`font-semibold ${rateCls}`}>{yearRatePct.toFixed(2)}%</span>
                                    </div>
                                )}
                            </>
                            );
                        })()}
                    </div>
                    );
                })()}
            </div>

            <div className={`flex items-center justify-between gap-2 text-[10px] tabular-nums ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                <span>
                    {isHe ? `גיל ${Math.round(first.age)}: ` : `Age ${Math.round(first.age)}: `}
                    <strong className={isLight ? 'text-slate-700' : 'text-slate-200'}>{fmtShort(first.balance)}</strong>
                </span>
                {maxW > 0 && (
                    <span className="inline-flex items-center gap-2 text-[9px]">
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-0.5 bg-blue-400 inline-block" />
                            {isHe ? 'יתרה' : 'Balance'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-xs bg-orange-400/70 inline-block" />
                            {isHe ? 'משיכה שנתית' : 'Withdrawals'}
                        </span>
                        <span className="inline-flex items-center gap-0.5">
                            <span className="font-bold">✓</span>
                            {isHe ? 'רווח מכסה' : 'Covered'}
                        </span>
                    </span>
                )}
                <span>
                    {isHe ? `גיל ${Math.round(last.age)}: ` : `Age ${Math.round(last.age)}: `}
                    <strong className={isLight ? 'text-slate-900' : 'text-white'}>{fmtShort(last.balance)}</strong>
                </span>
            </div>
        </div>
    );
}

/**
 * Compact year-by-year paired bar chart comparing Budget vs Variable Target across retirement years.
 */
function BudgetVsTargetBars({ yearlyComparison, todayByYear, isLight, isHe, fmt, height = 70, targetRatio }) {
    if (!Array.isArray(yearlyComparison) || yearlyComparison.length === 0) return null;
    // Cap displayed bars to 14 evenly spaced if long retirement
    const rows = yearlyComparison.length <= 14
        ? yearlyComparison
        : yearlyComparison.filter((_, idx) => idx === 0 || idx === yearlyComparison.length - 1 || idx % Math.ceil(yearlyComparison.length / 12) === 0);

    const maxVal = Math.max(1, ...rows.flatMap((r) => [r.budgetMonthly, r.targetMonthly]));

    return (
        <div className="space-y-1">
            <div className="flex items-end gap-1.5 pt-1" style={{ height }} dir="ltr">
                {rows.map((r) => {
                    const bH = Math.max(6, Math.round((r.budgetMonthly / maxVal) * 100));
                    const tH = Math.max(6, Math.round((r.targetMonthly / maxVal) * 100));
                    const isDeficit = r.diff < 0;
                    const ratioPct = Math.round(targetRatio * 1000) / 10;
                    const pctNote = r.pctOfTarget != null ? (isHe ? ` · ${r.pctOfTarget}% מהיעד (יעד הוצאות ${ratioPct}%)` : ` · ${r.pctOfTarget}% of target (spending goal ${ratioPct}%)`) : '';
                    const todayRow = todayByYear?.get(r.year);
                    const todayNote = todayRow ? (isHe ? ` (במחירי היום ${fmt(todayRow.budgetMonthly)})` : ` (today's prices ${fmt(todayRow.budgetMonthly)})`) : '';
                    const tip = isHe
                        ? `${r.year} · ${r.months === 1 ? 'חודש פרישה אחד' : `${r.months} חודשי פרישה`}: תקציב ${fmt(r.budgetMonthly)}${todayNote} מול יעד ${fmt(r.targetMonthly)} (${r.diff >= 0 ? '+' : ''}${fmt(r.diff)})${pctNote}${r.cumulativeDiff != null ? `
מצטבר עד סוף השנה: ${r.cumulativeDiff >= 0 ? '+' : ''}${fmt(r.cumulativeDiff)}` : ''}`
                        : `${r.year} · ${r.months} retirement ${r.months === 1 ? 'month' : 'months'}: Budget ${fmt(r.budgetMonthly)}${todayNote} vs Target ${fmt(r.targetMonthly)} (${r.diff >= 0 ? '+' : ''}${fmt(r.diff)})${pctNote}${r.cumulativeDiff != null ? `
Cumulative by year end: ${r.cumulativeDiff >= 0 ? '+' : ''}${fmt(r.cumulativeDiff)}` : ''}`;
                    return (
                        <div key={r.year} className="flex-1 flex flex-col items-center gap-1 h-full justify-end min-w-0" title={tip}>
                            <div className="w-full flex items-end justify-center gap-[2px] flex-1">
                                <div
                                    className={`w-[44%] max-w-[10px] rounded-t-sm transition-all ${
                                        isDeficit
                                            ? 'bg-rose-500/85'
                                            : r.overRatio
                                                ? (isLight ? 'bg-amber-500/85' : 'bg-amber-400/85')
                                                : (isLight ? 'bg-emerald-500/85' : 'bg-emerald-400/85')
                                    }`}
                                    style={{ height: `${bH}%` }}
                                />
                                <div
                                    className={`w-[44%] max-w-[10px] rounded-t-sm transition-all ${
                                        isLight ? 'bg-blue-400/75' : 'bg-blue-400/55'
                                    }`}
                                    style={{ height: `${tH}%` }}
                                />
                            </div>
                            <span className={`text-[9px] tabular-nums ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                                {String(r.year).slice(-2)}
                            </span>
                        </div>
                    );
                })}
            </div>
            <div className={`flex items-center justify-between text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-emerald-500 inline-block" />
                        {isHe ? 'תקציב' : 'Budget'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-blue-400 inline-block" />
                        {isHe ? 'יעד הכנסה' : 'Target'}
                    </span>
                </div>
                {/* Amber budget bar = above the personal spending share of the target; hover a year for details */}
                <span className="inline-flex items-center gap-1" title={isHe ? 'ריחוף על שנה לפירוט' : 'Hover year for details'}>
                    <span className="w-2 h-2 rounded-xs bg-amber-500 inline-block" />
                    {isHe ? `מעל ${Math.round(targetRatio * 1000) / 10}%` : `Above ${Math.round(targetRatio * 1000) / 10}%`}
                </span>
            </div>
        </div>
    );
}

/**
 * Circular SVG progress ring for checklist completion / AI readiness.
 */
function ProgressRing({ pct, size = 56, stroke = 5, colorClass, trackClass, label }) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const offset = c - (clamped / 100) * c;
    return (
        <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
            <svg width={size} height={size} className="-rotate-90">
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className={trackClass} />
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    strokeWidth={stroke}
                    strokeDasharray={c}
                    strokeDashoffset={offset}
                    strokeLinecap="round"
                    className={colorClass}
                />
            </svg>
            <span className="absolute text-xs font-bold tabular-nums">{label}</span>
        </div>
    );
}

const EMPTY_CRASH_SUMMARY = { crashes: [], survivedCount: 0, totalCount: 0, worstCrash: null };
const ReportPreview = React.lazy(() => import('./results/ReportPreview'));
const RetirementJourneyView = React.lazy(() => import('./RetirementJourneyView'));

export default function RetirementSummaryView({
    profileName,
    inputs: configuredInputs,
    results,
    // Account amounts (results may be in today's purchasing power); the computed score always uses these
    accountResults = null,
    language = 'he',
    aiInsightsData: rawAiInsightsData,
    fiscalParameters,
    fiscalParametersUpdatedAt,
    familyStatus,
    onOpenBudget,
    onOpenInsights,
    onOpenPension,
    onOpenAgeHorizon,
    onOpenTotalBalances,
    onOpenTaxEfficiency,
    onOpenHistoricalBacktest,
    onOpenActualsCheckIn,
    onOpenInflation,
    onOpenSensitivity,
    onOpenHeatmap,
    onOpenSafeBucket,
    onOpenScenario,
    onOpenChecklist,
    activeProfileId,
    profileHistoryState,
    onOpenProfileHistory,
    onOpenLifeEvents,
    valueViewEnabled = true,
    purchasingPowerView = false,
}) {
    const { theme } = useTheme();
    const { currentUser } = useAuth();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    // AI text cleaned of stray Arabic letters (e.g. "و" for "ו"), also in results saved earlier
    const aiInsightsData = useMemo(() => (isHe ? cleanHebrewDeep(rawAiInsightsData) : rawAiInsightsData), [rawAiInsightsData, isHe]);
    const uid = currentUser?.uid;
    const withdrawalTarget = results?.goalSeekBaseWithdrawal;
    const inputs = useMemo(
        () => applyResolvedWithdrawalTarget(configuredInputs, withdrawalTarget),
        [configuredInputs, withdrawalTarget]
    );
    // Invalid inputs (e.g. the current age, from the birth date, has passed the retirement age): the projections
    // below would throw, so they are skipped and the screen says what to fix instead of crashing
    const inputErrors = useMemo(() => {
        try { return validateInputs({ ...inputs, language }); } catch { return []; }
    }, [inputs, language]);
    const inputsValid = inputErrors.length === 0;
    const fiscalUpdated = Number.isFinite(fiscalParametersUpdatedAt)
        ? new Intl.DateTimeFormat(isHe ? 'he-IL' : 'en-US').format(fiscalParametersUpdatedAt)
        : null;
    const scenarioRates = inputs.scenarioEnabled
        ? Object.entries(generateScenarioRates(inputs.scenario, parseFloat(inputs.annualReturnRate) || 0))
        : [];

    const [budgetRaw, setBudgetRaw] = useState(null);
    const [checklistRaw, setChecklistRaw] = useState(null);
    const [loadingExternal, setLoadingExternal] = useState(Boolean(uid));
    const [showReport, setShowReport] = useState(false);
    const [showJourneyView, setShowJourneyView] = useState(false);

    useEffect(() => {
        const onSummaryCmd = (e) => {
            if (e.detail === 'open:journey') setShowJourneyView(true);
        };
        window.addEventListener('app:summaryCommand', onSummaryCmd);
        return () => window.removeEventListener('app:summaryCommand', onSummaryCmd);
    }, []);

    useEffect(() => {
        if (!uid) {
            setLoadingExternal(false);
            return;
        }
        let cancelled = false;
        setLoadingExternal(true);
        const promises = [
            getBudgetItems(uid),
            getChecklistState(uid),
        ];
        Promise.allSettled(promises).then(([bRes, cRes]) => {
            if (cancelled) return;
            if (bRes.status === 'fulfilled') setBudgetRaw(bRes.value);
            if (cRes.status === 'fulfilled') setChecklistRaw(cRes.value);
            setLoadingExternal(false);
        });
        return () => { cancelled = true; };
    }, [uid, activeProfileId]);

    // Heavy analyses (crash sweep, one-more-year, Monte Carlo, historical backtest) run in a worker on nominal accountResults
    // so toggling purchasing-power view never mixes deflated results with fresh nominal re-projections
    const nominalResults = accountResults || results;
    const summaryAnalytics = useSummaryAnalytics(inputs, nominalResults);
    const { monteCarlo, oneMoreYear, historicalBacktest } = summaryAnalytics;
    const analyticsPending = summaryAnalytics.isLoading && !summaryAnalytics.hasData;
    const deferredInputs = useDeferredValue(inputs);
    const deferredResults = useDeferredValue(results);
    const deferredNominalResults = useDeferredValue(nominalResults);
    const deferredBudgetRaw = useDeferredValue(budgetRaw);

    const fmt = (v) => formatCurrency(Math.round(v || 0), language);
    const fmtShort = (v) => formatShortCurrency(v, language, false);
    const fmtSignedShort = (v) => formatShortCurrency(v, language, true);
    const fmtSigned = (v) => formatSignedCurrency(v, language);

    // Core retirement milestones
    const currentAge = parseFloat(inputs?.currentAge) || 0;
    const retStartAge = parseFloat(inputs?.retirementStartAge) || 0;
    const retEndAge = parseFloat(inputs?.retirementEndAge) || 0;
    const officialAge = parseFloat(inputs?.pensionOfficialRetirementAge) || 67;
    const renderAgeAndYear = (age) => {
        const year = getProjectedYear(age, currentAge, inputs?.birthdate, inputs?.manualAge);
        return (
            <span className="inline-flex items-baseline gap-1" dir={isHe ? 'rtl' : 'ltr'}>
                <bdi dir="ltr">{age}</bdi>
                {year != null && <bdi dir="ltr">({year})</bdi>}
            </span>
        );
    };
    const desiredMonthly = parseFloat(inputs?.monthlyNetIncomeDesired) || 0;
    const strategyLabels = {
        fixed: isHe ? 'לפי היעד' : 'Target-based',
        fourPercent: isHe ? 'חוק ה-4%' : '4% Rule',
        percentage: isHe ? 'אחוז קבוע' : 'Fixed %',
        dynamic: isHe ? 'דינמית' : 'Dynamic',
        interestOnly: isHe ? 'ריבית בלבד' : 'Interest Only',
        guardrails: isHe ? 'Guardrails' : 'Guardrails',
        vpw: 'VPW',
        cape: 'CAPE',
    };
    const withdrawalStrategyLabel = strategyLabels[inputs?.withdrawalStrategy] || strategyLabels.fixed;
    const headerInflationRate = parseFloat(inputs?.inflationRate) || 0;
    const zeroInflationNote = headerInflationRate === 0
        ? (isHe ? 'התחזית מניחה שהמחירים לא יעלו לאורך התקופה' : 'The projection assumes prices do not rise over the period')
        : undefined;
    const headerParameters = [
        [isHe ? 'גיל' : 'Age', currentAge.toFixed(1)],
        [isHe ? 'פרישה בגיל' : 'Retire at', renderAgeAndYear(retStartAge)],
        [isHe ? 'סיום גישור' : 'Bridge end', renderAgeAndYear(retEndAge)],
        [isHe ? 'פרישה רשמית' : 'Official retirement', renderAgeAndYear(officialAge)],
        [isHe ? 'אינפלציה' : 'Inflation', `${headerInflationRate}%`, zeroInflationNote],
        [isHe ? 'אסטרטגיה' : 'Strategy', withdrawalStrategyLabel],
    ];
    const endBalance = results?.balanceAtEnd ?? 0;
    // Lowest end balance of the range shown on the results screen (same mode the user chose there)
    const endBalanceRange = useMemo(() => {
        if (!deferredResults || deferredResults.simulationRange) return null;
        try {
            const mode = resolveEndBalanceRangeMode(deferredInputs);
            return computeEndBalanceRange({ inputs: deferredInputs, activeResults: deferredResults, mode });
        } catch {
            return null;
        }
    }, [deferredInputs, deferredResults]);
    const minEndBalance = getDisplayedRangeMin(endBalanceRange, results?.balanceAtEnd);
    const balanceAtRetirement = results?.balanceAtRetirement ?? 0;
    const hasSurplus = isPlanFunded(results);
    const avgNetWithdrawal = Math.round(results?.averageNetWithdrawal ?? results?.initialNetWithdrawal ?? 0);
    const avgGrossWithdrawal = Math.round(results?.averageGrossWithdrawal ?? results?.initialGrossWithdrawal ?? 0);
    const breakEvenWithdrawal = results?.withdrawalAtZero?.averageNetWithdrawal;
    const breakEvenBudgetLabel = breakEvenWithdrawal == null ? null : (
        <span className={`shrink-0 whitespace-nowrap font-semibold ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}
            title={isHe ? 'משיכה חודשית נטו ממוצעת מהחיסכון לפי יעד יתרה של ₪0' : 'Average monthly net portfolio withdrawal with a zero ending balance target'}>
            {isHe ? 'ממוצע לאיזון' : 'Break-even avg.'} <bdi className="tabular-nums">{fmt(breakEvenWithdrawal)}</bdi>
        </span>
    );

    // Decumulation withdrawals, required capital, tax & bucket breakdown
    const bridgeStats = useMemo(() => {
        const decum = (results?.history || []).filter((h) => h.phase === 'decumulation');
        const totalGross = decum.reduce((s, h) => s + (h.yearlyGrossWithdrawal ?? h.withdrawal ?? 0), 0);
        const totalTax = results?.totalTaxPaid ?? decum.reduce((s, h) => s + (h.yearlyTaxPaid || 0) + (h.safeRefillTax || 0), 0);
        const totalNet = decum.reduce((s, h) => s + (h.yearlyNetWithdrawal ?? Math.max(0, (h.yearlyGrossWithdrawal ?? h.withdrawal ?? 0) - (h.yearlyTaxPaid || 0))), 0);
        const effTaxPct = totalGross > 0 ? (totalTax / totalGross) * 100 : 0;
        const requiredCapital = Math.max(0, results?.requiredCapitalAtRetirement ?? 0);
        const fundingGap = balanceAtRetirement - requiredCapital;
        const safeAmount = inputs?.enableBuckets
            ? (inputs.bucketSafeAmount != null ? Math.min(balanceAtRetirement, Number(inputs.bucketSafeAmount) || 0) : Math.min(balanceAtRetirement, requiredCapital))
            : 0;
        const surplusAmount = inputs?.enableBuckets ? Math.max(0, balanceAtRetirement - safeAmount) : balanceAtRetirement;
        return {
            totalGross,
            totalNet,
            totalTax,
            effTaxPct,
            requiredCapital,
            fundingGap,
            safeAmount,
            surplusAmount,
        };
    }, [results, balanceAtRetirement, inputs?.enableBuckets, inputs?.bucketSafeAmount]);
    const effTaxPct = bridgeStats.effTaxPct;

    // Budget & variable income summary across retirement years
    // Budget inflation switch (budget screen, shared): when on, budget amounts grow with inflation to each year —
    // the leading figures — and today's-prices figures are shown beside them. The target (withdrawal) stays fixed.
    const [budgetInflationOn] = useDisplayPref('budgetInflation');
    const [budgetTargetPct] = useBudgetTargetPct();
    const budgetTargetRatio = budgetTargetPct / 100;
    const budgetSummary = useMemo(
        () => summarizeBudgetData(budgetRaw, inputs, undefined, undefined, {
            targetRatio: budgetTargetRatio,
            ...(budgetInflationOn ? { inflationRate: budgetInflationRate(inputs, language) } : {}),
        }),
        [budgetRaw, inputs, budgetInflationOn, language, budgetTargetRatio]
    );
    const budgetToday = budgetSummary.today?.hasData ? budgetSummary.today : null;
    const budgetTodayByYear = useMemo(
        () => (budgetToday ? new Map(budgetToday.yearlyComparison.map((r) => [r.year, r])) : null),
        [budgetToday]
    );
    const budgetInflationPct = budgetToday ? +(budgetSummary.inflationRate * 100).toFixed(1) : 0;
    // Yearly inflation at which spending would go above the target (expenses grow, the target stays fixed)
    const budgetBreakEven = useMemo(() => budgetBreakEvenInflation(deferredBudgetRaw, deferredInputs), [deferredBudgetRaw, deferredInputs]);
    const pctLabel = (rate) => `${(rate * 100).toFixed(1)}%`;
    // A break-even rate is rounded UP (e.g. 3.04% → 3.1%) so the shown rate really causes the deficit
    const ceilPctLabel = (rate) => `${(Math.ceil(rate * 1000 - 1e-9) / 10).toFixed(1)}%`;
    const paramInflation = (parseFloat(inputs?.inflationRate) || 0) / 100;
    const budgetBreakEvenLine = budgetBreakEven && budgetBreakEven.firstYearRate !== undefined ? (() => {
        const { firstYearRate, firstYear, totalRate } = budgetBreakEven;
        const atRisk = firstYearRate !== null && paramInflation > 0 && paramInflation >= firstYearRate;
        const text = firstYearRate === null
            ? (isHe ? 'אינפלציה לא תגרום לחריגה מהיעד' : 'Inflation cannot push spending above the target')
            : firstYearRate === 0
                ? (isHe ? `חריגה מהיעד גם בלי אינפלציה (${firstYear})` : `Above the target even without inflation (${firstYear})`)
                : (isHe ? `חריגה תתחיל מאינפלציה של ${ceilPctLabel(firstYearRate)} לשנה (ב-${firstYear})` : `Spending exceeds the target from ${ceilPctLabel(firstYearRate)} yearly inflation (in ${firstYear})`);
        const title = [
            isHe ? 'ההוצאות גדלות לפי האינפלציה מהיום, היעד (המשיכה) קבוע.' : 'Expenses grow with inflation from today; the target (withdrawal) stays fixed.',
            totalRate === null
                ? (isHe ? 'הסכום הכולל לכל השנים לא יהפוך לגירעון גם באינפלציה של 50%' : 'The total over all years stays positive even at 50% inflation')
                : totalRate === 0
                    ? (isHe ? 'הסכום הכולל לכל השנים כבר בגירעון' : 'The total over all years is already negative')
                    : (isHe ? `הסכום הכולל לכל השנים יהפוך לגירעון מאינפלציה של ${ceilPctLabel(totalRate)}` : `The total over all years turns negative from ${ceilPctLabel(totalRate)} inflation`),
            isHe ? `האינפלציה בפרמטרים: ${pctLabel(paramInflation)}` : `Inflation in the parameters: ${pctLabel(paramInflation)}`,
        ].join('\n');
        return (
            <span
                data-testid="budget-breakeven-inflation"
                title={title}
                className={`leading-4 ${atRisk ? (isLight ? 'text-rose-600 font-semibold' : 'text-rose-400 font-semibold') : ''}`}
            >
                {text}
            </span>
        );
    })() : null;
    // Spending goal (global setting, default 75%): expenses at most this share of the withdrawal
    const ratioPct = budgetTargetPct;
    const budgetRatioBreakEven = useMemo(
        () => budgetBreakEvenInflation(deferredBudgetRaw, deferredInputs, undefined, undefined, { ratio: budgetTargetRatio }),
        [deferredBudgetRaw, deferredInputs, budgetTargetRatio]
    );
    const budgetRatioLine = budgetSummary.hasData && budgetSummary.yearsCount > 0 ? (() => {
        const over = budgetSummary.ratioOverYearsCount;
        const firstOver = budgetSummary.firstRatioOverYear;
        const be = budgetRatioBreakEven;
        const beRate = be && be.firstYearRate > 0 ? be.firstYearRate : null;
        const atRisk = over > 0 || (beRate !== null && paramInflation > 0 && paramInflation >= beRate);
        const text = over > 0
            ? (isHe ? `מעל ${ratioPct}% מהיעד מ-${firstOver} (${over} מתוך ${budgetSummary.yearsCount} ש׳)` : `Above ${ratioPct}% of target from ${firstOver} (${over} of ${budgetSummary.yearsCount}y)`)
            : beRate !== null
                ? (isHe ? `עד ${ratioPct}% מהיעד בכל השנים · נחצה מאינפלציה של ${ceilPctLabel(beRate)}` : `Within ${ratioPct}% of target every year · crossed from ${ceilPctLabel(beRate)} inflation`)
                : (isHe ? `עד ${ratioPct}% מהיעד בכל השנים` : `Within ${ratioPct}% of target every year`);
        const title = [
            isHe ? `יעד הוצאות: עד ${ratioPct}% מהמשיכה החודשית (נקבע במסך התקציב).` : `Spending goal: at most ${ratioPct}% of the monthly withdrawal (set in the budget screen).`,
            ...budgetSummary.yearlyComparison.map((r) => `${r.year}: ${r.pctOfTarget ?? '–'}%${r.overRatio ? ' ⚠' : ''}`),
            ...(beRate !== null && over === 0
                ? [isHe ? `אינפלציה של ${ceilPctLabel(beRate)} לשנה תעביר את ${be.firstYear} מעל ${ratioPct}% (האינפלציה בפרמטרים: ${pctLabel(paramInflation)})` : `${ceilPctLabel(beRate)} yearly inflation pushes ${be.firstYear} above ${ratioPct}% (parameters: ${pctLabel(paramInflation)})`]
                : []),
        ].join('\n');
        return (
            <span
                data-testid="budget-target-ratio"
                title={title}
                className={`leading-4 ${atRisk ? (isLight ? 'text-amber-600 font-semibold' : 'text-amber-400 font-semibold') : ''}`}
            >
                {text}
            </span>
        );
    })() : null;
    // Year-by-year: what the budget leaves over vs the target, and the running total (nominal, no returns)
    const budgetSavingsTooltip = budgetSummary.hasData && budgetSummary.yearlyComparison.length > 0
        ? [
            isHe ? 'חיסכון מול היעד לפי שנה (ללא תשואה):' : 'Savings vs target by year (no returns):',
            ...(budgetToday ? [isHe ? `תקציב עם אינפלציה ${budgetInflationPct}% לשנה (המספר בסוגריים: במחירי היום)` : `Budget with ${budgetInflationPct}% yearly inflation (in brackets: today's prices)`] : []),
            ...budgetSummary.yearlyComparison.map((r) => {
                const sign = (v) => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
                const t = budgetTodayByYear?.get(r.year);
                const todayPart = t ? ` (${sign(t.cumulativeDiff)})` : '';
                return isHe
                    ? `${r.year}: ${sign(r.yearDiff)} · מצטבר ${sign(r.cumulativeDiff)}${todayPart}`
                    : `${r.year}: ${sign(r.yearDiff)} · cumulative ${sign(r.cumulativeDiff)}${todayPart}`;
            }),
            ...(budgetSummary.deficitYearsCount > 0 && budgetSummary.worstYear
                ? [isHe
                    ? `שיא החריגה: ${fmt(Math.abs(budgetSummary.worstYear.diff))} לחודש ב-${budgetSummary.worstYear.year}`
                    : `Worst deficit: ${fmt(Math.abs(budgetSummary.worstYear.diff))}/mo in ${budgetSummary.worstYear.year}`]
                : [isHe ? `מכוסה בכל ${budgetSummary.yearsCount} השנים` : `Covered in all ${budgetSummary.yearsCount} years`]),
        ].join('\n')
        : '';

    // Checklist summary
    const checklistSummary = useMemo(
        () => summarizeChecklistData(checklistRaw),
        [checklistRaw]
    );

    // Pension + 4% capital interest summary at BOTH milestones: retirementEndAge (65) and officialAge (67)
    const pensionSummary = useMemo(() => {
        const rawSources = Array.isArray(inputs?.pensionIncomeSources) ? inputs.pensionIncomeSources : [];
        const sources = getIncomeSourcesWithProvidentAnnuities(rawSources.filter(isCountedPensionSource));
        const f161 = inputs?.pensionForm161d || null;
        const pensionParams = {
            ...(fiscalParameters || {}),
            retirementAge: officialAge,
            officialRetirementAge: officialAge,
            familyStatus,
            form161d: f161,
            currentAge: parseFloat(inputs?.currentAge),
            pensionView: getPensionView(
                { currentAge: inputs?.currentAge, inflationRate: inputs?.inflationRate, inflationModel: inputs?.inflationModel },
                purchasingPowerView
            ),
        };
        // In today's money the capital grows only by the return above inflation
        const growth = getPostPlanGrowth(inputs, results, { real: purchasingPowerView });
        const summaryObj = calculateRetirementIncomeSummary({
            currentAge: parseFloat(inputs?.currentAge),
            incomeSources: rawSources,
            retirementStartAge: retStartAge,
            retirementEndAge: retEndAge,
            capital: Math.max(0, endBalance),
            // Expenses in the same money as the capital and the pension
            monthlyExpenses: purchasingPowerView && results?.averageMonthlySpending > 0 ? results.averageMonthlySpending : desiredMonthly,
            postPlan: simulatePostPlanSavings({ inputs: { ...inputs, fiscalParameters, familyStatus }, results }),
            parameters: pensionParams,
        });
        const findMilestone = (targetAge) =>
            (summaryObj?.milestones || []).find((m) => Math.abs((m.age ?? -1) - targetAge) < 0.05) || null;

        const buildStage = (age) => {
            const ms = findMilestone(age);
            const inc = ms?.income || (sources.length ? calculateIncomeAtAge(sources, age, pensionParams) : null);
            const netMonthly = Math.round(inc?.totalNet || 0);
            const grossMonthly = Math.round(inc?.totalGross || 0);
            const taxMonthly = Math.round(inc?.tax || 0);
            const capital = Math.max(0, ms?.accumulatedCapital ?? endBalance);
            const ratePct = growth.nominalRateAt(age);
            const interestMonthly = Math.round((capital * (ratePct / 100)) / 12);
            return {
                age,
                netMonthly,
                grossMonthly,
                taxMonthly,
                capital,
                interestMonthly,
                ratePct,
                totalWithInterest: netMonthly + interestMonthly,
            };
        };

        return {
            hasData: sources.length > 0 || endBalance > 0,
            hasPensionSources: sources.length > 0,
            sourceCount: rawSources.filter((s) => s && s.enabled !== false).length || sources.length,
            atRetEnd: buildStage(retEndAge),
            atOfficial: buildStage(officialAge),
            commutationAmount: f161?.enabled ? Math.round(f161.commutationAmount || 0) : 0,
            form161dEnabled: Boolean(f161?.enabled),
        };
    }, [inputs, results, retStartAge, retEndAge, officialAge, endBalance, desiredMonthly, fiscalParameters, familyStatus, purchasingPowerView]);

    const stageRates = [...new Set([pensionSummary.atRetEnd?.ratePct, pensionSummary.atOfficial?.ratePct])].join('/');

    // Crash resilience summary (4 historical crashes) — computed in the worker
    const crashSummary = summaryAnalytics.crashSummary || EMPTY_CRASH_SUMMARY;
    const maxCrashEnd = useMemo(
        () => Math.max(1, endBalance, ...crashSummary.crashes.map((c) => Math.max(0, c.endBalance))),
        [crashSummary, endBalance]
    );

    // FIRE, 4% Rule SWR, real purchasing power & Margin of Safety
    const fireMetrics = useMemo(
        () => {
            if (!inputsValid) return null;
            try { return computeFireAndSafetyMetrics(inputs, nominalResults, budgetSummary, pensionSummary.atOfficial); } catch { return null; }
        },
        [inputsValid, inputs, nominalResults, budgetSummary, pensionSummary.atOfficial]
    );

    // Safe / Surplus bucket allocation & health verdict
    // Wait for the crash sweep: without it the verdict would assume every crash is survived
    const bucketHealth = useMemo(
        () => {
            if (!inputsValid || !summaryAnalytics.crashSummary) return null;
            try { return computeBucketHealthSummary(inputs, nominalResults, summaryAnalytics.crashSummary); } catch { return null; }
        },
        [inputsValid, inputs, nominalResults, summaryAnalytics.crashSummary]
    );

    // Life events summary (total expenses, total income, net impact)
    const lifeEventsSummary = useMemo(
        () => summarizeLifeEvents(inputs?.lifeEvents, currentAge, retEndAge),
        [inputs?.lifeEvents, currentAge, retEndAge]
    );

    // Plan vs Actual progress from profile history
    const planVsActual = useMemo(
        () => summarizePlanVsActual(profileHistoryState?.entries, inputs, profileHistoryState?.fetchedAt),
        [profileHistoryState, inputs]
    );

    // Top sensitivity drivers (Tornado)
    const topDrivers = useMemo(
        () => {
            if (!inputsValid) return [];
            try { return computeTopSensitivityDrivers(deferredInputs, deferredNominalResults?.balanceAtEnd ?? nominalResults?.balanceAtEnd ?? endBalance); } catch { return []; }
        },
        [inputsValid, deferredInputs, deferredNominalResults?.balanceAtEnd, nominalResults?.balanceAtEnd, endBalance]
    );
    const maxDriverAbs = useMemo(
        () => Math.max(1, ...topDrivers.map((d) => Math.max(Math.abs(d.upside), Math.abs(d.downside)))),
        [topDrivers]
    );

    // Theme helpers
    const cardCls = isLight
        ? 'bg-white border border-slate-200/90 shadow-sm'
        : 'bg-white/[0.06] border border-white/10 backdrop-blur-sm';
    const subCardCls = isLight
        ? 'bg-slate-50 border border-slate-200/70'
        : 'bg-slate-900/45 border border-white/10';
    const textPrimary = isLight ? 'text-slate-900' : 'text-white';
    const textSecondary = isLight ? 'text-slate-600' : 'text-slate-300';
    const textMuted = isLight ? 'text-slate-500' : 'text-slate-400';
    const shortcutBtnCls = isLight
        ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200/80 transition-colors'
        : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 bg-white/10 hover:bg-blue-500/20 text-slate-200 hover:text-blue-200 border border-white/10 transition-colors';
    const ArrowIcon = isHe ? ArrowUpLeft : ArrowUpRight;

    const aiScore = aiInsightsData?.readinessScore ?? null;
    // Ages: up to two digits after the point, no trailing zeros (53.83, 53.7)
    const fmtAgeDec = (age) => (age == null || !Number.isFinite(Number(age)) ? null : String(Math.round(Number(age) * 100) / 100));
    // From the last AI run: the computed recommended age and the first age with a full score (100)
    const codeAges = aiInsightsData?.codeReadiness?.checked?.length
        ? {
            recommended: fmtAgeDec(aiInsightsData.codeReadiness.recommendedAge),
            full: fmtAgeDec(aiInsightsData.codeReadiness.checked.find((r) => r.score >= 100)?.age),
        }
        : null;
    // Deterministic score from the same criteria the AI gets (account amounts, so the value-view switch does not move it)
    const codeScore = useMemo(() => {
        if (!summaryAnalytics.crashSummary) return null;
        const scoreResults = nominalResults;
        const baseDesired = Math.max(0, parseFloat(inputs?.monthlyNetIncomeDesired) || 0);
        const monthly = (() => {
            if (budgetSummary?.targetAvg > 0) return budgetSummary.targetAvg;
            const overrides = inputs?.yearlyIncomeOverrides;
            if (overrides && typeof overrides === 'object' && Object.keys(overrides).length > 0) {
                const vals = Object.values(overrides).map((v) => parseFloat(v)).filter((v) => Number.isFinite(v) && v > 0);
                if (vals.length > 0) return vals.reduce((s, v) => s + v, 0) / vals.length;
            }
            return baseDesired;
        })();
        const end = Number(scoreResults?.balanceAtEnd) || 0;
        return computeReadinessScore({
            crashSummary: summaryAnalytics.crashSummary,
            monteCarlo,
            historicalBacktest,
            fireMetrics,
            budgetSummary,
            endBalanceMonthsOfSpending: monthly > 0 ? Math.round((end / monthly) * 10) / 10 : null,
            fundingGap: (Number(scoreResults?.balanceAtRetirement) || 0) - (Number(scoreResults?.requiredCapitalAtRetirement) || 0),
        }, scoreResults);
    }, [summaryAnalytics.crashSummary, monteCarlo, historicalBacktest, nominalResults, inputs, budgetSummary, fireMetrics]);
    const codeScoreStatus = codeScore ? (codeScore.score >= STRONG_SCORE ? 'pass' : codeScore.score >= 60 ? 'partial' : 'fail') : null;
    const [showScoreCompare, setShowScoreCompare] = useState(false);
    const compareTitle = isHe ? 'לחץ להשוואת הקריטריונים: מחושב מול AI' : 'Click to compare the criteria: computed vs AI';
    const aiScoreStatus = aiScore >= 75 ? 'pass' : aiScore >= 50 ? 'partial' : 'fail';
    const crashStatus = crashSummary.survivedCount === crashSummary.totalCount
        ? 'pass'
        : crashSummary.survivedCount > 0 ? 'partial' : 'fail';

    const pensionBarMax = Math.max(
        1,
        desiredMonthly,
        pensionSummary.atRetEnd?.totalWithInterest || 0,
        pensionSummary.atOfficial?.totalWithInterest || 0
    );

    if (!inputsValid) {
        return (
            <div dir={isHe ? 'rtl' : 'ltr'} data-testid="summary-invalid-inputs"
                className={`rounded-2xl border p-5 ${isHe ? 'text-right' : 'text-left'} ${isLight ? 'border-amber-200 bg-amber-50 text-slate-800' : 'border-amber-400/30 bg-amber-500/10 text-gray-100'}`}>
                <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={18} className={isLight ? 'text-amber-600' : 'text-amber-300'} />
                    <h3 className="text-base font-bold">{isHe ? 'אי אפשר להציג את הסיכום: הקלט לא תקין' : 'The summary cannot be shown: invalid inputs'}</h3>
                </div>
                <ul className="list-disc ps-5 space-y-1 text-sm">
                    {inputErrors.map((e) => <li key={e}>{e}</li>)}
                </ul>
                <p className={`mt-2 text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    {isHe
                        ? 'תקן את הערכים בטופס והסיכום יחושב מחדש. אם הגיל הנוכחי מחושב מתאריך הלידה, הוא עולה עם הזמן ויכול לעבור את גיל הפרישה.'
                        : 'Fix the values in the form and the summary is recalculated. If the current age comes from the birth date, it grows over time and can pass the retirement age.'}
                </p>
            </div>
        );
    }

    if (showJourneyView) {
        return (
            <React.Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-indigo-400" /></div>}>
                <RetirementJourneyView
                    inputs={inputs}
                    results={results}
                    budgetData={budgetRaw}
                    fiscalParameters={fiscalParameters}
                    familyStatus={familyStatus}
                    purchasingPowerView={purchasingPowerView}
                    budgetInflationRatePct={budgetInflationPct}
                    budgetTargetRatio={budgetTargetRatio}
                    valueViewEnabled={valueViewEnabled}
                    language={language}
                    isLight={isLight}
                    onBack={() => setShowJourneyView(false)}
                    onOpenAgeHorizon={onOpenAgeHorizon}
                />
            </React.Suspense>
        );
    }

    return (
        <div
            className={`space-y-2.5 pb-2 ${isHe ? 'text-right' : 'text-left'}`}
            dir={isHe ? 'rtl' : 'ltr'}
        >
            {/* Header Strip */}
            <div className={`${cardCls} rounded-xl px-4 py-2 flex flex-col gap-1.5`}>
            <div className="flex items-center justify-between gap-2 sm:gap-4 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`shrink-0 p-1.5 rounded-xl ${isLight ? 'bg-indigo-50 text-indigo-600' : 'bg-indigo-500/15 text-indigo-400'}`}>
                        <Sparkles size={18} />
                    </div>
                    <h2 className={`text-[17px] font-bold leading-tight truncate ${textPrimary}`}>
                        {isHe ? 'סיכום מוכנות לפרישה — מבט על מלא' : 'Retirement Readiness — Full Executive Summary'}
                    </h2>
                </div>
                <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                    {codeScore && (
                        <button type="button" onClick={() => setShowScoreCompare(true)} className="cursor-pointer hover:brightness-110 print:pointer-events-none" data-testid="summary-code-score-button">
                            <RetirementStatusBadge status={codeScoreStatus} isLight={isLight} icon={Gauge} title={compareTitle}>
                                <span data-testid="summary-code-score">{isHe ? 'ציון מחושב:' : 'Computed:'}</span>
                                <strong dir="ltr" className="tabular-nums">{codeScore.score}/100</strong>
                            </RetirementStatusBadge>
                        </button>
                    )}
                    {showScoreCompare && codeScore && (
                        <ScoreCompareWindow
                            code={codeScore}
                            aiScore={Number.isFinite(aiScore) ? aiScore : null}
                            aiStatedScore={aiInsightsData?.aiStatedScore}
                            aiBreakdown={aiInsightsData?.scoreBreakdown}
                            aiAdjustment={aiInsightsData?.scoreAdjustment}
                            isHebrew={isHe}
                            isLight={isLight}
                            onClose={() => setShowScoreCompare(false)}
                        />
                    )}
                    {Number.isFinite(aiScore) && (
                        <RetirementStatusBadge
                            status={aiScoreStatus}
                            isLight={isLight}
                            icon={BrainCircuit}
                            title={isHe
                                ? `ציון מוכנות AI · שורד ${crashSummary.survivedCount}/${crashSummary.totalCount} משברים${monteCarlo ? ` · מימון משיכות במונטה קרלו ${monteCarlo.successRatePct}%` : ''}`
                                : `AI Readiness Score · ${crashSummary.survivedCount}/${crashSummary.totalCount} crashes${monteCarlo ? ` · MC withdrawals funded ${monteCarlo.successRatePct}%` : ''}`}
                        >
                            <span>{isHe ? 'ציון AI:' : 'AI Score:'}</span>
                            <strong dir="ltr" className="tabular-nums">{aiScore}/100</strong>
                        </RetirementStatusBadge>
                    )}
                    <Assumptions inputs={configuredInputs} result={results} language={language} light={isLight}
                        today={purchasingPowerView} fiscalUpdatedAt={fiscalParametersUpdatedAt} />
                    <button
                        type="button"
                        onClick={() => setShowJourneyView(true)}
                        disabled={!results?.history?.length}
                        data-testid="summary-open-journey-btn"
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors print:hidden disabled:opacity-50 ${
                            isLight
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                : 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35 hover:bg-indigo-500/30'
                        }`}
                        title={isHe ? 'ציר זמן שנתי מלא מהיום עד תחילת שנות הפנסיה' : 'Full annual timeline from today through early pension years'}
                    >
                        <CalendarRange size={13} />
                        <span>{isHe ? 'מסע לפרישה' : 'Journey Timeline'}</span>
                    </button>
                    {valueViewEnabled && (
                        <ValueViewToggle inputs={configuredInputs} language={language} isLight={isLight} variant="pill" />
                    )}
                    <button
                        type="button"
                        onClick={() => setShowReport(true)}
                        disabled={!results?.history?.length || summaryAnalytics.isLoading}
                        className={`${shortcutBtnCls} print:hidden disabled:opacity-50`}
                        title={isHe ? 'הדפס / שמור כ-PDF' : 'Print / Save as PDF'}
                        aria-label={isHe ? 'הדפס / שמור כ-PDF' : 'Print / Save as PDF'}
                    >
                        <Printer size={13} />
                        <span className="hidden sm:inline">{isHe ? 'דוח PDF' : 'PDF report'}</span>
                    </button>
                    {showReport && (
                        <React.Suspense fallback={<span role="status">…</span>}>
                            <ReportPreview language={language} light={isLight} onClose={() => setShowReport(false)}
                                inputs={inputs} results={results} profileName={profileName} strategy={withdrawalStrategyLabel}
                                analytics={summaryAnalytics} score={loadingExternal ? null : codeScore?.score} />
                        </React.Suspense>
                    )}
                </div>
            </div>
            {/* Parameters line: full width so all items stay on a single line whenever there is room */}
            <p className={`text-sm font-medium ${textSecondary}`}>
                {headerParameters.map(([label, value, note], index) => (
                    <React.Fragment key={label}>
                        {index > 0 && <span className="mx-1" aria-hidden="true">·</span>}
                        <span className="inline-block whitespace-nowrap">
                            {label}{' '}
                            <bdi title={note} className={`font-semibold tabular-nums ${note
                                ? (isLight ? 'text-red-700' : 'text-red-300')
                                : (isLight ? 'text-cyan-800' : 'text-cyan-300')}`}>{value}</bdi>
                        </span>
                    </React.Fragment>
                ))}
            </p>
            <details className={`text-xs ${textSecondary}`}>
                <summary className={`cursor-pointer font-semibold ${textPrimary}`}>
                    {isHe ? 'הנחות החישוב ומקורות הנתונים' : 'Calculation assumptions and data sources'}
                </summary>
                <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                    <dt>{isHe ? 'תשואה שנתית בסיסית / אינפלציה / מס רווחי הון' : 'Base annual return / inflation / capital gains tax'}</dt>
                    <dd><bdi>{inputs.annualReturnRate}% / {inputs.inflationRate ?? 0}% / {inputs.taxRate}%</bdi></dd>
                    <dt>{isHe ? 'מודל החישוב / תשואות לפי שנה' : 'Calculation model / yearly return overrides'}</dt>
                    <dd>
                        {inputs.inflationModel === 'real' ? (isHe ? 'ריאלי' : 'Real') : (isHe ? 'נומינלי' : 'Nominal')}
                        {' · '}
                        {inputs.variableRatesEnabled ? (isHe ? 'מופעלות' : 'On') : (isHe ? 'כבויות' : 'Off')}
                    </dd>
                    <dt>{isHe ? 'מקור נתוני המס והקצבאות' : 'Tax and benefits data source'}</dt>
                    <dd>{fiscalParameters
                        ? (isHe ? 'הגדרות החשבון' : 'Account settings')
                        : (isHe ? 'ברירות המחדל באפליקציה' : 'Application defaults')}
                        {fiscalParameters && ` · ${fiscalUpdated
                            ? (isHe ? `נשמרו ב-${fiscalUpdated}` : `saved ${fiscalUpdated}`)
                            : (isHe ? 'מועד השמירה אינו זמין' : 'Save date unavailable')}`}
                    </dd>
                    <dt>{isHe ? 'תרחיש בחישוב' : 'Scenario applied to the projection'}</dt>
                    <dd>{scenarioRates.length > 0
                        ? scenarioRates.map(([year, rate]) => <bdi key={year} className="me-2 inline-block">{year} · {rate.toFixed(1)}%</bdi>)
                        : (isHe ? 'ללא שינויי תשואה מתרחיש' : 'No scenario return adjustments')}
                    </dd>
                </dl>
            </details>
            {/* Status badges: the full width of the card, so they stay on one line when there is room */}
                    <div className="flex flex-wrap items-center gap-2">
                        {Number.isFinite(results?.balanceAtEnd) && (
                            <RetirementStatusBadge status={hasSurplus ? 'pass' : 'fail'} isLight={isLight}>
                                {hasSurplus
                                    ? (isHe ? 'המשיכות לפי האסטרטגיה מכוסות' : 'Strategy withdrawals funded')
                                    : (isHe ? `גירעון בגיל ${results?.ranOutAtAge != null ? Number(results.ranOutAtAge).toFixed(2) : retEndAge}` : `Shortfall at ${results?.ranOutAtAge != null ? Number(results.ranOutAtAge).toFixed(2) : retEndAge}`)}
                            </RetirementStatusBadge>
                        )}
                        <RetirementIncomeCoverageStatus
                            coverage={results?.retirementIncomeCoverage}
                            isHe={isHe}
                            isLight={isLight}
                            formatCurrency={fmt}
                            showBadge
                        />
                        {crashSummary.totalCount > 0 && (
                            <RetirementStatusBadge status={crashStatus} isLight={isLight} icon={crashStatus === 'pass' ? ShieldCheck : ShieldAlert}>
                                <span>{isHe ? 'עמידה במשברים' : 'Crashes survived'}</span>
                                <bdi dir="ltr" className="tabular-nums">{crashSummary.survivedCount}/{crashSummary.totalCount}</bdi>
                            </RetirementStatusBadge>
                        )}
                        {historicalBacktest && historicalBacktest.totalCohorts > 0 && (() => {
                            const hbStatus = historicalBacktest.successRate >= 90
                                ? 'pass'
                                : historicalBacktest.successRate >= 75
                                    ? 'partial'
                                    : 'fail';
                            const hbTitle = isHe
                                ? `בדיקת עבר היסטורית 80/20 (${historicalBacktest.firstStartYear}–${historicalBacktest.lastStartYear}): ${historicalBacktest.survivedCount}/${historicalBacktest.totalCohorts} מחזורים שרדו · מעל ${historicalBacktest.abovePlanCount ?? 0} · באזור ${historicalBacktest.nearPlanCount ?? 0} · מתחת ${historicalBacktest.belowPlanSurvivedCount ?? 0}${historicalBacktest.worstYear != null ? ` · שנה גרועה: ${historicalBacktest.worstYear}` : ''}`
                                : `Historical 80/20 backtest (${historicalBacktest.firstStartYear}–${historicalBacktest.lastStartYear}): ${historicalBacktest.survivedCount}/${historicalBacktest.totalCohorts} survived · Above ${historicalBacktest.abovePlanCount ?? 0} · Near ${historicalBacktest.nearPlanCount ?? 0} · Below ${historicalBacktest.belowPlanSurvivedCount ?? 0}${historicalBacktest.worstYear != null ? ` · Worst: ${historicalBacktest.worstYear}` : ''}`;
                            const badge = (
                                <RetirementStatusBadge status={hbStatus} isLight={isLight} icon={History} title={hbTitle}>
                                    <span>{isHe ? 'בדיקת עבר' : 'Historical'}</span>
                                    <bdi dir="ltr" className="tabular-nums">{historicalBacktest.successRate}%</bdi>
                                </RetirementStatusBadge>
                            );
                            return onOpenHistoricalBacktest ? (
                                <button type="button" onClick={onOpenHistoricalBacktest} className="cursor-pointer hover:brightness-110 print:pointer-events-none">
                                    {badge}
                                </button>
                            ) : badge;
                        })()}
                        {fireMetrics?.swrGrossPct > 0 && (
                            <RetirementStatusBadge
                                status={fireMetrics.swrGrossPct <= 4 ? 'pass' : 'partial'}
                                isLight={isLight}
                                icon={Gauge}
                                title={isHe
                                    ? 'משיכה שנתית ממוצעת ברוטו לאורך הפרישה, כאחוז מהתיק בתחילת הפרישה. 4% משמש כאן כנקודת ייחוס.'
                                    : 'Average annual gross withdrawal over retirement as a share of the starting portfolio. 4% is shown as a reference.'}
                            >
                                <span>{isHe ? 'משיכה ממוצעת מול 4%' : 'Average withdrawal vs 4%'}</span>
                                <bdi dir="ltr" className="tabular-nums">{fireMetrics.swrGrossPct.toFixed(2)}%</bdi>
                            </RetirementStatusBadge>
                        )}
                    </div>
            </div>

            {/* Row 1: 4 Large Hero KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                {/* KPI 1: Capital */}
                <div className={`${cardCls} rounded-xl px-3.5 py-2.5 flex flex-col justify-between`}>
                    <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-semibold ${textMuted}`}>
                            {isHe ? `יתרה בגיל ${retEndAge}` : `Balance at ${retEndAge}`}
                        </span>
                        <CalendarRange size={15} className={isLight ? 'text-blue-500' : 'text-blue-400'} />
                    </div>
                    <div className={`text-2xl font-extrabold tabular-nums mt-0.5 ${hasSurplus ? textPrimary : (isLight ? 'text-rose-600' : 'text-rose-400')}`}>
                        {fmt(endBalance)}
                        {Number.isFinite(minEndBalance) && minEndBalance < endBalance && (
                            <span
                                className={`text-xs font-semibold ms-1.5 ${minEndBalance < 0 ? (isLight ? 'text-rose-600' : 'text-rose-400') : (isLight ? 'text-amber-600' : 'text-amber-400')}`}
                                title={endBalanceRange?.mode === 'bucket'
                                    ? (isHe ? 'יתרה מינימלית בטווח הדלי הבטוח (כמו במסך התוצאות)' : 'Minimum balance across the safe bucket range (as on the results screen)')
                                    : endBalanceRange?.mode === 'market'
                                        ? (isHe ? 'יתרה מינימלית ברצף שוק רע בתחילת הפרישה (כמו במסך התוצאות)' : 'Minimum balance with bad market years early in retirement (as on the results screen)')
                                        : (isHe ? 'יתרה מינימלית כשהריביות הנמוכות שלך בהתחלה (כמו במסך התוצאות)' : 'Minimum balance with your lowest rates first (as on the results screen)')}
                            >
                                ({isHe ? 'מינ׳' : 'min'} {fmtShort(minEndBalance)})
                            </span>
                        )}
                    </div>
                    {(() => {
                        const gap = bridgeStats.fundingGap;
                        const req = bridgeStats.requiredCapital;
                        const gapColor = gap < 0
                            ? (isLight ? 'text-rose-600' : 'text-rose-400')
                            : (req > 0 && gap < req * 0.15)
                                ? (isLight ? 'text-amber-600' : 'text-amber-400')
                                : (isLight ? 'text-emerald-600' : 'text-emerald-400');
                        const gapTooltip = isHe
                            ? `הון בפרישה: ${fmt(balanceAtRetirement)} · נדרש למימון: ${fmt(req)} · הפרש: ${fmtSigned(gap)}`
                            : `At retire: ${fmt(balanceAtRetirement)} · Required: ${fmt(req)} · Gap: ${fmtSigned(gap)}`;
                        return (
                            <div className={`text-[11px] ${textMuted} mt-0.5 truncate tabular-nums`} title={gapTooltip}>
                                {fireMetrics && fireMetrics.inflationRate > 0 ? (
                                    <>
                                        {isHe ? 'ריאלי: ' : 'Real: '}
                                        <span className={`font-semibold ${textSecondary}`}>{fmtShort(fireMetrics.realEndBalance)}</span>
                                        <span className="mx-1">·</span>
                                        {isHe ? 'בפרישה: ' : 'Retire: '}
                                        <span className="inline-flex items-baseline gap-1">
                                            <span dir="ltr" className={textSecondary}>{fmtShort(balanceAtRetirement)}</span>
                                            {req > 0 && (
                                                <span dir="ltr" className={`font-semibold ${gapColor}`}>
                                                    ({fmtSignedShort(gap)})
                                                </span>
                                            )}
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        {isHe ? 'הון בפרישה: ' : 'At retire: '}
                                        <span className="inline-flex items-baseline gap-1">
                                            <span dir="ltr" className={`font-semibold ${textSecondary}`}>{fmtShort(balanceAtRetirement)}</span>
                                            {req > 0 && (
                                                <span dir="ltr" className={`font-semibold ${gapColor}`}>
                                                    ({fmtSignedShort(gap)})
                                                </span>
                                            )}
                                        </span>
                                    </>
                                )}
                            </div>
                        );
                    })()}
                    <MonthlyBreakEven amounts={results?.monthlyBreakEven} isHe={isHe} isLight={isLight} formatCurrency={fmt} />
                </div>

                {/* KPI 2: Average Monthly Withdrawal */}
                <div className={`${cardCls} rounded-xl px-3.5 py-2.5 flex flex-col justify-between`}>
                    <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-semibold ${textMuted}`}>
                            {isHe ? 'משיכה חודשית ממוצעת' : 'Avg Monthly Withdrawal'}
                        </span>
                        <TrendingUp size={15} className={isLight ? 'text-cyan-600' : 'text-cyan-400'} />
                    </div>
                    <div className={`text-2xl font-extrabold tabular-nums mt-0.5 ${textPrimary}`}>
                        <span>{fmt(avgNetWithdrawal)}</span>
                        <span className={`text-sm font-medium ${textMuted} ms-1`}>{isHe ? '/ח׳' : '/mo'}</span>
                    </div>
                    <div className={`text-[11px] ${textMuted} mt-0.5 truncate tabular-nums`}>
                        {avgGrossWithdrawal > 0 && avgGrossWithdrawal !== avgNetWithdrawal ? (
                            <>
                                {isHe ? 'ברוטו: ' : 'Gross: '}
                                <span className={`font-semibold ${textSecondary}`}>{fmt(avgGrossWithdrawal)}</span>
                                {breakEvenWithdrawal != null && (
                                    <>
                                        <span className="mx-1">·</span>
                                        {isHe ? 'ממוצע לאיזון: ' : 'Break-even average: '}
                                        <span className={textSecondary}>{fmt(breakEvenWithdrawal)}</span>
                                    </>
                                )}
                            </>
                        ) : breakEvenWithdrawal != null ? (
                            <>
                                {isHe ? 'משיכה נטו לאיזון (ממוצע): ' : 'Average net withdrawal at break-even: '}
                                <span className={`font-semibold ${textSecondary}`}>{fmt(breakEvenWithdrawal)}</span>
                            </>
                        ) : (
                            <span>{isHe ? 'נטו ממוצע בתקופת הפרישה' : 'Average net in retirement'}</span>
                        )}
                    </div>
                </div>

                {/* KPI 3: Budget vs Target */}
                <div className={`${cardCls} rounded-xl px-3.5 py-2.5 flex flex-col justify-between`}>
                    <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-semibold ${textMuted}`}>
                            {isHe ? 'תקציב מול יעד (בפרישה)' : 'Budget vs Target'}
                        </span>
                        <Wallet size={15} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                    </div>
                    <div
                        className={`text-2xl font-extrabold tabular-nums mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis ${textPrimary}`}
                        title={budgetToday ? (isHe
                            ? `ממוצע חודשי בפרישה עם אינפלציה ${budgetInflationPct}% לשנה: ${fmt(budgetSummary.budgetAvg)} (${budgetSummary.pctOfTarget ?? '–'}% מהיעד)\nבמחירי היום: ${fmt(budgetToday.budgetAvg)} (${budgetToday.pctOfTarget ?? '–'}% מהיעד)`
                            : `Avg monthly in retirement with ${budgetInflationPct}% inflation: ${fmt(budgetSummary.budgetAvg)} (${budgetSummary.pctOfTarget ?? '–'}% of target)\nToday's prices: ${fmt(budgetToday.budgetAvg)} (${budgetToday.pctOfTarget ?? '–'}% of target)`) : undefined}
                    >
                        {budgetSummary.hasData ? fmt(budgetSummary.budgetAvg) : fmt(budgetSummary.targetAvg || desiredMonthly)}
                        {budgetSummary.hasData && budgetSummary.pctOfTarget != null && (
                            <span className={`text-xs font-semibold ms-1.5 ${textMuted}`}>
                                ({isHe ? `${budgetSummary.pctOfTarget}% מהיעד` : `${budgetSummary.pctOfTarget}% of target`})
                            </span>
                        )}
                        {budgetToday && (
                            <span className={`text-xs font-semibold ms-1.5 ${textMuted}`}>
                                {isHe ? `היום ${fmtShort(budgetToday.budgetAvg)}` : `today ${fmtShort(budgetToday.budgetAvg)}`}
                            </span>
                        )}
                    </div>
                    <div className={`text-[11px] mt-0.5 truncate font-medium ${
                        !budgetSummary.hasData
                            ? textMuted
                            : budgetSummary.deficitYearsCount > 0
                                ? (isLight ? 'text-rose-600' : 'text-rose-400')
                                : (isLight ? 'text-emerald-600' : 'text-emerald-400')
                    }`}>
                        {budgetSummary.hasData
                            ? (budgetSummary.deficitYearsCount > 0
                                ? (isHe
                                    ? `חריגה ב-${budgetSummary.deficitYearsCount}/${budgetSummary.yearsCount} ש׳ (שיא ${fmtShort(Math.abs(budgetSummary.worstYear?.diff || 0))} ב-${budgetSummary.worstYear?.year})`
                                    : `Deficit in ${budgetSummary.deficitYearsCount}/${budgetSummary.yearsCount}y`)
                                : (isHe
                                    ? `מרווח ממוצע ${fmtSignedShort(budgetSummary.avgDiff)}${budgetSummary.pctOfTarget != null ? ` (${100 - budgetSummary.pctOfTarget}%)` : ''}`
                                    : `Avg buffer ${fmtSignedShort(budgetSummary.avgDiff)}${budgetSummary.pctOfTarget != null ? ` (${100 - budgetSummary.pctOfTarget}%)` : ''}`))
                            : (budgetSummary.hasVariableIncome
                                ? (isHe ? `יעד משתנה: ${fmtShort(budgetSummary.targetMin)}–${fmtShort(budgetSummary.targetMax)}` : `Variable: ${fmtShort(budgetSummary.targetMin)}–${fmtShort(budgetSummary.targetMax)}`)
                                : (isHe ? 'יעד חודשי (אין תקציב)' : 'Monthly target (no budget)'))}
                    </div>
                </div>

                {/* KPI 4: Official Pension (net pension only as main figure, +4% capital underneath) */}
                <div className={`${cardCls} rounded-xl px-3.5 py-2.5 flex flex-col justify-between`}>
                    <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-semibold ${textMuted}`}>
                            {isHe ? `פנסיה נטו (${officialAge})` : `Net Pension (${officialAge})`}
                        </span>
                        <Landmark size={15} className={isLight ? 'text-indigo-600' : 'text-indigo-400'} />
                    </div>
                    <div className={`text-2xl font-extrabold tabular-nums mt-0.5 ${textPrimary}`}>
                        {pensionSummary.hasData ? (
                            <>
                                <span>{fmt(pensionSummary.atOfficial.netMonthly)}</span>
                                <span className={`text-sm font-medium ${textMuted} ms-1`}>{isHe ? '/ח׳' : '/mo'}</span>
                            </>
                        ) : '—'}
                    </div>
                    <div className={`text-[11px] mt-0.5 truncate ${isLight ? 'text-amber-700' : 'text-amber-300/90'}`}>
                        {pensionSummary.hasData
                            ? (isHe
                                ? `+ ${pensionSummary.atOfficial.ratePct}% מהון: ${fmt(pensionSummary.atOfficial.interestMonthly)}/ח׳`
                                : `+ ${pensionSummary.atOfficial.ratePct}% capital: ${fmt(pensionSummary.atOfficial.interestMonthly)}/mo`)
                            : (isHe ? 'לא הוגדרו קצבאות' : 'No pension sources')}
                    </div>
                </div>
            </div>

            {/* Row 1.5: FIRE, 4% SWR Gauge & Margin of Safety */}
            {fireMetrics && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                    {/* Card A: 4% Rule & SWR Gauge */}
                    <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Gauge size={16} className={isLight ? 'text-teal-600' : 'text-teal-400'} />
                                <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                    {isHe ? 'חוק ה-4% ושיעור משיכה' : '4% Rule & Withdrawal Rate'}
                                </h3>
                            </div>
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                                fireMetrics.swrStatus === 'perpetual' || fireMetrics.swrStatus === 'safe'
                                    ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                    : fireMetrics.swrStatus === 'bridge_ok'
                                        ? (isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300')
                                        : (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                            }`}>
                                {fireMetrics.swrStatus === 'perpetual'
                                    ? (isHe ? 'מתחת ל-3.5% · משמר הון ✓' : '<3.5% · Perpetual ✓')
                                    : fireMetrics.swrStatus === 'safe'
                                        ? (isHe ? 'עומד בחוק ה-4% ✓' : 'Passes 4% Rule ✓')
                                        : fireMetrics.swrStatus === 'bridge_ok'
                                            ? (isHe ? 'סביר לגישור קצר' : 'OK for Short Bridge')
                                            : (isHe ? 'משיכה גבוהה' : 'High Withdrawal')}
                            </span>
                        </div>

                        <div className="flex-1 flex flex-col justify-center gap-2">
                            <div className="flex items-baseline justify-between gap-2">
                                <div>
                                    <span className={`text-2xl font-extrabold tabular-nums ${textPrimary}`}>
                                        <span dir="ltr" className="inline-block">{fireMetrics.swrGrossPct.toFixed(2)}%</span>
                                    </span>
                                    <span className={`text-xs ${textMuted} ms-1.5`}>
                                        {isHe ? `ברוטו (נטו ${fireMetrics.swrNetPct.toFixed(2)}%)` : `gross (net ${fireMetrics.swrNetPct.toFixed(2)}%)`}
                                    </span>
                                </div>
                                <span className={`text-[11px] ${textMuted}`}>
                                    {isHe ? 'תקרת 4%: ' : '4% cap: '}
                                    <strong className={textSecondary}>{fmt(fireMetrics.fourPctMonthlyGross)}</strong>
                                </span>
                            </div>

                            {/* Visual 0%..6% SWR Gauge */}
                            <div className="space-y-1" dir="ltr">
                                <div className="relative h-2.5 rounded-full overflow-hidden flex">
                                    <div className="h-full bg-emerald-500/80" style={{ width: '58.3%' }} />
                                    <div className="h-full bg-teal-400/80" style={{ width: '8.3%' }} />
                                    <div className="h-full bg-amber-400/85" style={{ width: '16.7%' }} />
                                    <div className="h-full bg-rose-500/85" style={{ width: '16.7%' }} />
                                    {/* 4% reference tick */}
                                    <div className="absolute top-0 bottom-0 w-[1.5px] bg-white/90" style={{ left: '66.6%' }} title="4.0%" />
                                    {/* User SWR pin */}
                                    <div
                                        className="absolute top-[-1px] bottom-[-1px] w-2 rounded-full bg-white ring-2 ring-slate-900 shadow"
                                        style={{ left: `calc(${Math.min(97, Math.max(2, (fireMetrics.swrGrossPct / 6) * 100))}% - 4px)` }}
                                    />
                                </div>
                                <div className={`flex justify-between text-[9px] tabular-nums ${textMuted}`}>
                                    <span>0%</span>
                                    <span>3.5%</span>
                                    <span className="font-bold">4.0%</span>
                                    <span>5%</span>
                                    <span>6%+</span>
                                </div>
                            </div>
                        </div>

                        <div className={`mt-auto flex items-center justify-between text-[11px] pt-1 border-t ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'}`}>
                            <span>
                                {isHe ? 'שנות מחיה ב-0% תשואה ריאלית: ' : 'Runway @ 0% real: '}
                                <strong className={textPrimary}>
                                    {fireMetrics.runwayYearsAtZeroReal != null ? `${fireMetrics.runwayYearsAtZeroReal} ${isHe ? 'ש׳' : 'y'}` : '—'}
                                </strong>
                            </span>
                            <span className={textMuted}>
                                {isHe ? `גישור: ${fireMetrics.bridgeYears} ש׳` : `Bridge: ${fireMetrics.bridgeYears}y`}
                            </span>
                        </div>
                    </div>

                    {/* Card B: FIRE Status & Real Purchasing Power */}
                    <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Flame size={16} className={isLight ? 'text-orange-500' : 'text-orange-400'} />
                                <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                    {isHe ? 'עצמאות כלכלית (FIRE)' : 'FIRE & Independence'}
                                </h3>
                            </div>
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                                fireMetrics.fireTier === 'full_fire_now' || fireMetrics.fireTier === 'coast_to_full'
                                    ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                    : fireMetrics.fireTier === 'coast_fire' || fireMetrics.fireTier === 'full_at_retire'
                                        ? (isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300')
                                        : (isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-slate-200')
                            }`}>
                                {fireMetrics.fireTier === 'full_fire_now'
                                    ? (isHe ? 'FIRE מלא כבר היום! ✓' : 'Full FIRE Today ✓')
                                    : fireMetrics.fireTier === 'coast_to_full'
                                        ? (isHe ? 'Coast FIRE ← FIRE מלא ✓' : 'Coast → Full FIRE ✓')
                                        : fireMetrics.fireTier === 'full_at_retire'
                                            ? (isHe ? 'FIRE מלא בפרישה ✓' : 'Full FIRE at Retire ✓')
                                            : fireMetrics.fireTier === 'coast_fire'
                                                ? (isHe ? 'Coast FIRE הושג ✓' : 'Coast FIRE Reached ✓')
                                                : (isHe ? 'בדרך ל-FIRE' : 'Building to FIRE')}
                            </span>
                        </div>

                        <div className="flex-1 flex flex-col justify-center space-y-2">
                            <div className="space-y-1.5">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                                    <span className={textMuted}
                                        title={isHe
                                            ? `יעד הוצאה חודשי של ${fmt(fireMetrics.fireMonthlySpending)} כפול 300, לפני קיזוז הכנסות נוספות`
                                            : `Monthly spending target of ${fmt(fireMetrics.fireMonthlySpending)} multiplied by 300, before other income`}>
                                        {isHe ? 'יעד הון לפי כלל ה־300: ' : 'Capital target (Rule of 300): '}
                                        <bdi className={`font-bold tabular-nums ${textPrimary}`}>{fmt(fireMetrics.fireNumber)}</bdi>
                                    </span>
                                    <span className={`font-bold tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                        {isHe ? `היום ${fireMetrics.firePctToday}% · בפרישה ${fireMetrics.firePctAtRetirement}%` : `Now ${fireMetrics.firePctToday}% · Retire ${fireMetrics.firePctAtRetirement}%`}
                                    </span>
                                </div>
                                <div className={`relative w-full h-2.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                    <div
                                        className="absolute inset-y-0 start-0 bg-blue-400/45 rounded-full"
                                        style={{ width: `${Math.min(100, fireMetrics.firePctAtRetirement)}%` }}
                                    />
                                    <div
                                        className="absolute inset-y-0 start-0 bg-gradient-to-r from-orange-500 to-emerald-500 rounded-full"
                                        style={{ width: `${Math.min(100, fireMetrics.firePctToday)}%` }}
                                    />
                                </div>
                            </div>

                            <div className={`${subCardCls} rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-xs`}>
                            <div className="min-w-0">
                                <div className={`text-[10px] ${textMuted}`}>
                                    {isHe
                                        ? `כוח קנייה ריאלי בגיל ${retEndAge} (אינפלציה ${fireMetrics.inflationRate}%)`
                                        : `Real power at ${retEndAge} (${fireMetrics.inflationRate}% inflation)`}
                                </div>
                                <div className={`text-sm font-extrabold tabular-nums mt-0.5 ${textPrimary}`}>
                                    <span>{fmtShort(fireMetrics.realEndBalance)}</span>
                                    <span className={`text-[10px] font-normal ${textMuted} ms-1.5`}>
                                        ({isHe ? `שימור ${fireMetrics.realPreservationPct}%` : `${fireMetrics.realPreservationPct}% preserved`})
                                    </span>
                                </div>
                                {fireMetrics.inflationRate > 0 && desiredMonthly > 0 && (
                                    <div className={`text-[10px] ${textMuted} mt-0.5 truncate`}>
                                        {isHe
                                            ? `יעד ${fmt(desiredMonthly)} היום = ${fmt(fireMetrics.nominalDesiredAtEnd)} נומינלי בגיל ${retEndAge}`
                                            : `${fmt(desiredMonthly)} today = ${fmt(fireMetrics.nominalDesiredAtEnd)} nominal at ${retEndAge}`}
                                    </div>
                                )}
                            </div>
                            {onOpenInflation && (
                                <button type="button" onClick={onOpenInflation} className={`${shortcutBtnCls} print:hidden`}>
                                    <span>{isHe ? 'אינפלציה' : 'Inflation'}</span>
                                    <ArrowIcon size={12} />
                                </button>
                            )}
                            </div>
                        </div>
                    </div>

                    {/* Card C: Margin of Safety & Guaranteed Pension Floor */}
                    <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <ShieldCheck size={16} className={isLight ? 'text-blue-600' : 'text-blue-400'} />
                                <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                    {isHe ? 'מרווח ביטחון ורצפת קצבאות' : 'Margin of Safety & Income Floor'}
                                </h3>
                            </div>
                        </div>

                        <div className="flex-1 flex flex-col justify-center gap-2">
                            <div className="grid grid-cols-2 gap-2">
                                <div className={`${subCardCls} rounded-lg p-2`}>
                                    <div className={`text-[10px] ${textMuted}`}>
                                        {isHe ? 'תשואת איזון מינימלית' : 'Break-even Return'}
                                    </div>
                                    <div className={`text-lg font-extrabold tabular-nums mt-0.5 ${textPrimary}`}>
                                        <span dir="ltr" className="inline-block">
                                            {fireMetrics.breakEvenReturn !== null ? `${fireMetrics.breakEvenReturn.toFixed(1)}%` : '—'}
                                        </span>
                                    </div>
                                    <div className={`text-[10px] mt-0.5 font-medium ${
                                        (fireMetrics.returnMarginOfSafety ?? 0) >= 2
                                            ? (isLight ? 'text-emerald-600' : 'text-emerald-400')
                                            : (isLight ? 'text-amber-600' : 'text-amber-400')
                                    }`}>
                                        {fireMetrics.returnMarginOfSafety !== null
                                            ? (isHe ? `מרווח ${fireMetrics.returnMarginOfSafety >= 0 ? '+' : ''}${fireMetrics.returnMarginOfSafety}% מתשואה מתוכננת` : `${fireMetrics.returnMarginOfSafety >= 0 ? '+' : ''}${fireMetrics.returnMarginOfSafety}% buffer`)
                                            : '—'}
                                    </div>
                                </div>

                                <div className={`${subCardCls} rounded-lg p-2`}>
                                    <div className={`text-[10px] ${textMuted}`}>
                                        {isHe ? `רצפת קצבאות (${officialAge})` : `Pension Floor (${officialAge})`}
                                    </div>
                                    <div className={`text-lg font-extrabold tabular-nums mt-0.5 ${textPrimary}`}>
                                        <span dir="ltr" className="inline-block">
                                            {fireMetrics.pensionCoversFixedPct != null
                                                ? `${fireMetrics.pensionCoversFixedPct}%`
                                                : fireMetrics.pensionCoversTargetPct != null
                                                    ? `${fireMetrics.pensionCoversTargetPct}%`
                                                    : '—'}
                                        </span>
                                    </div>
                                    <div className={`text-[10px] ${textMuted} mt-0.5 truncate`}>
                                        {fireMetrics.pensionCoversFixedPct != null
                                            ? (isHe ? `מהוצאות קבועות (${fireMetrics.pensionCoversTargetPct}% מהיעד)` : `of fixed (${fireMetrics.pensionCoversTargetPct}% target)`)
                                            : (isHe ? 'מהיעד החודשי (מובטח)' : 'of monthly target')}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className={`mt-auto flex flex-wrap items-center justify-between gap-1 text-[11px] pt-1 border-t ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'}`}>
                            {fireMetrics.maxSustainableMonthly != null ? (
                                <>
                                    <span title={isHe
                                        ? 'יעד ההוצאה החודשי שמודל יעד אפס מאפשר, במימון החיסכון וההכנסות הנוספות שבתוכנית'
                                        : 'Monthly spending target under the zero-balance plan, funded by savings and other modeled income'}>
                                        {isHe ? `תקרת הוצאה מקס׳ עד ${retEndAge}: ` : `Max monthly to ${retEndAge}: `}
                                        <strong className={textPrimary}>{fmt(fireMetrics.maxSustainableMonthly)}</strong>
                                    </span>
                                    {fireMetrics.spendingHeadroom != null && (
                                        <span className={`font-semibold tabular-nums ${
                                            fireMetrics.spendingHeadroom >= 0
                                                ? (isLight ? 'text-emerald-600' : 'text-emerald-400')
                                                : (isLight ? 'text-rose-600' : 'text-rose-400')
                                        }`}>
                                            ({fmtSignedShort(fireMetrics.spendingHeadroom)} {isHe ? 'מהיעד' : 'vs target'})
                                        </span>
                                    )}
                                </>
                            ) : (
                                <span className={textMuted}>
                                    {isHe
                                        ? `תשואת איזון: ${fireMetrics.breakEvenReturn?.toFixed(1) ?? '—'}% לשנה`
                                        : `Break-even: ${fireMetrics.breakEvenReturn?.toFixed(1) ?? '—'}%/yr`}
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Row 2: 3-Column Visual Insights Row (Capital Trajectory | Budget vs Target Bars | One More Year Syndrome) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                {/* Visual 1: Capital Trajectory, Withdrawals, Rates & Buckets */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <TrendingUp size={16} className={`shrink-0 ${isLight ? 'text-blue-600' : 'text-blue-400'}`} />
                            <h3 className={`text-[15px] font-bold truncate ${textPrimary}`}>
                                {isHe ? 'מסלול ההון' : 'Capital Path'}
                            </h3>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 print:hidden">
                            {onOpenTotalBalances && (
                                <button
                                    type="button"
                                    onClick={onOpenTotalBalances}
                                    className={shortcutBtnCls}
                                    title={isHe ? 'יתרות כוללות: חיסכון + פנסיה (היום, בפרישה ובסיום)' : 'Total balances: savings + pension (today, retirement, end)'}
                                >
                                    <Layers size={12} />
                                    <span>{isHe ? 'יתרות' : 'Balances'}</span>
                                </button>
                            )}
                            <button type="button" onClick={onOpenAgeHorizon} className={shortcutBtnCls}>
                                <span>{isHe ? 'עד גיל 100' : 'To 100'}</span>
                                <ArrowIcon size={12} />
                            </button>
                        </div>
                    </div>
                    <CapitalTrajectoryChart
                        history={results?.history}
                        retStartAge={retStartAge}
                        isLight={isLight}
                        isHe={isHe}
                        fmt={fmt}
                        fmtShort={fmtShort}
                    />
                    <div className="grid grid-cols-2 gap-1.5 text-[11px] pt-1 border-t border-white/10">
                        <div className={`${subCardCls} rounded-lg px-2 py-1.5`}>
                            <div className={`text-[10px] ${textMuted}`}>{isHe ? 'נדרש למימון הגישור' : 'Required for Bridge'}</div>
                            <div className={`font-bold tabular-nums ${textPrimary}`}>{fmtShort(bridgeStats.requiredCapital)}</div>
                            <div className={`text-[10px] truncate ${bridgeStats.fundingGap >= 0 ? (isLight ? 'text-emerald-600' : 'text-emerald-400') : (isLight ? 'text-rose-600' : 'text-rose-400')}`}>
                                {bridgeStats.fundingGap >= 0
                                    ? (isHe ? `עודף ${fmtSignedShort(bridgeStats.fundingGap)}` : `Surplus ${fmtSignedShort(bridgeStats.fundingGap)}`)
                                    : (isHe ? `חוסר ${fmtShort(Math.abs(bridgeStats.fundingGap))}` : `Short ${fmtShort(Math.abs(bridgeStats.fundingGap))}`)}
                            </div>
                        </div>
                        <div className={`${subCardCls} rounded-lg px-2 py-1.5`}>
                            <div className={`text-[10px] ${textMuted}`}>{isHe ? 'סך משיכות בגישור' : 'Total Bridge Withdrawals'}</div>
                            <div className={`font-bold tabular-nums ${textPrimary}`}>{fmtShort(bridgeStats.totalNet)}</div>
                            <div className={`text-[10px] ${textMuted} truncate`}>
                                {isHe
                                    ? `מס ${fmtShort(bridgeStats.totalTax)} (${effTaxPct.toFixed(1)}%)`
                                    : `Tax ${fmtShort(bridgeStats.totalTax)} (${effTaxPct.toFixed(1)}%)`}
                            </div>
                        </div>
                    </div>
                    <div className={`flex flex-wrap items-center justify-between gap-1 text-[10px] ${textMuted}`}>
                        <span>
                            {inputs?.enableBuckets
                                ? (isHe
                                    ? `ריביות: צבירה ${inputs.annualReturnRate ?? 0}% · בטוח ${inputs.bucketSafeRate ?? 0}% · עודף ${inputs.bucketSurplusRate ?? 0}%${inputs?.variableRatesEnabled ? ' (משתנה)' : ''}`
                                    : `Rates: Accum ${inputs.annualReturnRate ?? 0}% · Safe ${inputs.bucketSafeRate ?? 0}% · Surplus ${inputs.bucketSurplusRate ?? 0}%${inputs?.variableRatesEnabled ? ' (var)' : ''}`)
                                : (isHe
                                    ? `ריבית שנתית: ${inputs?.annualReturnRate ?? 0}%${inputs?.variableRatesEnabled ? ' (משתנה)' : ''}`
                                    : `Return: ${inputs?.annualReturnRate ?? 0}%${inputs?.variableRatesEnabled ? ' (var)' : ''}`)}
                        </span>
                        {inputs?.enableBuckets && (
                            <span className={textSecondary}>
                                {isHe
                                    ? `דליים: בטוח ${fmtShort(bridgeStats.safeAmount)} · עודף ${fmtShort(bridgeStats.surplusAmount)}`
                                    : `Buckets: Safe ${fmtShort(bridgeStats.safeAmount)} · Surplus ${fmtShort(bridgeStats.surplusAmount)}`}
                            </span>
                        )}
                    </div>
                </div>

                {/* Visual 2: Budget vs Variable Target across years */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Wallet size={16} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'תקציב מול יעד לפי שנים' : 'Budget vs Target by Year'}
                            </h3>
                        </div>
                        <button type="button" onClick={onOpenBudget} className={`${shortcutBtnCls} print:hidden`}>
                            <span>{isHe ? 'תקציב' : 'Budget'}</span>
                            <ArrowIcon size={12} />
                        </button>
                    </div>

                    <div className="flex-1 flex flex-col justify-center">
                        {loadingExternal ? (
                            <div className={`text-xs ${textMuted} ${breakEvenBudgetLabel ? 'py-4' : 'py-6'} text-center`}>{isHe ? 'טוען נתוני תקציב...' : 'Loading budget...'}</div>
                        ) : budgetSummary.hasData ? (
                            <BudgetVsTargetBars
                                yearlyComparison={budgetSummary.yearlyComparison}
                                todayByYear={budgetTodayByYear}
                                targetRatio={budgetTargetRatio}
                                isLight={isLight}
                                isHe={isHe}
                                fmt={fmt}
                                height={62}
                            />
                        ) : (
                            <div className={`text-xs ${textMuted} ${breakEvenBudgetLabel ? 'py-4' : 'py-6'} text-center`}>
                                {isHe ? 'לא הוזנו סעיפי תקציב — לחץ "תקציב" להוספה' : 'No budget items yet'}
                            </div>
                        )}
                    </div>

                    <div className={`mt-auto text-[11px] pt-1.5 border-t ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'}`}>
                        {/* Compact 2-row inline footer so multiple facts share a line and save vertical space */}
                        <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-4">
                                <span>
                                    {budgetSummary.hasVariableIncome
                                        ? (isHe ? `יעד משתנה: ${fmtShort(budgetSummary.targetMin)}–${fmtShort(budgetSummary.targetMax)}` : `Target: ${fmtShort(budgetSummary.targetMin)}–${fmtShort(budgetSummary.targetMax)}`)
                                        : (isHe ? `יעד קבוע: ${fmt(desiredMonthly)}` : `Target: ${fmt(desiredMonthly)}`)}
                                    {desiredMonthly > 0 && !budgetSummary.hasVariableIncome && (
                                        <span className="opacity-75">{` · ${ratioPct}%: ${fmt(Math.round(desiredMonthly * budgetTargetRatio))}`}</span>
                                    )}
                                </span>
                                {budgetSummary.hasData && (
                                    <>
                                        <span className="opacity-40" aria-hidden="true">·</span>
                                        <span title={budgetSavingsTooltip || undefined} className={budgetSummary.deficitYearsCount > 0 ? (isLight ? 'text-rose-600 font-semibold' : 'text-rose-400 font-semibold') : (isLight ? 'text-emerald-600 font-semibold' : 'text-emerald-400 font-semibold')}>
                                            {budgetSummary.deficitYearsCount > 0
                                                ? (isHe ? `חריגה ב-${budgetSummary.deficitYearsCount} ש׳ · סה״כ ${fmtSignedShort(budgetSummary.totalDiff)}` : `${budgetSummary.deficitYearsCount}y deficit · total ${fmtSignedShort(budgetSummary.totalDiff)}`)
                                                : (isHe ? `חיסכון כולל ${fmtSignedShort(budgetSummary.totalDiff)}` : `Total savings ${fmtSignedShort(budgetSummary.totalDiff)}`)}
                                            {budgetToday && (
                                                <span className="font-normal opacity-75">
                                                    {isHe ? ` (היום ${fmtSignedShort(budgetToday.totalDiff)})` : ` (today ${fmtSignedShort(budgetToday.totalDiff)})`}
                                                </span>
                                            )}
                                        </span>
                                    </>
                                )}
                                {breakEvenBudgetLabel && (
                                    <>
                                        <span className="opacity-40" aria-hidden="true">·</span>
                                        {breakEvenBudgetLabel}
                                    </>
                                )}
                            </div>
                            {((budgetSummary.hasData && budgetBreakEvenLine) || budgetRatioLine || (budgetSummary.hasData && (budgetSummary.minFixedWithdrawalForRatio != null || budgetSummary.minAvgWithdrawalForRatio != null))) && (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-4">
                                    {budgetSummary.hasData && budgetBreakEvenLine}
                                    {budgetSummary.hasData && budgetBreakEvenLine && budgetRatioLine && (
                                        <span className="opacity-40" aria-hidden="true">·</span>
                                    )}
                                    {budgetRatioLine}
                                    {budgetSummary.hasData && (() => {
                                        const isVar = budgetSummary.hasVariableIncome;
                                        const primaryVal = isVar
                                            ? budgetSummary.minAvgWithdrawalForRatio
                                            : (budgetSummary.minFixedWithdrawalForRatio ?? budgetSummary.minAvgWithdrawalForRatio);
                                        if (primaryVal == null) return null;
                                        const label = isVar
                                            ? (isHe ? `ממוצע מינ׳ ל-${ratioPct}%:` : `Min avg for ${ratioPct}%:`)
                                            : (isHe ? `מינ׳ ל-${ratioPct}%:` : `Min for ${ratioPct}%:`);
                                        const tipLines = isVar
                                            ? [
                                                isHe
                                                    ? `משיכה חודשית ממוצעת מינימלית (משיכה משתנה לפי תקציב) כדי שהתקציב לא יחרוג מ-${ratioPct}%: ${fmt(budgetSummary.minAvgWithdrawalForRatio)}`
                                                    : `Min. average monthly withdrawal (variable by budget) to stay within ${ratioPct}%: ${fmt(budgetSummary.minAvgWithdrawalForRatio)}`,
                                                budgetSummary.minFixedWithdrawalForRatio != null
                                                    ? (isHe
                                                        ? `למשיכה קבועה אחידה ללא חריגה באף שנה: ${fmt(budgetSummary.minFixedWithdrawalForRatio)}${budgetSummary.peakBudgetYear ? ` (שיא ב-${budgetSummary.peakBudgetYear})` : ''}`
                                                        : `For a flat fixed withdrawal with zero years over ${ratioPct}%: ${fmt(budgetSummary.minFixedWithdrawalForRatio)}${budgetSummary.peakBudgetYear ? ` (peak in ${budgetSummary.peakBudgetYear})` : ''}`)
                                                    : null,
                                            ]
                                            : [
                                                isHe
                                                    ? `משיכה קבועה מינימלית ללא חריגה מ-${ratioPct}% באף שנה: ${fmt(budgetSummary.minFixedWithdrawalForRatio)}${budgetSummary.peakBudgetYear ? ` (שיא ב-${budgetSummary.peakBudgetYear})` : ''}`
                                                    : `Min. flat fixed withdrawal with zero years over ${ratioPct}%: ${fmt(budgetSummary.minFixedWithdrawalForRatio)}${budgetSummary.peakBudgetYear ? ` (peak in ${budgetSummary.peakBudgetYear})` : ''}`,
                                                budgetSummary.minAvgWithdrawalForRatio != null
                                                    ? (isHe
                                                        ? `במשיכה משתנה המותאמת לתקציב כל שנה (ממוצע): ${fmt(budgetSummary.minAvgWithdrawalForRatio)}`
                                                        : `With variable withdrawals tailored to each year’s budget (avg): ${fmt(budgetSummary.minAvgWithdrawalForRatio)}`)
                                                    : null,
                                            ];
                                        return (
                                            <>
                                                {(budgetBreakEvenLine || budgetRatioLine) && (
                                                    <span className="opacity-40" aria-hidden="true">·</span>
                                                )}
                                                <span
                                                    data-testid="budget-min-withdrawal-for-ratio"
                                                    className={`shrink-0 whitespace-nowrap font-semibold ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}
                                                    title={tipLines.filter(Boolean).join('\n')}
                                                >
                                                    {label}{' '}
                                                    <bdi dir="ltr" className="tabular-nums">{fmt(primaryVal)}</bdi>
                                                </span>
                                            </>
                                        );
                                    })()}
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Visual 3: One More Year Syndrome */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Clock size={16} className={isLight ? 'text-amber-600' : 'text-amber-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'סינדרום "עוד שנה אחת"' : '"One More Year" Test'}
                            </h3>
                        </div>
                        {oneMoreYear && (
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                isLight ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-amber-500/15 text-amber-300 border border-amber-400/30'
                            }`}>
                                {isHe ? `${oneMoreYear.currentRetAge} ← ${oneMoreYear.delayedRetAge}` : `${oneMoreYear.currentRetAge} → ${oneMoreYear.delayedRetAge}`}
                            </span>
                        )}
                    </div>

                    {analyticsPending ? (
                        <div className={`flex-1 flex items-center gap-2 text-xs ${textMuted}`}>
                            <Loader2 size={14} className="animate-spin" />
                            {isHe ? 'מחשב…' : 'Calculating…'}
                        </div>
                    ) : oneMoreYear ? (
                        <div className="flex-1 flex flex-col justify-center gap-2">
                            <div className="grid grid-cols-2 gap-2">
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'תוספת להון הסופי' : 'End balance gain'}</div>
                                    <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
                                        <span className={`text-sm font-extrabold tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                            {fmtSignedShort(oneMoreYear.endBalanceGain)}
                                        </span>
                                        {oneMoreYear.endBalanceGainPct != null && (
                                            <span className={`text-[10px] ${textMuted}`} dir="ltr">
                                                (+{oneMoreYear.endBalanceGainPct.toFixed(1)}%)
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? `תוספת חודשית ריאלית (${oneMoreYear.interestRate}%)` : `Real monthly boost (${oneMoreYear.interestRate}%)`}</div>
                                    <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
                                        <span className={`text-sm font-extrabold tabular-nums ${textPrimary}`}>
                                            {fmtSigned(oneMoreYear.monthlyPerpetualGain)}
                                        </span>
                                        {oneMoreYear.worstCrashGain > 0 && (
                                            <span className={`text-[10px] ${textMuted} truncate`}>
                                                ({isHe ? `משבר ${fmtSignedShort(oneMoreYear.worstCrashGain)}` : `crash ${fmtSignedShort(oneMoreYear.worstCrashGain)}`})
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className={`text-[11px] px-2.5 py-1.5 rounded-lg border leading-snug ${
                                oneMoreYear.verdict === 'optional'
                                    ? (isLight ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800' : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200')
                                    : (isLight ? 'bg-amber-50/70 border-amber-200 text-amber-900' : 'bg-amber-500/10 border-amber-500/25 text-amber-200')
                            }`}>
                                {oneMoreYear.verdict === 'optional'
                                    ? (isHe
                                        ? 'התוכנית כבר יציבה ושורדת את כל המשברים — עוד שנת עבודה מוסיפה הון, אבל הזמן שלך אולי שווה יותר.'
                                        : 'Plan already survives all crashes — working +1yr adds capital, but your time may be worth more.')
                                    : (isHe
                                        ? `עוד שנה מחזקת משמעותית את הביטחון (${oneMoreYear.survivedBefore}/${oneMoreYear.totalCrashes} ← ${oneMoreYear.survivedAfter}/${oneMoreYear.totalCrashes} משברים).`
                                        : `Working +1yr materially strengthens resilience (${oneMoreYear.survivedBefore} → ${oneMoreYear.survivedAfter}/${oneMoreYear.totalCrashes} crashes).`)}
                            </div>
                        </div>
                    ) : (
                        <div className={`text-xs ${textMuted}`}>
                            {isHe ? 'גיל הפרישה קרוב מדי לסיום הגישור לבדיקת +1 שנה.' : 'Retirement age is too close to bridge end for +1yr test.'}
                        </div>
                    )}
                </div>
            </div>

            {/* Row 3: 3-Column Core Modules Grid (Pension 65/67 | Crash Resilience | Top Sensitivity Drivers) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                {/* Module 1: Pension + 4% at 65 vs 67 */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2.5`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <Landmark size={16} className={`shrink-0 ${isLight ? 'text-indigo-600' : 'text-indigo-400'}`} />
                            <h3 className={`text-[15px] font-bold whitespace-nowrap truncate ${textPrimary}`}>
                                {isHe ? `פנסיה + ${stageRates}% (${retEndAge} מול ${officialAge})` : `Pension + ${stageRates}% (${retEndAge} vs ${officialAge})`}
                            </h3>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 print:hidden">
                            <button type="button" onClick={onOpenPension} className={shortcutBtnCls}>
                                <span>{isHe ? 'פנסיה' : 'Pension'}</span>
                                <ArrowIcon size={12} />
                            </button>
                            <button type="button" onClick={onOpenTaxEfficiency} className={shortcutBtnCls}>
                                <ReceiptText size={12} />
                                <span>{isHe ? 'מס' : 'Tax'}</span>
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 flex flex-col justify-center space-y-3">
                        {[
                            { label: isHe ? `גיל ${retEndAge} — סיום גישור` : `Age ${retEndAge} — Bridge end`, stage: pensionSummary.atRetEnd },
                            { label: isHe ? `גיל ${officialAge} — פרישה רשמית` : `Age ${officialAge} — Official`, stage: pensionSummary.atOfficial },
                        ].map(({ label, stage }) => {
                            const penPct = Math.round(((stage?.netMonthly || 0) / pensionBarMax) * 100);
                            const intPct = Math.round(((stage?.interestMonthly || 0) / pensionBarMax) * 100);
                            return (
                                <div key={label} className="space-y-1">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className={`font-semibold ${textSecondary}`}>{label}</span>
                                        <span className={`font-extrabold tabular-nums ${textPrimary}`}>
                                            <span>{fmt(stage?.netMonthly || 0)}</span>
                                            <span className={`text-[10px] font-normal ${textMuted} ms-1`}>{isHe ? '/ח׳ קצבה' : '/mo pension'}</span>
                                        </span>
                                    </div>
                                    <div className={`w-full h-2.5 rounded-full overflow-hidden flex ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                        <div className="h-full bg-indigo-500" style={{ width: `${penPct}%` }} title={isHe ? `קצבאות נטו: ${fmt(stage?.netMonthly)}` : `Net pension: ${fmt(stage?.netMonthly)}`} />
                                        <div className="h-full bg-amber-400" style={{ width: `${intPct}%` }} title={isHe ? `${stage?.ratePct}% מהצבירה: ${fmt(stage?.interestMonthly)}` : `${stage?.ratePct}% capital: ${fmt(stage?.interestMonthly)}`} />
                                    </div>
                                    <div className="flex items-center justify-between text-[10px]">
                                        <span className={isLight ? 'text-amber-700' : 'text-amber-300/90'}>
                                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 me-1" />
                                            {isHe ? `+ ${stage?.ratePct}% מהון: ` : `+ ${stage?.ratePct}% cap: `}
                                            <strong>{fmt(stage?.interestMonthly || 0)}</strong>
                                        </span>
                                        <span className={textMuted}>
                                            {isHe ? 'סה״כ: ' : 'Total: '}
                                            <strong className={textSecondary}>{fmt(stage?.totalWithInterest || 0)}</strong>
                                        </span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    <div className={`mt-auto flex flex-wrap items-center justify-between gap-1 text-[11px] pt-1.5 border-t ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'}`}>
                        <span>
                            {pensionSummary.form161dEnabled
                                ? (pensionSummary.commutationAmount > 0
                                    ? (isHe ? `161ד פעיל (היוון ${fmtShort(pensionSummary.commutationAmount)})` : `161d active (${fmtShort(pensionSummary.commutationAmount)})`)
                                    : (isHe ? '161ד פעיל (פטור מלא לקצבה)' : '161d active (full annuity exempt)'))
                                : (isHe ? '161ד: טרם הוגדר היוון' : '161d: default')}
                        </span>
                        <span>{isHe ? `מס רווחי הון: ${inputs?.taxRate ?? 25}%` : `Cap gains: ${inputs?.taxRate ?? 25}%`}</span>
                    </div>
                </div>

                {/* Module 2: Historical Crash Resilience */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2.5`}>
                    <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                            {analyticsPending ? (
                                <Loader2 size={15} className={`shrink-0 animate-spin ${textMuted}`} />
                            ) : crashSummary.survivedCount === crashSummary.totalCount ? (
                                <ShieldCheck size={15} className={`shrink-0 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />
                            ) : (
                                <ShieldAlert size={15} className={`shrink-0 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                            )}
                            <h3
                                className={`text-[15px] font-bold whitespace-nowrap ${textPrimary}`}
                                title={isHe ? 'נבדק לפי שנת ההתחלה הגרועה ביותר לכל משבר' : 'Tested at the worst start year for each crash'}
                            >
                                {isHe ? 'עמידות במשברים' : 'Crash Resilience'}
                            </h3>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                                crashSummary.survivedCount === crashSummary.totalCount
                                    ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                    : (isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300')
                            }`}>
                                {analyticsPending ? '…' : `${crashSummary.survivedCount}/${crashSummary.totalCount}`}
                            </span>
                        </div>
                        <div className="print:hidden">
                            {inputs?.enableBuckets ? (
                                <button type="button" onClick={onOpenSafeBucket} className={shortcutBtnCls}>
                                    <span>{isHe ? 'דלי בטוח' : 'Safe Bucket'}</span>
                                    <ArrowIcon size={12} />
                                </button>
                            ) : (
                                <button type="button" onClick={onOpenScenario} className={shortcutBtnCls}>
                                    <span>{isHe ? 'משברים' : 'Scenarios'}</span>
                                    <ArrowIcon size={12} />
                                </button>
                            )}
                        </div>
                    </div>

                    {monteCarlo && (
                        <div className={`text-xs ${textSecondary}`}
                            title={isHe
                                ? `מונטה קרלו (${monteCarlo.iterations} סימולציות) · חציון: ${fmtShort(monteCarlo.medianBalance)} · אחוזון 10: ${fmtShort(monteCarlo.p10Balance)}`
                                : `Monte Carlo (${monteCarlo.iterations} runs) · Median: ${fmtShort(monteCarlo.medianBalance)} · P10: ${fmtShort(monteCarlo.p10Balance)}`}>
                            {isHe ? 'מונטה קרלו · מימון משיכות' : 'Monte Carlo · Withdrawals funded'} <bdi>{monteCarlo.successRatePct}%</bdi>
                            {monteCarlo.incomeTargetCoverageRatePct != null && (
                                <> · {isHe ? 'כיסוי יעד הכנסה' : 'Income target covered'} <bdi>{monteCarlo.incomeTargetCoverageRatePct}%</bdi></>
                            )}
                        </div>
                    )}
                    {historicalBacktest && (
                        <div
                            className={`rounded-lg px-2.5 py-1.5 text-xs border space-y-1 ${
                                isLight
                                    ? 'bg-amber-50/70 border-amber-200/80 text-slate-700'
                                    : 'bg-amber-500/10 border-amber-400/20 text-slate-200'
                            }`}
                            title={isHe
                                ? `בדיקת עבר היסטורית 80/20 (${historicalBacktest.firstStartYear}–${historicalBacktest.lastStartYear}) · הצלחה: ${historicalBacktest.successRate}% · חציון: ${fmtShort(historicalBacktest.medianEndBalance)} · אחוזון 10: ${fmtShort(historicalBacktest.p10EndBalance)}`
                                : `Historical 80/20 backtest (${historicalBacktest.firstStartYear}–${historicalBacktest.lastStartYear}) · Success: ${historicalBacktest.successRate}% · Median: ${fmtShort(historicalBacktest.medianEndBalance)} · P10: ${fmtShort(historicalBacktest.p10EndBalance)}`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="font-semibold">
                                        {isHe ? 'בדיקת עבר (הצלחה):' : 'Historical (success):'}
                                    </span>
                                    <strong className={`tabular-nums ${historicalBacktest.successRate >= 90
                                        ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                        : historicalBacktest.successRate >= 75
                                            ? (isLight ? 'text-amber-700' : 'text-amber-300')
                                            : (isLight ? 'text-rose-600' : 'text-rose-400')}`}
                                    >
                                        <bdi dir="ltr">{historicalBacktest.successRate}%</bdi>
                                    </strong>
                                    <span className={`${textMuted} text-[10.5px] tabular-nums`}>
                                        ({historicalBacktest.survivedCount}/{historicalBacktest.totalCohorts}
                                        {historicalBacktest.worstYear != null && (
                                            <> · {isHe ? 'גרועה' : 'worst'} {historicalBacktest.worstYear}</>
                                        )})
                                    </span>
                                </div>
                                {onOpenHistoricalBacktest && (
                                    <button
                                        type="button"
                                        onClick={onOpenHistoricalBacktest}
                                        className={`${shortcutBtnCls} shrink-0 print:hidden`}
                                    >
                                        <span>{isHe ? 'פירוט' : 'Details'}</span>
                                        <ArrowIcon size={11} />
                                    </button>
                                )}
                            </div>
                            {historicalBacktest.abovePlanCount != null && historicalBacktest.totalCohorts > 0 && (
                                <div className="flex items-center gap-2 text-[10px] tabular-nums">
                                    <span className="flex items-center gap-2 shrink-0">
                                        <span className={isLight ? 'text-emerald-700 font-semibold' : 'text-emerald-400 font-semibold'}>
                                            {isHe ? `מעל ${historicalBacktest.abovePlanCount}` : `Above ${historicalBacktest.abovePlanCount}`}
                                        </span>
                                        <span className={isLight ? 'text-sky-700 font-semibold' : 'text-sky-400 font-semibold'}>
                                            {isHe ? `באזור ${historicalBacktest.nearPlanCount}` : `Near ${historicalBacktest.nearPlanCount}`}
                                        </span>
                                        <span className={isLight ? 'text-amber-700 font-semibold' : 'text-amber-300 font-semibold'}>
                                            {isHe ? `מתחת ${historicalBacktest.belowPlanSurvivedCount}` : `Below ${historicalBacktest.belowPlanSurvivedCount}`}
                                        </span>
                                        {historicalBacktest.failedCount > 0 && (
                                            <span className={isLight ? 'text-rose-600 font-semibold' : 'text-rose-400 font-semibold'}>
                                                {isHe ? `אזל ${historicalBacktest.failedCount}` : `Out ${historicalBacktest.failedCount}`}
                                            </span>
                                        )}
                                    </span>
                                    <div className={`flex-1 flex h-1 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`} dir="ltr">
                                        {historicalBacktest.abovePlanCount > 0 && (
                                            <div className="bg-emerald-500" style={{ width: `${(historicalBacktest.abovePlanCount / historicalBacktest.totalCohorts) * 100}%` }} />
                                        )}
                                        {historicalBacktest.nearPlanCount > 0 && (
                                            <div className="bg-sky-500" style={{ width: `${(historicalBacktest.nearPlanCount / historicalBacktest.totalCohorts) * 100}%` }} />
                                        )}
                                        {historicalBacktest.belowPlanSurvivedCount > 0 && (
                                            <div className="bg-amber-500" style={{ width: `${(historicalBacktest.belowPlanSurvivedCount / historicalBacktest.totalCohorts) * 100}%` }} />
                                        )}
                                        {historicalBacktest.failedCount > 0 && (
                                            <div className="bg-rose-500" style={{ width: `${(historicalBacktest.failedCount / historicalBacktest.totalCohorts) * 100}%` }} />
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                    <div className="space-y-2">
                        {crashSummary.crashes.map((c) => {
                            const barPct = c.survived ? Math.max(6, Math.round((Math.max(0, c.endBalance) / maxCrashEnd) * 100)) : 0;
                            return (
                                <div key={c.id} className="space-y-0.5">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className={`flex items-center gap-1.5 font-medium ${textSecondary}`}>
                                            {c.survived
                                                ? <CheckCircle2 size={13} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                                                : <XCircle size={13} className={isLight ? 'text-rose-600' : 'text-rose-400'} />}
                                            <span>{isHe ? c.he : c.en}</span>
                                            {c.worstStartYear && (
                                                <span className={`text-[10px] tabular-nums ${textMuted}`}>
                                                    ({c.worstStartYear})
                                                </span>
                                            )}
                                        </span>
                                        <span className={`font-bold tabular-nums ${c.survived ? textPrimary : (isLight ? 'text-rose-600' : 'text-rose-400')}`}>
                                            {c.survived ? (
                                                <>
                                                    <span>{fmtShort(c.endBalance)}</span>
                                                    {endBalance > 0 && (
                                                        <span className={`text-[10px] font-medium ${textMuted} ms-1.5`} dir="ltr">
                                                            ({Math.round((c.endBalance / endBalance) * 100)}%)
                                                        </span>
                                                    )}
                                                </>
                                            ) : (isHe ? `נגמר בגיל ${c.ranOutAtAge != null ? Number(c.ranOutAtAge).toFixed(2) : '—'}` : `Out @ ${c.ranOutAtAge != null ? Number(c.ranOutAtAge).toFixed(2) : '—'}`)}
                                        </span>
                                    </div>
                                    <div className={`w-full h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                        <div
                                            className={`h-full rounded-full ${c.survived ? 'bg-emerald-500/80' : 'bg-rose-500/80'}`}
                                            style={{ width: `${c.survived ? barPct : 100}%` }}
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Bucket Allocation & Health Verdict */}
                    {bucketHealth && (
                        <div className={`pt-2 border-t space-y-1.5 ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className={`font-semibold ${textSecondary}`}>
                                    {bucketHealth.enabled
                                        ? (isHe ? 'חלוקת דליים בפרישה' : 'Bucket Split at Retire')
                                        : (isHe ? 'ללא דליים (100% תיק מאוחד)' : 'No Buckets (100% Unified)')}
                                </span>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                                    bucketHealth.status === 'good' || bucketHealth.status === 'good_without' || bucketHealth.status === 'balanced'
                                        ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                        : bucketHealth.status === 'overallocated'
                                            ? (isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300')
                                            : (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                                }`}>
                                    {bucketHealth.status === 'good'
                                        ? (isHe ? 'מצב דליים טוב ✓' : 'Buckets Protect ✓')
                                        : bucketHealth.status === 'balanced'
                                            ? (isHe ? 'מאוזן ✓' : 'Balanced ✓')
                                            : bucketHealth.status === 'good_without'
                                                ? (isHe ? 'יציב גם ללא דליים ✓' : 'Solid Without Buckets ✓')
                                                : bucketHealth.status === 'overallocated'
                                                    ? (isHe ? 'דלי בטוח לא משתלם' : 'Safe Bucket Over-sized')
                                                    : bucketHealth.status === 'consider_buckets'
                                                        ? (isHe ? 'שווה לבדוק דלי בטוח' : 'Consider Safe Bucket')
                                                        : (isHe ? 'מומלץ לחזק הגנה' : 'Strengthen Protection')}
                                </span>
                            </div>

                            {bucketHealth.enabled ? (
                                <>
                                    <div className={`w-full h-2 rounded-full overflow-hidden flex ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                        <div
                                            className="h-full bg-teal-400"
                                            style={{ width: `${Math.max(bucketHealth.safeAmount > 0 ? 4 : 0, bucketHealth.safePct)}%` }}
                                        />
                                        <div
                                            className="h-full bg-indigo-500/80"
                                            style={{ width: `${bucketHealth.surplusPct}%` }}
                                        />
                                    </div>
                                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                                        <div className={`${subCardCls} rounded-lg px-2 py-1`}>
                                            <div className={`text-[10px] font-medium flex items-center gap-1 ${isLight ? 'text-teal-700' : 'text-teal-300'}`}>
                                                <span className="inline-block w-1.5 h-1.5 rounded-full bg-teal-400 shrink-0" />
                                                <span>{isHe ? `דלי בטוח (${bucketHealth.safePct}%)` : `Safe (${bucketHealth.safePct}%)`}</span>
                                            </div>
                                            <div className="flex items-baseline justify-between gap-1 mt-0.5 tabular-nums">
                                                <span className={`font-bold ${textPrimary}`}>{fmtShort(bucketHealth.safeAmount)}</span>
                                                <span className={`text-[10px] font-semibold ${isLight ? 'text-teal-700' : 'text-teal-300/90'}`}>
                                                    {isHe ? `~${bucketHealth.safeYearsCoverage} ש׳` : `~${bucketHealth.safeYearsCoverage}y`}
                                                </span>
                                            </div>
                                        </div>
                                        <div className={`${subCardCls} rounded-lg px-2 py-1`}>
                                            <div className={`text-[10px] font-medium flex items-center gap-1 ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                                <span className="inline-block w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                                                <span>{isHe ? `דלי עודף (${bucketHealth.surplusPct}%)` : `Surplus (${bucketHealth.surplusPct}%)`}</span>
                                            </div>
                                            <div className="flex items-baseline justify-between gap-1 mt-0.5 tabular-nums">
                                                <span className={`font-bold ${textPrimary}`}>{fmtShort(bucketHealth.surplusAmount)}</span>
                                                <span className={`text-[10px] font-semibold ${textSecondary}`}>
                                                    {isHe ? `~${bucketHealth.surplusYearsCoverage} ש׳` : `~${bucketHealth.surplusYearsCoverage}y`}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                    {(Math.abs(bucketHealth.worstCrashDeltaVsNoBuckets) > 10_000) && (
                                        <div className={`text-[10px] ${textMuted}`}>
                                            {bucketHealth.worstCrashDeltaVsNoBuckets > 0
                                                ? (isHe
                                                    ? `מול ללא דלי: מגן ${fmtSignedShort(bucketHealth.worstCrashDeltaVsNoBuckets)} במשבר הקשה`
                                                    : `vs no bucket: ${fmtSignedShort(bucketHealth.worstCrashDeltaVsNoBuckets)} in worst crash`)
                                                : (isHe
                                                    ? `מול ללא דלי: ${fmtSignedShort(bucketHealth.worstCrashDeltaVsNoBuckets)} במשבר הקשה`
                                                    : `vs no bucket: ${fmtSignedShort(bucketHealth.worstCrashDeltaVsNoBuckets)} in worst crash`)}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className={`text-[10px] ${textMuted}`}>
                                    {bucketHealth.status === 'good_without'
                                        ? (isHe
                                            ? 'התיק שורד את כל 4 המשברים ההיסטוריים גם ללא הפרדה לדלי בטוח.'
                                            : 'Portfolio survives all 4 crashes even without a separate Safe Bucket.')
                                        : (isHe
                                            ? 'חלק מהמשברים נכשלים — מומלץ לבדוק הוספת דלי בטוח להגנה.'
                                            : 'Some crashes fail — consider enabling a Safe Bucket for protection.')}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Module 3: Top Sensitivity Drivers (Tornado — includes One More Year) */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2.5`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Sliders size={16} className={isLight ? 'text-blue-600' : 'text-blue-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'מה הכי משפיע?' : 'Top Impact Drivers'}
                            </h3>
                        </div>
                        <div className="flex items-center gap-1.5 print:hidden">
                            <button type="button" onClick={onOpenSensitivity} className={shortcutBtnCls}>
                                <TrendingUp size={12} />
                                <span>{isHe ? 'רגישות' : 'Sensitivity'}</span>
                            </button>
                            <button type="button" onClick={onOpenHeatmap} className={shortcutBtnCls}>
                                <Activity size={12} />
                                <span>{isHe ? 'מפת חום' : 'Heatmap'}</span>
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 flex flex-col justify-center space-y-2.5">
                        {topDrivers.slice(0, 5).map((d) => {
                            const upPct = Math.min(100, Math.round((Math.abs(d.upside) / maxDriverAbs) * 100));
                            const downPct = Math.min(100, Math.round((Math.abs(d.downside) / maxDriverAbs) * 100));
                            return (
                                <div key={d.id} className="space-y-0.5">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className={`font-medium ${textSecondary}`}>{isHe ? d.he : d.en}</span>
                                        <span className="flex items-center gap-1.5 tabular-nums text-[11px]">
                                            {Math.abs(d.downside) > 50 && (
                                                <>
                                                    <span className={isLight ? 'text-rose-600' : 'text-rose-400'}>
                                                        {fmtSignedShort(d.downside)}
                                                    </span>
                                                    <span className={textMuted}>|</span>
                                                </>
                                            )}
                                            {Math.abs(d.upside) > 50 && (
                                                <span className={isLight ? 'text-emerald-600 font-semibold' : 'text-emerald-400 font-semibold'}>
                                                    {fmtSignedShort(d.upside)}
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-1 h-1.5" dir="ltr">
                                        <div className={`flex justify-end rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                            <div className="h-full bg-rose-500/80 rounded-full" style={{ width: `${downPct}%` }} />
                                        </div>
                                        <div className={`flex justify-start rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                            <div className="h-full bg-emerald-500/85 rounded-full" style={{ width: `${upPct}%` }} />
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Row 3.5: Life Events Summary | Plan vs Actual (Profile History) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {/* Card: Life Events Summary */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Target size={16} className={isLight ? 'text-cyan-600' : 'text-cyan-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'אירועי חיים מתוכננים' : 'Planned Life Events'}
                            </h3>
                            {lifeEventsSummary.hasData && (
                                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                    isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-slate-200'
                                }`}>
                                    {isHe ? `${lifeEventsSummary.activeCount} פעילים` : `${lifeEventsSummary.activeCount} active`}
                                </span>
                            )}
                        </div>
                        {onOpenLifeEvents && (
                            <button type="button" onClick={onOpenLifeEvents} className={`${shortcutBtnCls} print:hidden`}>
                                <span>{isHe ? 'אירועי חיים' : 'Events'}</span>
                                <ArrowIcon size={12} />
                            </button>
                        )}
                    </div>

                    <div className="flex-1 flex flex-col justify-center">
                        {lifeEventsSummary.hasData ? (
                            <div className="grid grid-cols-3 gap-2 text-xs">
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'סך הכנסות' : 'Total Income'}</div>
                                    <div className={`text-sm font-bold tabular-nums mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                        {fmtSignedShort(lifeEventsSummary.totalIncome)}
                                    </div>
                                </div>
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'סך הוצאות' : 'Total Expenses'}</div>
                                    <div className={`text-sm font-bold tabular-nums mt-0.5 ${isLight ? 'text-rose-600' : 'text-rose-400'}`}>
                                        {fmtSignedShort(-lifeEventsSummary.totalExpenses)}
                                    </div>
                                </div>
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'נטו אירועים' : 'Net Impact'}</div>
                                    <div className={`text-sm font-extrabold tabular-nums mt-0.5 ${
                                        lifeEventsSummary.netImpact >= 0
                                            ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                            : (isLight ? 'text-rose-600' : 'text-rose-400')
                                    }`}>
                                        {fmtSignedShort(lifeEventsSummary.netImpact)}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className={`text-xs ${textMuted}`}>
                                {isHe ? 'אין אירועי חיים פעילים עתידיים (הוצאות/הכנסות חד-פעמיות או שינויי תזרים).' : 'No active upcoming life events.'}
                            </div>
                        )}
                    </div>

                    {lifeEventsSummary.upcoming && (
                        <div className={`mt-auto text-[11px] pt-1 border-t truncate ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'}`}>
                            {isHe ? 'האירוע הקרוב: ' : 'Next event: '}
                            <strong className={textPrimary}>{lifeEventsSummary.upcoming.description || (lifeEventsSummary.upcoming.isExpense ? (isHe ? 'הוצאה' : 'Expense') : (isHe ? 'הכנסה' : 'Income'))}</strong>
                            <span> ({lifeEventsSummary.upcoming.year}) · {fmtSignedShort(lifeEventsSummary.upcoming.isExpense ? -lifeEventsSummary.upcoming.amount : lifeEventsSummary.upcoming.amount)}</span>
                        </div>
                    )}
                </div>

                {/* Card: Plan vs Actual (Profile History) */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <History size={16} className={isLight ? 'text-violet-600' : 'text-violet-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'תכנון מול ביצוע' : 'Plan vs Actual'}
                            </h3>
                            {planVsActual.hasData && (
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                                    planVsActual.onTrack
                                        ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                        : (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                                }`}>
                                    {planVsActual.onTrack
                                        ? (isHe ? 'עומד ביעד ✓' : 'On Track ✓')
                                        : (isHe ? 'מפגר מהיעד' : 'Behind Plan')}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1.5 print:hidden">
                            {onOpenActualsCheckIn && activeProfileId && (
                                <button
                                    type="button"
                                    onClick={onOpenActualsCheckIn}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold transition-colors border ${
                                        isLight
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                            : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25'
                                    }`}
                                >
                                    <span>{isHe ? '+ תעד מצב' : '+ Check-in'}</span>
                                </button>
                            )}
                            {onOpenProfileHistory && activeProfileId && (
                                <button type="button" onClick={onOpenProfileHistory} className={shortcutBtnCls}>
                                    <span>{isHe ? 'היסטוריה' : 'History'}</span>
                                    <ArrowIcon size={12} />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="flex-1 flex flex-col justify-center">
                        {profileHistoryState?.loading ? (
                            <div className={`text-xs ${textMuted}`}>{isHe ? 'טוען היסטוריית ביצוע...' : 'Loading history...'}</div>
                        ) : profileHistoryState?.failed ? (
                            <button className="text-sm underline" onClick={() => window.dispatchEvent(new CustomEvent('rc-profile-history-updated', { detail: activeProfileId }))}>
                                {isHe ? 'טעינת ההיסטוריה נכשלה. נסה שוב' : 'History unavailable. Retry'}
                            </button>
                        ) : planVsActual.hasData ? (
                            <div className="grid grid-cols-3 gap-2 text-xs">
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'בפועל היום' : 'Actual Now'}</div>
                                    <div className={`text-sm font-bold tabular-nums mt-0.5 ${textPrimary}`}>
                                        {fmtShort(planVsActual.actualBalance)}
                                    </div>
                                </div>
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'צפוי לפי התוכנית' : 'Expected Plan'}</div>
                                    <div className={`text-sm font-bold tabular-nums mt-0.5 ${textSecondary}`}>
                                        {fmtShort(planVsActual.expectedBalance)}
                                    </div>
                                </div>
                                <div className={`${subCardCls} rounded-lg px-2.5 py-1.5`}>
                                    <div className={`text-[10px] ${textMuted}`}>{isHe ? 'פער מול יעד' : 'Variance'}</div>
                                    <div className={`text-sm font-extrabold tabular-nums mt-0.5 ${
                                        planVsActual.onTrack
                                            ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                            : (isLight ? 'text-rose-600' : 'text-rose-400')
                                    }`}>
                                        {fmtSignedShort(planVsActual.delta)}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className={`text-xs ${textMuted}`}>
                                {isHe
                                    ? 'טען פרופיל שמור ועדכן אותו מעת לעת כדי לעקוב כאן אחרי ביצוע בפועל מול התוכנית.'
                                    : 'Load and update a saved profile over time to track actual vs planned progress.'}
                            </div>
                        )}
                    </div>

                    {planVsActual.hasData && (
                        <div className={`mt-auto flex flex-wrap items-center justify-between gap-1 text-[11px] pt-1 border-t ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-slate-300'}`}>
                            <span>
                                {isHe
                                    ? `מעקב ${planVsActual.monthsTracked} חודשים (${planVsActual.snapshotsCount} שמירות)`
                                    : `Tracked ${planVsActual.monthsTracked}m (${planVsActual.snapshotsCount} saves)`}
                            </span>
                            <span className="tabular-nums">
                                {planVsActual.actualPct != null && planVsActual.expectedPct != null ? (
                                    <>
                                        {isHe ? 'תשואה לתקופה: ' : 'Period return: '}
                                        <strong className={planVsActual.onTrack ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-rose-600' : 'text-rose-400')} dir="ltr">
                                            {planVsActual.actualPct >= 0 ? '+' : ''}{planVsActual.actualPct}%
                                        </strong>
                                        <span className={`${textMuted} ms-1.5`}>
                                            ({isHe ? 'צפי ' : 'exp '}
                                            <span dir="ltr" className="inline-block">{planVsActual.expectedPct}%</span>)
                                        </span>
                                    </>
                                ) : (
                                    <span className={`font-semibold ${planVsActual.onTrack ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-rose-600' : 'text-rose-400')}`} dir="ltr">
                                        {planVsActual.deltaPct >= 0 ? '+' : ''}{planVsActual.deltaPct}%
                                    </span>
                                )}
                            </span>
                        </div>
                    )}
                </div>
            </div>

            {/* Row 4: 2-Column Action & Intelligence Strip (Checklist Ring | AI Insights) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {/* Card: Retirement Checklist with Progress Ring */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2.5`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <ClipboardCheck size={16} className={isLight ? 'text-amber-600' : 'text-amber-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'צ׳קליסט פרישה — ביצוע מול פתוח' : 'Retirement Checklist Progress'}
                            </h3>
                        </div>
                        <button type="button" onClick={onOpenChecklist} className={`${shortcutBtnCls} print:hidden`}>
                            <span>{isHe ? 'פתח צ׳קליסט' : 'Checklist'}</span>
                            <ArrowIcon size={12} />
                        </button>
                    </div>

                    {loadingExternal ? (
                        <div className={`flex-1 flex items-center text-xs ${textMuted}`}>{isHe ? 'טוען נתוני צ׳קליסט...' : 'Loading checklist...'}</div>
                    ) : checklistSummary.hasData ? (
                        <div className="flex-1 flex items-center gap-4">
                            <ProgressRing
                                pct={checklistSummary.pctDone}
                                size={62}
                                stroke={6}
                                colorClass={
                                    checklistSummary.pctDone >= 80
                                        ? 'stroke-emerald-500'
                                        : checklistSummary.pctDone >= 40
                                            ? 'stroke-amber-500'
                                            : 'stroke-rose-500'
                                }
                                trackClass={isLight ? 'stroke-slate-200' : 'stroke-white/10'}
                                label={`${checklistSummary.pctDone}%`}
                            />
                            <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className={`font-semibold ${textPrimary}`}>
                                        {isHe
                                            ? `הושלמו ${checklistSummary.done} מתוך ${checklistSummary.total}`
                                            : `${checklistSummary.done} of ${checklistSummary.total} done`}
                                    </span>
                                    {checklistSummary.urgentCount > 0 && (
                                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                            isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'
                                        }`}>
                                            {isHe ? `${checklistSummary.urgentCount} בעדיפות גבוהה פתוחות` : `${checklistSummary.urgentCount} urgent open`}
                                        </span>
                                    )}
                                </div>
                                {checklistSummary.topOpenItems.length > 0 ? (
                                    <ul className="space-y-1">
                                        {checklistSummary.topOpenItems.map((it) => (
                                            <li key={it.id} className={`flex items-center gap-2 text-xs ${textSecondary}`}>
                                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                    it.priority === 'critical'
                                                        ? 'bg-rose-500'
                                                        : it.priority === 'high'
                                                            ? 'bg-amber-500'
                                                            : 'bg-blue-400'
                                                }`} />
                                                <span className="truncate">{it.title}</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <div className={`text-xs font-medium ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>
                                        {isHe ? 'כל המשימות בצ׳קליסט הושלמו!' : 'All checklist items completed!'}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className={`text-xs ${textMuted}`}>
                            {isHe
                                ? 'טרם נשמרו משימות בצ׳קליסט. לחץ "פתח צ׳קליסט" כדי ליצור ולסמן משימות.'
                                : 'No saved checklist yet. Open Checklist to track your retirement tasks.'}
                        </div>
                    )}
                </div>

                {/* Card: AI Insights Highlights */}
                <div className={`${cardCls} rounded-xl p-3 flex flex-col gap-2.5`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <BrainCircuit size={16} className={isLight ? 'text-purple-600' : 'text-purple-400'} />
                            <h3 className={`text-[15px] font-bold ${textPrimary}`}>
                                {isHe ? 'תובנות והערות AI' : 'AI Insights & Highlights'}
                            </h3>
                        </div>
                        <button type="button" onClick={onOpenInsights} className={`${shortcutBtnCls} print:hidden`}>
                            <span>{aiScore != null ? (isHe ? 'ניתוח מלא' : 'Full AI') : (isHe ? 'הפק תובנות' : 'Run AI')}</span>
                            <ArrowIcon size={12} />
                        </button>
                    </div>

                    {aiInsightsData ? (
                        <div className="flex-1 flex items-center gap-4">
                            {aiScore != null && (
                                <ProgressRing
                                    pct={aiScore}
                                    size={62}
                                    stroke={6}
                                    colorClass={aiScore >= 75 ? 'stroke-emerald-500' : aiScore >= 50 ? 'stroke-amber-500' : 'stroke-rose-500'}
                                    trackClass={isLight ? 'stroke-slate-200' : 'stroke-white/10'}
                                    label={`${aiScore}`}
                                />
                            )}
                            <div className="flex-1 min-w-0 space-y-2">
                                {/* Compact executive pills */}
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {aiInsightsData.retirementAgeRecommendation?.recommendedAge != null && (
                                        <span data-testid="summary-ai-age" className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                            isLight ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-blue-500/15 text-blue-300 border border-blue-400/30'
                                        }`}>
                                            {isHe
                                                ? `גיל מומלץ AI: ${aiInsightsData.retirementAgeRecommendation.recommendedAge}`
                                                : `AI age: ${aiInsightsData.retirementAgeRecommendation.recommendedAge}`}
                                            {aiInsightsData.codeReadiness?.aiAgeCheck && (isHe ? ` (ציון ${aiInsightsData.codeReadiness.aiAgeCheck.score})` : ` (score ${aiInsightsData.codeReadiness.aiAgeCheck.score})`)}
                                            {aiInsightsData.codeReadiness?.aiAgeOutOfPlan && (isHe ? ' (מחוץ לטווח התכנית)' : ' (outside the plan)')}
                                            {aiInsightsData.retirementAgeRecommendation?.firstAge != null && aiInsightsData.codeReadiness?.aiFirstAgeCheck && (isHe ? ` · תוקן מ-${aiInsightsData.retirementAgeRecommendation.firstAge}` : ` · revised from ${aiInsightsData.retirementAgeRecommendation.firstAge}`)}
                                            {codeAges && codeAges.recommended != null && (isHe ? ` · מחושב: ${codeAges.recommended}` : ` · computed: ${codeAges.recommended}`)}
                                            {codeAges && (codeAges.full != null
                                                ? (isHe ? ` · 100 בגיל ${codeAges.full}` : ` · 100 at ${codeAges.full}`)
                                                : (isHe ? ' · 100 לא מושג' : ' · 100 not reached'))}
                                        </span>
                                    )}
                                    {(aiInsightsData.analysis?.strengths?.length ?? 0) > 0 && (
                                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                                            isLight ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                                        }`}>
                                            {isHe ? `${aiInsightsData.analysis.strengths.length} חוזקות` : `${aiInsightsData.analysis.strengths.length} strengths`}
                                        </span>
                                    )}
                                    {(aiInsightsData.analysis?.weaknesses?.length ?? 0) > 0 && (
                                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                                            isLight ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-amber-500/15 text-amber-300 border border-amber-400/30'
                                        }`}>
                                            {isHe ? `${aiInsightsData.analysis.weaknesses.length} לתשומת לב` : `${aiInsightsData.analysis.weaknesses.length} watch`}
                                        </span>
                                    )}
                                </div>

                                {/* 2 crisp single-line highlights (no clipped paragraphs) */}
                                <div className="space-y-1 text-xs">
                                    {aiInsightsData.analysis?.strengths?.[0] && (
                                        <div className="flex items-center gap-2 min-w-0" title={aiInsightsData.analysis.strengths[0]}>
                                            <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                                            <span className={`${textSecondary} truncate`}>
                                                {aiInsightsData.analysis.strengths[0]}
                                            </span>
                                        </div>
                                    )}
                                    {aiInsightsData.analysis?.weaknesses?.[0] && (
                                        <div className="flex items-center gap-2 min-w-0" title={aiInsightsData.analysis.weaknesses[0]}>
                                            <AlertTriangle size={14} className="text-amber-500 shrink-0" />
                                            <span className={`${textSecondary} truncate`}>
                                                {aiInsightsData.analysis.weaknesses[0]}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className={`text-xs ${textMuted} leading-relaxed`}>
                            {isHe
                                ? 'לחץ "הפק תובנות" כדי לקבל ציון מוכנות, נקודות חוזק, סיכונים והמלצה לגיל פרישה מה-AI.'
                                : 'Click "Run AI" to generate a readiness score, strengths, risks, and AI recommendations.'}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
