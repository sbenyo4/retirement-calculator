import React, { useCallback, useEffect, useMemo, useState, useDeferredValue } from 'react';
import { History, TrendingDown, TrendingUp, ShieldCheck, AlertTriangle, RefreshCw, LineChart, BarChart3, Layers } from 'lucide-react';
import { Line, Bar } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    Tooltip,
    Legend,
    Filler,
} from 'chart.js';
import { useTheme } from '../contexts/ThemeContext';
import { DraggableWindow } from './common/DraggableWindow';
import { ValueViewToggle } from './common/ValueViewToggle';
import { useDisplayPref } from '../utils/displayPrefs';
import { canShowPurchasingPower } from '../utils/valueView';
import {
    ALLOCATION_PRESETS,
    HISTORICAL_FIRST_YEAR,
    HISTORICAL_LAST_YEAR,
    START_YEAR_PRESETS,
    fetchMissingHistoricalYears,
    getHistoricalBacktestWindow,
    loadCachedHistoricalState,
    readNearPlanBandPct,
    runHistoricalBacktest,
    saveNearPlanBandPct,
} from '../utils/historicalBacktest';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend, Filler);

function formatShort(value, language) {
    const n = Number(value) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    const sym = language === 'he' ? '₪' : '$';
    if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
    return `${sign}${sym}${Math.round(abs).toLocaleString()}`;
}

export default function HistoricalBacktestModal({ isOpen, onClose, inputs, results, language }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';

    const [allocationId, setAllocationId] = useState('80/20');
    const [scope, setScope] = useState('decumulation');
    const [minStartYear, setMinStartYear] = useState(HISTORICAL_FIRST_YEAR);
    const [selectedStartYear, setSelectedStartYear] = useState(null);
    const [chartMode, setChartMode] = useState('fan'); // 'fan' | 'byYear' | 'byDecade'
    const [nearPlanBandPct, setNearPlanBandPct] = useState(() => readNearPlanBandPct());
    const [histCache, setHistCache] = useState(() => loadCachedHistoricalState());
    const [fetchingYears, setFetchingYears] = useState(false);
    const [fetchFailed, setFetchFailed] = useState(false);
    const [valueView] = useDisplayPref('valueView');
    const purchasingPowerView = valueView === 'today' && canShowPurchasingPower(inputs);

    const handleBandChange = useCallback((nextPct) => {
        const saved = saveNearPlanBandPct(nextPct);
        setNearPlanBandPct(saved);
    }, []);

    const runYearFetch = useCallback(async ({ signal, force = false } = {}) => {
        setFetchingYears(true);
        setFetchFailed(false);
        const { extraRows: nextRows, updated, lastCheckedAt, status } = await fetchMissingHistoricalYears({ signal, force });
        if (signal?.aborted) return;
        setFetchingYears(false);
        if (status === 'failed') setFetchFailed(true);
        setHistCache((prev) => (
            updated || lastCheckedAt !== prev.lastCheckedAt
                ? { extraRows: nextRows, lastCheckedAt }
                : prev
        ));
    }, []);

    useEffect(() => {
        if (!isOpen) return undefined;
        const controller = new AbortController();
        runYearFetch({ signal: controller.signal, force: false });
        return () => controller.abort();
    }, [isOpen, runYearFetch]);

    const allocation = ALLOCATION_PRESETS.find((p) => p.id === allocationId) || ALLOCATION_PRESETS[1];
    const deferredAllocation = useDeferredValue(allocation.equityWeight);
    const deferredScope = useDeferredValue(scope);
    const deferredMinStartYear = useDeferredValue(minStartYear);
    const historicalWindow = useMemo(() => isOpen
        ? getHistoricalBacktestWindow(inputs, { scope, extraRows: histCache.extraRows })
        : null, [isOpen, inputs, scope, histCache.extraRows]);

    const backtest = useMemo(() => {
        if (!isOpen || !inputs) return null;
        return runHistoricalBacktest(inputs, {
            equityWeight: deferredAllocation,
            scope: deferredScope,
            minStartYear: deferredMinStartYear,
            baseProjection: results || null,
            purchasingPower: purchasingPowerView,
            extraRows: histCache.extraRows,
        });
    }, [isOpen, inputs, results, deferredAllocation, deferredScope, deferredMinStartYear, purchasingPowerView, histCache.extraRows]);

    const selectedCohort = useMemo(() => {
        if (!backtest || selectedStartYear == null) return null;
        return backtest.cohorts.find((c) => c.startYear === selectedStartYear) || null;
    }, [backtest, selectedStartYear]);

    // Instant O(N) band classification so changing ±X% updates counts, bar & tiles with 0ms lag
    const bandStats = useMemo(() => {
        if (!backtest) return null;
        const band = nearPlanBandPct / 100;
        const nearLo = backtest.baseEndBalance * (1 - band);
        const nearHi = backtest.baseEndBalance * (1 + band);
        const abovePlanCount = backtest.cohorts.filter((c) => c.survived && c.endBalance > nearHi).length;
        const nearPlanCount = backtest.cohorts.filter((c) => c.survived && c.endBalance >= nearLo && c.endBalance <= nearHi).length;
        const belowPlanSurvivedCount = backtest.survivedCount - abovePlanCount - nearPlanCount;
        const total = backtest.totalCohorts || 1;
        return {
            nearLo,
            nearHi,
            abovePlanCount,
            abovePlanPct: Math.round((abovePlanCount / total) * 1000) / 10,
            nearPlanCount,
            nearPlanPct: Math.round((nearPlanCount / total) * 1000) / 10,
            belowPlanSurvivedCount,
            belowPlanSurvivedPct: Math.round((belowPlanSurvivedCount / total) * 1000) / 10,
        };
    }, [backtest, nearPlanBandPct]);

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);

    const chartData = useMemo(() => {
        if (!backtest) return { labels: [], datasets: [] };
        const { ages, base, p10, p50, p90, worst } = backtest.series;
        const labels = ages.map((a) => `${isHe ? 'גיל' : 'Age'} ${a}`);
        const datasets = [
            {
                label: isHe ? 'אחוזון 90 היסטורי' : '90th Percentile',
                data: p90,
                borderColor: 'rgba(16, 185, 129, 0.45)',
                backgroundColor: 'rgba(16, 185, 129, 0.08)',
                borderWidth: 1,
                borderDash: [4, 4],
                pointRadius: 0,
                fill: '+1',
                tension: 0.25,
            },
            {
                label: isHe ? 'אחוזון 10 היסטורי' : '10th Percentile',
                data: p10,
                borderColor: 'rgba(245, 158, 11, 0.55)',
                backgroundColor: 'transparent',
                borderWidth: 1.2,
                borderDash: [4, 4],
                pointRadius: 0,
                fill: false,
                tension: 0.25,
            },
            {
                label: isHe ? 'חציון היסטורי (P50)' : 'Historical Median (P50)',
                data: p50,
                borderColor: '#10b981',
                backgroundColor: 'transparent',
                borderWidth: 2.2,
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: false,
                tension: 0.25,
            },
            {
                label: isHe ? 'התוכנית שלך' : 'Your Plan',
                data: base,
                borderColor: '#60a5fa',
                backgroundColor: 'transparent',
                borderWidth: 2,
                borderDash: [6, 4],
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: false,
                tension: 0.25,
            },
            {
                label: isHe
                    ? `הגרועה ביותר (${backtest.worstCohort.startYear})`
                    : `Worst (${backtest.worstCohort.startYear})`,
                data: worst,
                borderColor: '#f43f5e',
                backgroundColor: 'transparent',
                borderWidth: 2,
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: false,
                tension: 0.25,
            },
        ];

        if (selectedCohort) {
            datasets.push({
                label: isHe
                    ? `מחזור ${selectedCohort.startYear}–${selectedCohort.endHistYear}`
                    : `Cohort ${selectedCohort.startYear}–${selectedCohort.endHistYear}`,
                data: selectedCohort.balances,
                borderColor: '#a855f7',
                backgroundColor: 'transparent',
                borderWidth: 2.6,
                pointRadius: 0,
                pointHoverRadius: 5,
                fill: false,
                tension: 0.25,
            });
        }

        return { labels, datasets };
    }, [backtest, selectedCohort, isHe]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
            legend: {
                position: 'top',
                labels: {
                    color: isLight ? '#334155' : '#cbd5e1',
                    boxWidth: 12,
                    font: { size: 11 },
                    padding: 10,
                },
            },
            tooltip: {
                backgroundColor: isLight ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)',
                titleColor: isLight ? '#0f172a' : '#f8fafc',
                bodyColor: isLight ? '#334155' : '#cbd5e1',
                borderColor: isLight ? '#e2e8f0' : 'rgba(255,255,255,0.15)',
                borderWidth: 1,
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${formatShort(ctx.parsed.y, language)}`,
                },
            },
        },
        scales: {
            x: {
                grid: { color: isLight ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)' },
                ticks: { color: isLight ? '#64748b' : '#94a3b8', maxTicksLimit: 10, font: { size: 10 } },
            },
            y: {
                beginAtZero: true,
                grid: { color: isLight ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)' },
                ticks: {
                    color: isLight ? '#64748b' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => formatShort(v, language),
                },
            },
        },
    }), [isLight, language]);

    // View 2: End balance per historical start year (colored by above / near / below / depleted)
    const byYearChartData = useMemo(() => {
        if (!backtest || !bandStats) return { labels: [], datasets: [] };
        const labels = backtest.cohorts.map((c) => String(c.startYear));
        const bgColors = backtest.cohorts.map((c) => {
            if (selectedStartYear === c.startYear) return '#a855f7';
            if (!c.survived) return 'rgba(244, 63, 94, 0.8)';
            if (c.endBalance > bandStats.nearHi) return 'rgba(16, 185, 129, 0.82)';
            if (c.endBalance >= bandStats.nearLo) return 'rgba(14, 165, 233, 0.85)';
            return 'rgba(245, 158, 11, 0.82)';
        });
        return {
            labels,
            datasets: [
                {
                    type: 'bar',
                    label: isHe ? 'יתרה סופית במחזור' : 'Cohort End Balance',
                    data: backtest.cohorts.map((c) => c.endBalance),
                    backgroundColor: bgColors,
                    borderRadius: 2,
                    barPercentage: 0.9,
                    categoryPercentage: 0.9,
                },
                {
                    type: 'line',
                    label: isHe ? 'התוכנית שלך' : 'Your Plan',
                    data: backtest.cohorts.map(() => backtest.baseEndBalance),
                    borderColor: '#60a5fa',
                    borderWidth: 2,
                    borderDash: [5, 4],
                    pointRadius: 0,
                    fill: false,
                },
            ],
        };
    }, [backtest, bandStats, selectedStartYear, isHe]);

    const byYearChartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        onClick: (_event, elements) => {
            if (!elements?.length || !backtest) return;
            const idx = elements[0].index;
            const cohort = backtest.cohorts[idx];
            if (cohort) {
                setSelectedStartYear((prev) => (prev === cohort.startYear ? null : cohort.startYear));
            }
        },
        plugins: {
            legend: {
                position: 'top',
                labels: {
                    color: isLight ? '#334155' : '#cbd5e1',
                    boxWidth: 12,
                    font: { size: 11 },
                    padding: 8,
                },
            },
            tooltip: {
                backgroundColor: isLight ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)',
                titleColor: isLight ? '#0f172a' : '#f8fafc',
                bodyColor: isLight ? '#334155' : '#cbd5e1',
                borderColor: isLight ? '#e2e8f0' : 'rgba(255,255,255,0.15)',
                borderWidth: 1,
                callbacks: {
                    title: (items) => {
                        const idx = items?.[0]?.dataIndex;
                        const c = idx != null ? backtest?.cohorts?.[idx] : null;
                        if (!c) return '';
                        const cagr = purchasingPowerView ? c.realCagr : c.nominalCagr;
                        return `${c.startYear}–${c.endHistYear} (${cagr}%/${isHe ? 'שנה' : 'yr'})`;
                    },
                    label: (ctx) => `${ctx.dataset.label}: ${formatShort(ctx.parsed.y, language)}`,
                },
            },
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#64748b' : '#94a3b8', maxTicksLimit: 12, font: { size: 10 } },
            },
            y: {
                beginAtZero: true,
                grid: { color: isLight ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)' },
                ticks: {
                    color: isLight ? '#64748b' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => formatShort(v, language),
                },
            },
        },
    }), [isLight, language, isHe, backtest, purchasingPowerView]);

    // View 3: Stacked count of Above / Near / Below / Depleted per decade
    const byDecadeChartData = useMemo(() => {
        if (!backtest || !bandStats) return { labels: [], datasets: [] };
        const map = new Map();
        for (const c of backtest.cohorts) {
            const dec = Math.floor(c.startYear / 10) * 10;
            if (!map.has(dec)) map.set(dec, { above: 0, near: 0, below: 0, failed: 0 });
            const bucket = map.get(dec);
            if (!c.survived) bucket.failed += 1;
            else if (c.endBalance > bandStats.nearHi) bucket.above += 1;
            else if (c.endBalance >= bandStats.nearLo) bucket.near += 1;
            else bucket.below += 1;
        }
        const decades = Array.from(map.keys()).sort((a, b) => a - b);
        const labels = decades.map((d) => `${d}s`);
        const datasets = [
            {
                label: isHe ? 'מעל התוכנית' : 'Above plan',
                data: decades.map((d) => map.get(d).above),
                backgroundColor: 'rgba(16, 185, 129, 0.85)',
                borderRadius: 2,
            },
            {
                label: isHe ? `באזור (±${nearPlanBandPct}%)` : `Near (±${nearPlanBandPct}%)`,
                data: decades.map((d) => map.get(d).near),
                backgroundColor: 'rgba(14, 165, 233, 0.85)',
                borderRadius: 2,
            },
            {
                label: isHe ? 'מתחת לתוכנית' : 'Below plan',
                data: decades.map((d) => map.get(d).below),
                backgroundColor: 'rgba(245, 158, 11, 0.85)',
                borderRadius: 2,
            },
        ];
        if (backtest.failedCount > 0) {
            datasets.push({
                label: isHe ? 'אזל' : 'Depleted',
                data: decades.map((d) => map.get(d).failed),
                backgroundColor: 'rgba(244, 63, 94, 0.85)',
                borderRadius: 2,
            });
        }
        return { labels, datasets };
    }, [backtest, bandStats, nearPlanBandPct, isHe]);

    const byDecadeChartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
            legend: {
                position: 'top',
                labels: {
                    color: isLight ? '#334155' : '#cbd5e1',
                    boxWidth: 12,
                    font: { size: 11 },
                    padding: 8,
                },
            },
            tooltip: {
                backgroundColor: isLight ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)',
                titleColor: isLight ? '#0f172a' : '#f8fafc',
                bodyColor: isLight ? '#334155' : '#cbd5e1',
                borderColor: isLight ? '#e2e8f0' : 'rgba(255,255,255,0.15)',
                borderWidth: 1,
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y} ${isHe ? 'מחזורים' : 'cohorts'}`,
                },
            },
        },
        scales: {
            x: {
                stacked: true,
                grid: { display: false },
                ticks: { color: isLight ? '#64748b' : '#94a3b8', font: { size: 10 } },
            },
            y: {
                stacked: true,
                beginAtZero: true,
                grid: { color: isLight ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)' },
                ticks: { color: isLight ? '#64748b' : '#94a3b8', stepSize: 2, font: { size: 10 } },
            },
        },
    }), [isLight, isHe]);

    if (!isOpen) return null;

    const rateColor = !backtest
        ? ''
        : backtest.successRate >= 90
            ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
            : backtest.successRate >= 75
                ? (isLight ? 'text-amber-700' : 'text-amber-400')
                : (isLight ? 'text-rose-600' : 'text-rose-400');

    const muted = isLight ? 'text-slate-500' : 'text-gray-400';
    const cardCls = isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10';

    const dataLastYear = historicalWindow?.dataLastYear ?? HISTORICAL_LAST_YEAR;
    const displayStartYear = backtest?.firstStartYear ?? HISTORICAL_FIRST_YEAR;
    const maxSelectableStartYear = historicalWindow?.lastStartYear;
    const availableStartPresets = START_YEAR_PRESETS.filter((p) => p.year <= maxSelectableStartYear || p.year === minStartYear);
    const lastFetchedLabel = histCache.lastCheckedAt
        ? new Date(histCache.lastCheckedAt).toLocaleString(isHe ? 'he-IL' : 'en-GB', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        })
        : null;

    return (
        <DraggableWindow
            title={isHe
                ? `בדיקת עבר היסטורית (${displayStartYear}–${dataLastYear})`
                : `Historical Backtest (${displayStartYear}–${dataLastYear})`}
            subtitle={
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                    <span>
                        {isHe
                            ? `S&P 500 + אג״ח + אינפלציה אמיתית · נתונים עד ${dataLastYear}`
                            : `S&P 500 + Bonds + real CPI · Data through ${dataLastYear}`}
                    </span>
                    <span>·</span>
                    <span>
                        {fetchingYears
                            ? (isHe ? 'מושך נתונים חדשים...' : 'Fetching new years...')
                            : lastFetchedLabel
                                ? (isHe ? `משיכת נתונים אחרונה: ${lastFetchedLabel}` : `Last data fetch: ${lastFetchedLabel}`)
                                : fetchFailed
                                    ? (isHe ? 'לא ניתן למשוך כרגע (נתוני בסיס)' : 'Fetch unavailable (baseline data)')
                                    : (isHe ? 'נתוני בסיס מובנים' : 'Built-in baseline')}
                    </span>
                    <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => runYearFetch({ force: true })}
                        disabled={fetchingYears}
                        title={isHe ? 'בדוק ומשוך שנים חדשות עכשיו' : 'Check & fetch new years now'}
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors disabled:opacity-45 ${
                            isLight ? 'bg-slate-200/80 hover:bg-slate-300/80 text-slate-700' : 'bg-white/10 hover:bg-white/20 text-gray-200'
                        }`}
                    >
                        <RefreshCw size={10} className={fetchingYears ? 'animate-spin' : ''} />
                        <span>{isHe ? 'משוך' : 'Fetch'}</span>
                    </button>
                </span>
            }
            icon={History}
            iconClass={isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300'}
            isLight={isLight}
            dir={isHe ? 'rtl' : 'ltr'}
            maxWidthClass="max-w-5xl"
            bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden p-3 sm:p-4"
            onClose={onClose}
            closeLabel={isHe ? 'סגור' : 'Close'}
            testId="historical-backtest-modal"
        >
            <div className="flex flex-col flex-1 min-h-0 gap-3">
                {/* Controls */}
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-xs font-medium ${muted}`}>
                            {isHe ? 'הרכב תיק:' : 'Allocation:'}
                        </span>
                        {ALLOCATION_PRESETS.map((preset) => (
                            <button
                                key={preset.id}
                                type="button"
                                onClick={() => setAllocationId(preset.id)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors border ${
                                    allocationId === preset.id
                                        ? (isLight ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-indigo-500 border-indigo-400 text-white')
                                        : (isLight ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10')
                                }`}
                            >
                                {isHe ? preset.labelHe : preset.labelEn}
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <label className="inline-flex items-center gap-1.5 text-xs">
                            <span className={`font-medium ${muted}`}>{isHe ? 'משנת:' : 'From:'}</span>
                            <select
                                aria-label={isHe ? 'שנת התחלה לבדיקה ההיסטורית' : 'Historical backtest start year'}
                                value={minStartYear}
                                onChange={(e) => {
                                    const yr = Number(e.target.value);
                                    setMinStartYear(yr);
                                    setSelectedStartYear((prev) => (prev != null && prev < yr ? null : prev));
                                }}
                                className={`rounded-lg border px-2 py-1 text-xs font-semibold outline-none cursor-pointer transition-colors ${
                                    isLight
                                        ? 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                                        : 'bg-white/5 border-white/15 text-gray-200 hover:bg-white/10'
                                }`}
                            >
                                {availableStartPresets.map((p) => (
                                    <option key={p.year} value={p.year} className={isLight ? 'bg-white text-slate-900' : 'bg-slate-900 text-white'}>
                                        {isHe ? p.labelHe : p.labelEn}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <ValueViewToggle inputs={inputs} language={language} />
                        <div className={`inline-flex rounded-lg p-0.5 border ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-white/5 border-white/15'}`}>
                            {[
                                { id: 'decumulation', he: 'בפרישה בלבד', en: 'Retirement' },
                                { id: 'full', he: 'כל הציר', en: 'Full timeline' },
                            ].map((opt) => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setScope(opt.id)}
                                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                                        scope === opt.id
                                            ? (isLight ? 'bg-white text-slate-900 shadow-sm' : 'bg-white/15 text-white')
                                            : (isLight ? 'text-slate-600 hover:text-slate-900' : 'text-gray-400 hover:text-white')
                                    }`}
                                >
                                    {isHe ? opt.he : opt.en}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {!backtest ? (
                    <div role="status" className={`text-center py-10 text-sm ${muted}`}>
                        {historicalWindow && maxSelectableStartYear == null
                            ? (isHe
                                ? `אין בנתונים רצף של ${historicalWindow.windowLengthYears} שנים. אפשר לקצר את התקופה הנבדקת.`
                                : `The data does not contain ${historicalWindow.windowLengthYears} consecutive years. Shorten the period to run the backtest.`)
                            : maxSelectableStartYear != null && minStartYear > maxSelectableStartYear
                                ? (isHe
                                    ? `${minStartYear} מאוחרת מדי לתקופה שנבחרה. שנת ההתחלה המאוחרת ביותר היא ${maxSelectableStartYear}.`
                                    : `${minStartYear} is too late for this period. The latest possible start is ${maxSelectableStartYear}.`)
                                : (isHe ? 'לא ניתן להריץ בדיקה היסטורית עבור הפרמטרים הנוכחיים.' : 'Unable to run historical backtest for current inputs.')}
                    </div>
                ) : (
                    <>
                        {/* 4 KPI Cards */}
                        <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                                <div className={`text-[11px] flex items-center gap-1 ${muted}`}>
                                    {backtest.successRate >= 85 ? <ShieldCheck size={13} className="text-emerald-500" /> : <AlertTriangle size={13} className="text-amber-500" />}
                                    <span>{isHe ? 'אחוז הצלחה היסטורי' : 'Historical Success'}</span>
                                </div>
                                <div className={`text-lg font-extrabold tabular-nums mt-0.5 ${rateColor}`}>
                                    <bdi dir="ltr">{backtest.successRate.toFixed(1)}%</bdi>
                                </div>
                                <div className={`text-[10px] ${muted}`}>
                                    {isHe
                                        ? `${backtest.survivedCount} מתוך ${backtest.totalCohorts} מחזורים (${backtest.firstStartYear}–${backtest.lastStartYear})`
                                        : `${backtest.survivedCount}/${backtest.totalCohorts} cohorts (${backtest.firstStartYear}–${backtest.lastStartYear})`}
                                </div>
                            </div>

                            <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                                <div className={`text-[11px] ${muted}`}>{isHe ? 'יתרה סופית חציונית' : 'Median End Balance'}</div>
                                <div className="text-lg font-bold tabular-nums mt-0.5">
                                    <bdi dir="ltr">{formatShort(backtest.medianEndBalance, language)}</bdi>
                                </div>
                                <div className={`text-[10px] tabular-nums ${muted}`}>
                                    <bdi dir="ltr">P10: {formatShort(backtest.p10EndBalance, language)}</bdi>
                                    {' · '}
                                    <bdi dir="ltr">P90: {formatShort(backtest.p90EndBalance, language)}</bdi>
                                </div>
                                <div
                                    className={`text-[10px] tabular-nums mt-0.5 ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}
                                    title={isHe
                                        ? `תשואה שנתית חציונית בהיסטוריה: ${backtest.medianRealCagr}% ריאלי (${backtest.medianNominalCagr}% נומינלי) לעומת ${backtest.planRealRate}% ריאלי (${backtest.planNominalRate}% נומינלי) בתוכנית שלך`
                                        : `Historical median CAGR: ${backtest.medianRealCagr}% real (${backtest.medianNominalCagr}% nominal) vs your plan's ${backtest.planRealRate}% real (${backtest.planNominalRate}% nominal)`}
                                >
                                    {isHe
                                        ? <>תשואה שנתית: <bdi dir="ltr">{purchasingPowerView ? `${backtest.medianRealCagr}%` : `${backtest.medianNominalCagr}%`}</bdi> <span className={muted}>(תוכנית <bdi dir="ltr">{purchasingPowerView ? `${backtest.planRealRate}%` : `${backtest.planNominalRate}%`}</bdi>)</span></>
                                        : <>CAGR: <bdi dir="ltr">{purchasingPowerView ? `${backtest.medianRealCagr}%` : `${backtest.medianNominalCagr}%`}</bdi> <span className={muted}>(plan <bdi dir="ltr">{purchasingPowerView ? `${backtest.planRealRate}%` : `${backtest.planNominalRate}%`}</bdi>)</span></>}
                                </div>
                            </div>

                            <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                                <div className={`text-[11px] flex items-center gap-1 ${muted}`}>
                                    <TrendingDown size={13} className="text-rose-500" />
                                    <span>{isHe ? 'השנה הגרועה ביותר' : 'Worst Start Year'}</span>
                                </div>
                                <div className={`text-lg font-bold tabular-nums mt-0.5 ${isLight ? 'text-rose-600' : 'text-rose-400'}`}>
                                    {backtest.worstCohort.startYear}
                                </div>
                                <div className={`text-[10px] tabular-nums ${muted}`}>
                                    {backtest.worstCohort.survived
                                        ? (isHe ? <>יתרה <bdi dir="ltr">{formatShort(backtest.worstCohort.endBalance, language)}</bdi></> : <>End <bdi dir="ltr">{formatShort(backtest.worstCohort.endBalance, language)}</bdi></>)
                                        : (isHe ? `אזל בגיל ${Math.round(backtest.worstCohort.ranOutAtAge || 0)}` : `Depleted at age ${Math.round(backtest.worstCohort.ranOutAtAge || 0)}`)}
                                    {' · '}
                                    <bdi dir="ltr">{purchasingPowerView ? `${backtest.worstCohort.realCagr}%` : `${backtest.worstCohort.nominalCagr}%`}</bdi>
                                    {isHe ? '/שנה' : '/yr'}
                                </div>
                            </div>

                            <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                                <div className={`text-[11px] flex items-center gap-1 ${muted}`}>
                                    <TrendingUp size={13} className="text-emerald-500" />
                                    <span>{isHe ? 'השנה הטובה ביותר' : 'Best Start Year'}</span>
                                </div>
                                <div className={`text-lg font-bold tabular-nums mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                    {backtest.bestCohort.startYear}
                                </div>
                                <div className={`text-[10px] tabular-nums ${muted}`}>
                                    <bdi dir="ltr">{formatShort(backtest.bestCohort.endBalance, language)}</bdi>
                                    {' · '}
                                    <bdi dir="ltr">{purchasingPowerView ? `${backtest.bestCohort.realCagr}%` : `${backtest.bestCohort.nominalCagr}%`}</bdi>
                                    {isHe ? '/שנה' : '/yr'}
                                </div>
                            </div>
                        </div>

                        {/* Plan vs History Distribution Strip */}
                        {bandStats && (
                        <div className={`shrink-0 rounded-xl border px-3 py-2 space-y-1.5 ${cardCls}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="inline-flex items-center gap-1.5 font-semibold">
                                        <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                                        <span>{isHe ? 'מעל התוכנית:' : 'Above plan:'}</span>
                                        <strong className={`tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                            <bdi dir="ltr">{bandStats.abovePlanCount}/{backtest.totalCohorts}</bdi>{' '}
                                            <bdi dir="ltr">({bandStats.abovePlanPct}%)</bdi>
                                        </strong>
                                    </span>
                                    <span
                                        className="inline-flex items-center gap-1 font-semibold"
                                        title={isHe ? `בטווח ±${nearPlanBandPct}% מהיתרה הסופית שבתוכנית` : `Within ±${nearPlanBandPct}% of your plan's ending balance`}
                                    >
                                        <span className="w-2 h-2 rounded-full bg-sky-500 inline-block" />
                                        <span>{isHe ? 'באזור' : 'Near'}</span>
                                        <select
                                            aria-label={isHe ? 'טווח אחוז באזור התוכנית' : 'Near-plan band percentage'}
                                            value={nearPlanBandPct}
                                            onChange={(e) => handleBandChange(Number(e.target.value))}
                                            dir="ltr"
                                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold border outline-none cursor-pointer transition-colors ${
                                                isLight
                                                    ? 'bg-sky-50 border-sky-300 text-sky-800 hover:bg-sky-100'
                                                    : 'bg-sky-500/20 border-sky-400/40 text-sky-200 hover:bg-sky-500/30'
                                            }`}
                                        >
                                            {[5, 10, 15, 20, 25].map((pct) => (
                                                <option key={pct} value={pct} className={isLight ? 'bg-white text-slate-900' : 'bg-slate-900 text-white'}>
                                                    ±{pct}%
                                                </option>
                                            ))}
                                        </select>
                                        <span>:</span>
                                        <strong className={`tabular-nums ${isLight ? 'text-sky-700' : 'text-sky-400'}`}>
                                            <bdi dir="ltr">{bandStats.nearPlanCount}</bdi>{' '}
                                            <bdi dir="ltr">({bandStats.nearPlanPct}%)</bdi>
                                        </strong>
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 font-semibold">
                                        <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                                        <span>{isHe ? 'מתחת לתוכנית:' : 'Below plan:'}</span>
                                        <strong className={`tabular-nums ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                            <bdi dir="ltr">{bandStats.belowPlanSurvivedCount}</bdi>{' '}
                                            <bdi dir="ltr">({bandStats.belowPlanSurvivedPct}%)</bdi>
                                        </strong>
                                    </span>
                                    {backtest.failedCount > 0 && (
                                        <span className="inline-flex items-center gap-1.5 font-semibold">
                                            <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
                                            <span>{isHe ? 'אזל:' : 'Depleted:'}</span>
                                            <strong className={`tabular-nums ${isLight ? 'text-rose-600' : 'text-rose-400'}`}>
                                                <bdi dir="ltr">{backtest.failedCount}</bdi>
                                            </strong>
                                        </span>
                                    )}
                                </div>
                                <span className={`font-semibold tabular-nums ${backtest.medianDiffFromPlan >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-rose-600' : 'text-rose-400')}`}>
                                    <span className={`font-normal me-1 ${muted}`}>{isHe ? 'פער חציוני:' : 'Median vs plan:'}</span>
                                    <bdi dir="ltr">{backtest.medianDiffFromPlan >= 0 ? '+' : '−'}{formatShort(Math.abs(backtest.medianDiffFromPlan), language)}</bdi>
                                    {backtest.medianDiffFromPlanPct != null && (
                                        <>{' '}<bdi dir="ltr">({backtest.medianDiffFromPlanPct >= 0 ? '+' : ''}{backtest.medianDiffFromPlanPct}%)</bdi></>
                                    )}
                                </span>
                            </div>
                            <div className={`flex h-1.5 w-full rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`} dir="ltr">
                                {bandStats.abovePlanCount > 0 && (
                                    <div
                                        className="bg-emerald-500 transition-all"
                                        style={{ width: `${(bandStats.abovePlanCount / backtest.totalCohorts) * 100}%` }}
                                    />
                                )}
                                {bandStats.nearPlanCount > 0 && (
                                    <div
                                        className="bg-sky-500 transition-all"
                                        style={{ width: `${(bandStats.nearPlanCount / backtest.totalCohorts) * 100}%` }}
                                    />
                                )}
                                {bandStats.belowPlanSurvivedCount > 0 && (
                                    <div
                                        className="bg-amber-500 transition-all"
                                        style={{ width: `${(bandStats.belowPlanSurvivedCount / backtest.totalCohorts) * 100}%` }}
                                    />
                                )}
                                {backtest.failedCount > 0 && (
                                    <div
                                        className="bg-rose-500 transition-all"
                                        style={{ width: `${(backtest.failedCount / backtest.totalCohorts) * 100}%` }}
                                    />
                                )}
                            </div>
                        </div>
                        )}

                        {/* Chart Card with 3-view icon switcher */}
                        <div className={`shrink-0 relative rounded-xl border p-2.5 ${cardCls}`}>
                            <div className={`absolute top-2 ${isHe ? 'left-2.5' : 'right-2.5'} z-10 inline-flex items-center gap-0.5 rounded-lg p-0.5 border ${isLight ? 'bg-white/90 border-slate-200 shadow-xs' : 'bg-slate-900/90 border-white/15'}`}>
                                {[
                                    { id: 'fan', Icon: LineChart, titleHe: 'מסלול היתרה לפי גיל (מניפת אחוזונים)', titleEn: 'Balance trajectory by age (percentile fan)' },
                                    { id: 'byYear', Icon: BarChart3, titleHe: 'יתרה סופית לפי שנת התחלה (מעל/באזור/מתחת — לחץ לבחירת שנה)', titleEn: 'End balance by start year (click bar to select)' },
                                    { id: 'byDecade', Icon: Layers, titleHe: 'התפלגות מעל / באזור / מתחת לפי עשורים', titleEn: 'Above / Near / Below distribution by decade' },
                                ].map(({ id, Icon, titleHe, titleEn }) => (
                                    <button
                                        key={id}
                                        type="button"
                                        onClick={() => setChartMode(id)}
                                        title={isHe ? titleHe : titleEn}
                                        aria-label={isHe ? titleHe : titleEn}
                                        className={`p-1 rounded-md transition-colors ${
                                            chartMode === id
                                                ? (isLight ? 'bg-indigo-600 text-white' : 'bg-indigo-500 text-white')
                                                : (isLight ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-900' : 'text-gray-400 hover:bg-white/10 hover:text-white')
                                        }`}
                                    >
                                        <Icon size={13} />
                                    </button>
                                ))}
                            </div>
                            <div className="h-[205px] sm:h-[225px] w-full">
                                {chartMode === 'fan' && <Line data={chartData} options={chartOptions} />}
                                {chartMode === 'byYear' && <Bar data={byYearChartData} options={byYearChartOptions} />}
                                {chartMode === 'byDecade' && <Bar data={byDecadeChartData} options={byDecadeChartOptions} />}
                            </div>
                        </div>

                        {/* Notable Historical Eras */}
                        {backtest.notableEras.length > 0 && (
                            <div className="shrink-0 flex flex-wrap items-center gap-1.5">
                                <span className={`text-[11px] font-semibold shrink-0 ${muted}`}>
                                    {isHe ? 'משברים בולטים:' : 'Notable eras:'}
                                </span>
                                {backtest.notableEras.map((era) => {
                                    const active = selectedStartYear === era.startYear;
                                    const hoverInfo = era.survived
                                        ? `${era.startYear}–${era.endHistYear}: ${fmt(era.endBalance)}`
                                        : `${era.startYear}–${era.endHistYear}: ${isHe ? `אזל בגיל ${Math.round(era.ranOutAtAge || 0)}` : `Depleted at ${Math.round(era.ranOutAtAge || 0)}`}`;
                                    return (
                                        <button
                                            key={era.year}
                                            type="button"
                                            title={hoverInfo}
                                            onClick={() => setSelectedStartYear(active ? null : era.startYear)}
                                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap transition-colors ${
                                                active
                                                    ? 'bg-purple-600 border-purple-500 text-white'
                                                    : era.survived
                                                        ? (isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20')
                                                        : (isLight ? 'bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100' : 'bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/20')
                                            }`}
                                        >
                                            {isHe ? era.labelHe : era.labelEn}
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        {/* Cohort Start-Year Heatmap Grid (independently scrollable) */}
                        <div className={`flex-1 min-h-[115px] flex flex-col rounded-xl border p-3 gap-2 overflow-hidden ${cardCls}`}>
                            <div className="shrink-0 flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-3 flex-wrap">
                                    <span className="text-xs font-semibold">
                                        {isHe
                                            ? `כל מחזורי הפרישה ההיסטוריים (${backtest.firstStartYear}–${backtest.lastStartYear}) — לחץ על שנה להשוואה`
                                            : `All historical start years (${backtest.firstStartYear}–${backtest.lastStartYear}) — click any year to inspect`}
                                    </span>
                                    <div className={`flex items-center gap-2.5 text-[10px] ${muted}`}>
                                        <span className="inline-flex items-center gap-1">
                                            <span className="w-2 h-2 rounded-sm bg-emerald-500/80 inline-block" />
                                            {isHe ? `מעל +${nearPlanBandPct}%` : `>+${nearPlanBandPct}%`}
                                        </span>
                                        <span className="inline-flex items-center gap-1">
                                            <span className="w-2 h-2 rounded-sm bg-sky-500/80 inline-block" />
                                            {isHe ? `באזור (±${nearPlanBandPct}%)` : `Near (±${nearPlanBandPct}%)`}
                                        </span>
                                        <span className="inline-flex items-center gap-1">
                                            <span className="w-2 h-2 rounded-sm bg-amber-500/80 inline-block" />
                                            {isHe ? `מתחת ל--${nearPlanBandPct}%` : `<-${nearPlanBandPct}%`}
                                        </span>
                                        <span className="inline-flex items-center gap-1">
                                            <span className="w-2 h-2 rounded-sm bg-rose-500/80 inline-block" />
                                            {isHe ? 'אזל' : 'Depleted'}
                                        </span>
                                    </div>
                                </div>
                            </div>
                            {selectedCohort && (() => {
                                const diffAmount = selectedCohort.endBalance - backtest.baseEndBalance;
                                const diffPct = backtest.baseEndBalance > 0
                                    ? Math.round((diffAmount / backtest.baseEndBalance) * 100)
                                    : null;
                                const cohortCagr = purchasingPowerView ? selectedCohort.realCagr : selectedCohort.nominalCagr;
                                const planCagr = purchasingPowerView ? backtest.planRealRate : backtest.planNominalRate;
                                const cagrDiff = Math.round((cohortCagr - planCagr) * 10) / 10;
                                const isAhead = diffAmount >= 0 && selectedCohort.survived;
                                const diffColor = isAhead
                                    ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                    : (isLight ? 'text-rose-600' : 'text-rose-400');
                                const cagrDiffColor = cagrDiff >= 0
                                    ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                    : (isLight ? 'text-rose-600' : 'text-rose-400');
                                return (
                                    <div className={`shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 ${
                                        isLight
                                            ? 'bg-purple-50 border-purple-200 text-slate-900'
                                            : 'bg-purple-500/15 border-purple-400/35 text-white'
                                    }`}>
                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                            <span className={`text-sm font-extrabold tabular-nums ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>
                                                {isHe
                                                    ? `מחזור ${selectedCohort.startYear}–${selectedCohort.endHistYear}`
                                                    : `Cohort ${selectedCohort.startYear}–${selectedCohort.endHistYear}`}
                                            </span>
                                            <span className="text-sm font-bold tabular-nums">
                                                {selectedCohort.survived
                                                    ? <bdi dir="ltr">{fmt(selectedCohort.endBalance)}</bdi>
                                                    : (isHe ? `אזל בגיל ${Math.round(selectedCohort.ranOutAtAge || 0)}` : `Depleted at age ${Math.round(selectedCohort.ranOutAtAge || 0)}`)}
                                            </span>
                                            <span className={`text-sm font-bold tabular-nums ${diffColor}`}>
                                                <bdi dir="ltr">{diffAmount >= 0 ? '+' : '−'}{formatShort(Math.abs(diffAmount), language)}</bdi>
                                                {diffPct != null && (
                                                    <>{' '}<bdi dir="ltr">({diffPct >= 0 ? '+' : ''}{diffPct}%)</bdi></>
                                                )}
                                                <span className={`text-[11px] font-normal ms-1 ${muted}`}>
                                                    {isHe ? 'מול התוכנית' : 'vs plan'}
                                                </span>
                                            </span>
                                            <span className="text-xs font-semibold tabular-nums">
                                                {isHe ? 'תשואה: ' : 'CAGR: '}
                                                <bdi dir="ltr">{cohortCagr}%</bdi>{isHe ? '/שנה' : '/yr'}
                                                <span className={`ms-1 font-bold ${cagrDiffColor}`}>
                                                    (<bdi dir="ltr">{cagrDiff >= 0 ? '+' : ''}{cagrDiff}%</bdi>)
                                                </span>
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedStartYear(null)}
                                            className={`text-xs px-2 py-0.5 rounded transition-colors ${isLight ? 'text-purple-700 hover:bg-purple-100' : 'text-purple-200 hover:bg-purple-500/30'}`}
                                        >
                                            {isHe ? 'נקה' : 'Clear'}
                                        </button>
                                    </div>
                                );
                            })()}
                            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar scrollbar-right pe-1">
                                <div className="grid grid-cols-8 sm:grid-cols-12 md:grid-cols-15 gap-1" dir="ltr">
                                {backtest.cohorts.map((c) => {
                                    const active = selectedStartYear === c.startYear;
                                    const nearLo = bandStats ? bandStats.nearLo : backtest.baseEndBalance * 0.9;
                                    const nearHi = bandStats ? bandStats.nearHi : backtest.baseEndBalance * 1.1;
                                    const cls = active
                                        ? 'bg-purple-600 text-white ring-2 ring-purple-400'
                                        : !c.survived
                                            ? (isLight ? 'bg-rose-100 text-rose-800 hover:bg-rose-200' : 'bg-rose-500/25 text-rose-200 hover:bg-rose-500/40')
                                            : c.endBalance > nearHi
                                                ? (isLight ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/40')
                                                : c.endBalance >= nearLo
                                                    ? (isLight ? 'bg-sky-100 text-sky-800 hover:bg-sky-200' : 'bg-sky-500/25 text-sky-200 hover:bg-sky-500/40')
                                                    : (isLight ? 'bg-amber-100 text-amber-800 hover:bg-amber-200' : 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/40');
                                    return (
                                        <button
                                            key={c.startYear}
                                            type="button"
                                            onClick={() => setSelectedStartYear(active ? null : c.startYear)}
                                            title={`${c.startYear}–${c.endHistYear}: ${c.survived ? fmt(c.endBalance) : (isHe ? `אזל בגיל ${Math.round(c.ranOutAtAge || 0)}` : `Depleted age ${Math.round(c.ranOutAtAge || 0)}`)}`}
                                            className={`py-1 px-0.5 rounded text-[10px] font-semibold tabular-nums transition-all ${cls}`}
                                        >
                                            {c.startYear}
                                        </button>
                                    );
                                })}
                                </div>
                            </div>
                            {inputs?.enableBuckets && (
                                <p className={`shrink-0 text-[10px] ${muted}`}>
                                    {isHe
                                        ? 'הערה: במצב דליים, התשואות ההיסטוריות חלות על דלי העודף (ועל תקופת הצבירה במצב "כל הציר"), בעוד הדלי הבטוח שומר על התשואה המוגדרת לו.'
                                        : 'Note: In bucket mode, historical returns apply to the surplus bucket (and accumulation in Full mode), while the safe bucket keeps its configured rate.'}
                                </p>
                            )}
                        </div>
                    </>
                )}
            </div>
        </DraggableWindow>
    );
}
