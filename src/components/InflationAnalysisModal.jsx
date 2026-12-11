import React, { useCallback, useEffect, useMemo, useState, useDeferredValue } from 'react';
import {
    TrendingDown,
    Flame,
    RefreshCw,
    BarChart3,
    Layers,
    SlidersHorizontal,
    AlertTriangle,
    Check,
    ShieldCheck,
    Activity,
} from 'lucide-react';
import { Bar } from 'react-chartjs-2';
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
import {
    BOI_TARGET_MAX,
    BOI_TARGET_MIN,
    DEFAULT_ISRAEL_START_YEAR,
    HORIZON_PRESETS,
    INFLATION_START_YEAR_PRESETS,
    ISRAEL_CPI_LAST_YEAR,
    analyzeHistoricalInflation,
    fetchMissingInflationYears,
    loadCachedInflationState,
    resolvePlanHorizonYears,
    runInflationSensitivity,
    simulateInflationWave,
} from '../utils/inflationHistory';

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

export default function InflationAnalysisModal({ isOpen, onClose, inputs, onApplyInflation, language }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';

    const planInflationPct = useMemo(() => {
        const v = parseFloat(inputs?.inflationRate);
        return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
    }, [inputs?.inflationRate]);

    const planHorizonYears = useMemo(() => resolvePlanHorizonYears(inputs), [inputs]);

    const [mode, setMode] = useState('IL'); // 'IL' | 'US' | 'COMPARE'
    const [minStartYear, setMinStartYear] = useState(DEFAULT_ISRAEL_START_YEAR);
    const [horizonChoice, setHorizonChoice] = useState('plan'); // 'plan' | number
    const [viewTab, setViewTab] = useState('rolling'); // 'rolling' | 'annual' | 'decadesWave' | 'sensitivity'

    const horizonYears = horizonChoice === 'plan' ? planHorizonYears : Number(horizonChoice);
    const [selectedWindowYear, setSelectedWindowYear] = useState(null);
    const [selectedRate, setSelectedRate] = useState(() => String(planInflationPct));
    const [selectedSource, setSelectedSource] = useState(null);
    const [appliedFlash, setAppliedFlash] = useState(false);

    const pickRate = useCallback((rate, sourceLabel = null) => {
        const clean = Math.max(0, Math.round((Number(rate) || 0) * 10) / 10);
        setSelectedRate(String(clean));
        setSelectedSource(sourceLabel);
    }, []);

    // Temporary inflation wave controls
    const [waveYears, setWaveYears] = useState(3);
    const [waveRatePct, setWaveRatePct] = useState(5.5);
    const [waveBaseRatePct, setWaveBaseRatePct] = useState(2.0);

    // Cached extra CPI rows fetched from World Bank
    const [cpiCache, setCpiCache] = useState(() => loadCachedInflationState());
    const [fetchingYears, setFetchingYears] = useState(false);
    const [fetchFailed, setFetchFailed] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setSelectedRate(String(planInflationPct));
            setAppliedFlash(false);
        }
    }, [isOpen, planInflationPct]);

    const runFetch = useCallback(async ({ signal, force = false } = {}) => {
        setFetchingYears(true);
        setFetchFailed(false);
        const res = await fetchMissingInflationYears({ signal, force });
        if (signal?.aborted) return;
        setFetchingYears(false);
        if (res.status === 'failed') setFetchFailed(true);
        setCpiCache((prev) => (
            res.updated || res.lastCheckedAt !== prev.lastCheckedAt
                ? { il: res.il, us: res.us, lastCheckedAt: res.lastCheckedAt }
                : prev
        ));
    }, []);

    useEffect(() => {
        if (!isOpen) return undefined;
        const controller = new AbortController();
        runFetch({ signal: controller.signal, force: false });
        return () => controller.abort();
    }, [isOpen, runFetch]);

    // Ensure minStartYear is valid when switching country mode
    const startPresets = INFLATION_START_YEAR_PRESETS[mode] || INFLATION_START_YEAR_PRESETS.IL;
    const handleModeChange = useCallback((nextMode) => {
        setMode(nextMode);
        setSelectedWindowYear(null);
        const allowed = INFLATION_START_YEAR_PRESETS[nextMode] || INFLATION_START_YEAR_PRESETS.IL;
        if (!allowed.some((p) => p.year === minStartYear)) {
            setMinStartYear(DEFAULT_ISRAEL_START_YEAR);
        }
    }, [minStartYear]);

    const primaryCountry = mode === 'US' ? 'US' : 'IL';
    const deferredMinStart = useDeferredValue(minStartYear);

    const analysis = useMemo(() => analyzeHistoricalInflation({
        country: primaryCountry,
        minStartYear: deferredMinStart,
        horizonYears,
        planHorizonYears,
        planInflationPct,
        extraByCountry: cpiCache,
    }), [primaryCountry, deferredMinStart, horizonYears, planHorizonYears, planInflationPct, cpiCache]);

    const usCompareAnalysis = useMemo(() => {
        if (mode !== 'COMPARE') return null;
        return analyzeHistoricalInflation({
            country: 'US',
            minStartYear: deferredMinStart,
            horizonYears,
            planHorizonYears,
            planInflationPct,
            extraByCountry: cpiCache,
        });
    }, [mode, deferredMinStart, horizonYears, planHorizonYears, planInflationPct, cpiCache]);

    const waveResult = useMemo(() => simulateInflationWave({
        baseRatePct: waveBaseRatePct,
        waveRatePct,
        waveYears,
        horizonYears,
    }), [waveBaseRatePct, waveRatePct, waveYears, horizonYears]);

    const sensitivityRows = useMemo(() => {
        if (!isOpen || viewTab !== 'sensitivity' || !inputs || !analysis) return [];
        const candidates = [
            0,
            analysis.rollingStats.p25,
            2.0,
            analysis.rollingStats.median,
            analysis.rollingStats.p75,
            analysis.rollingStats.p90,
        ];
        return runInflationSensitivity(inputs, candidates);
    }, [isOpen, viewTab, inputs, analysis]);

    const selectedRollingWindow = useMemo(() => {
        if (!analysis?.rollingWindows?.length) return null;
        if (selectedWindowYear == null) return null;
        return analysis.rollingWindows.find((w) => w.startYear === selectedWindowYear) || null;
    }, [analysis, selectedWindowYear]);

    const handleApply = useCallback((overrideRate = null) => {
        const raw = overrideRate !== null ? overrideRate : parseFloat(selectedRate);
        if (!Number.isFinite(raw) || raw < 0 || raw > 25) return;
        const clean = Math.round(raw * 10) / 10;
        setSelectedRate(String(clean));
        onApplyInflation?.(clean);
        setAppliedFlash(true);
        setTimeout(() => setAppliedFlash(false), 1800);
    }, [selectedRate, onApplyInflation]);

    const lastCheckedLabel = useMemo(() => {
        if (!cpiCache.lastCheckedAt) return null;
        try {
            return new Intl.DateTimeFormat(isHe ? 'he-IL' : 'en-GB', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            }).format(new Date(cpiCache.lastCheckedAt));
        } catch {
            return null;
        }
    }, [cpiCache.lastCheckedAt, isHe]);

    // Annual CPI chart data
    const annualChartData = useMemo(() => {
        if (!analysis) return null;
        const labels = analysis.series.map((r) => String(r.year));

        if (mode === 'COMPARE' && usCompareAnalysis) {
            const usMap = new Map(usCompareAnalysis.series.map((r) => [r.year, r.cpi]));
            return {
                labels,
                datasets: [
                    {
                        label: isHe ? 'ישראל (CPI %)' : 'Israel (CPI %)',
                        data: analysis.series.map((r) => r.cpi),
                        backgroundColor: 'rgba(99, 102, 241, 0.78)',
                        borderColor: '#6366f1',
                        borderWidth: 1,
                        borderRadius: 3,
                    },
                    {
                        label: isHe ? 'ארה״ב (CPI %)' : 'US (CPI %)',
                        data: analysis.series.map((r) => usMap.get(r.year) ?? null),
                        backgroundColor: 'rgba(245, 158, 11, 0.72)',
                        borderColor: '#f59e0b',
                        borderWidth: 1,
                        borderRadius: 3,
                    },
                ],
            };
        }

        const barColors = analysis.series.map((r) => {
            if (r.cpi < 0) return 'rgba(56, 189, 248, 0.78)';
            if (r.cpi <= BOI_TARGET_MAX && r.cpi >= BOI_TARGET_MIN) return 'rgba(16, 185, 129, 0.78)';
            if (r.cpi < BOI_TARGET_MIN) return 'rgba(96, 165, 250, 0.72)';
            if (r.cpi <= 5) return 'rgba(245, 158, 11, 0.82)';
            return 'rgba(244, 63, 94, 0.82)';
        });

        return {
            labels,
            datasets: [
                {
                    type: 'bar',
                    label: isHe ? 'אינפלציה שנתית (%)' : 'Annual CPI (%)',
                    data: analysis.series.map((r) => r.cpi),
                    backgroundColor: barColors,
                    borderRadius: 3,
                    order: 2,
                },
                {
                    type: 'line',
                    label: isHe ? `התוכנית שלך (${planInflationPct}%)` : `Your Plan (${planInflationPct}%)`,
                    data: labels.map(() => planInflationPct),
                    borderColor: '#a855f7',
                    borderWidth: 2,
                    borderDash: [5, 4],
                    pointRadius: 0,
                    fill: false,
                    order: 1,
                },
                {
                    type: 'line',
                    label: isHe ? 'תקרת יעד (3%)' : 'Target Upper (3%)',
                    data: labels.map(() => BOI_TARGET_MAX),
                    borderColor: 'rgba(16, 185, 129, 0.5)',
                    borderWidth: 1.2,
                    borderDash: [3, 3],
                    pointRadius: 0,
                    fill: false,
                    order: 1,
                },
            ],
        };
    }, [analysis, usCompareAnalysis, mode, isHe, planInflationPct]);

    // Rolling N-year CAGR chart data
    const rollingChartData = useMemo(() => {
        if (!analysis?.rollingWindows?.length) return null;
        const wins = analysis.rollingWindows;
        return {
            labels: wins.map((w) => String(w.startYear)),
            datasets: [
                {
                    type: 'bar',
                    label: isHe
                        ? `אינפלציה ממוצעת ל־${analysis.windowLength} שנים (%)`
                        : `Rolling ${analysis.windowLength}-Yr Avg Inflation (%)`,
                    data: wins.map((w) => w.cagr),
                    backgroundColor: wins.map((w) => {
                        if (selectedWindowYear === w.startYear) return '#6366f1';
                        if (w.cagr <= BOI_TARGET_MAX) return 'rgba(16, 185, 129, 0.78)';
                        if (w.cagr <= 5) return 'rgba(245, 158, 11, 0.82)';
                        return 'rgba(244, 63, 94, 0.82)';
                    }),
                    borderRadius: 3,
                    order: 2,
                },
                {
                    type: 'line',
                    label: isHe ? `חציון (${analysis.rollingStats.median}%)` : `Median (${analysis.rollingStats.median}%)`,
                    data: wins.map(() => analysis.rollingStats.median),
                    borderColor: '#38bdf8',
                    borderWidth: 2,
                    borderDash: [4, 3],
                    pointRadius: 0,
                    fill: false,
                    order: 1,
                },
                {
                    type: 'line',
                    label: isHe ? `התוכנית שלך (${planInflationPct}%)` : `Your Plan (${planInflationPct}%)`,
                    data: wins.map(() => planInflationPct),
                    borderColor: '#a855f7',
                    borderWidth: 2,
                    borderDash: [5, 4],
                    pointRadius: 0,
                    fill: false,
                    order: 1,
                },
            ],
        };
    }, [analysis, selectedWindowYear, isHe, planInflationPct]);

    // Decade chart data
    const decadeChartData = useMemo(() => {
        if (!analysis?.decades?.length) return null;
        return {
            labels: analysis.decades.map((d) => d.label),
            datasets: [
                {
                    label: isHe ? 'ממוצע גאומטרי (CAGR %)' : 'Geometric Mean (CAGR %)',
                    data: analysis.decades.map((d) => d.cagr),
                    backgroundColor: 'rgba(99, 102, 241, 0.78)',
                    borderRadius: 4,
                },
                {
                    label: isHe ? 'חציון שנתי (%)' : 'Annual Median (%)',
                    data: analysis.decades.map((d) => d.median),
                    backgroundColor: 'rgba(16, 185, 129, 0.72)',
                    borderRadius: 4,
                },
            ],
        };
    }, [analysis, isHe]);

    const commonChartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
            legend: {
                display: true,
                position: 'top',
                labels: {
                    color: isLight ? '#334155' : '#cbd5e1',
                    font: { size: 11 },
                    boxWidth: 12,
                    padding: 10,
                },
            },
            tooltip: {
                backgroundColor: isLight ? 'rgba(15, 23, 42, 0.94)' : 'rgba(15, 23, 42, 0.96)',
                titleColor: '#f8fafc',
                bodyColor: '#e2e8f0',
                padding: 10,
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y != null ? `${ctx.parsed.y}%` : '—'}`,
                },
            },
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#475569' : '#94a3b8', font: { size: 10 }, maxRotation: 0, autoSkip: true },
            },
            y: {
                grid: { color: isLight ? 'rgba(148,163,184,0.2)' : 'rgba(255,255,255,0.07)' },
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => `${v}%`,
                },
            },
        },
    }), [isLight]);

    const rollingChartOptions = useMemo(() => ({
        ...commonChartOptions,
        onClick: (_evt, elements) => {
            if (!elements?.length || !analysis?.rollingWindows) return;
            const idx = elements[0].index;
            const win = analysis.rollingWindows[idx];
            if (win) setSelectedWindowYear(win.startYear);
        },
    }), [commonChartOptions, analysis]);

    if (!isOpen || !analysis) return null;

    const cardBg = isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.04] border-white/10';
    const muted = isLight ? 'text-slate-500' : 'text-slate-400';
    const strong = isLight ? 'text-slate-900' : 'text-white';
    const tabBtn = (active) =>
        `px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
            active
                ? (isLight ? 'bg-indigo-600 text-white shadow-sm' : 'bg-indigo-500 text-white shadow-sm')
                : (isLight ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-white/5 text-slate-300 hover:bg-white/10')
        }`;

    const dataMaxYear = Math.max(
        ISRAEL_CPI_LAST_YEAR,
        ...cpiCache.il.map((r) => r.year),
        ...cpiCache.us.map((r) => r.year),
    );

    return (
        <DraggableWindow
            onClose={onClose}
            isLight={isLight}
            dir={isHe ? 'rtl' : 'ltr'}
            closeLabel={isHe ? 'סגור' : 'Close'}
            title={
                <span className="flex items-center gap-2">
                    <span>{isHe ? 'ניתוח אינפלציה היסטורית ותכנון עתידי' : 'Historical Inflation Analysis & Planning'}</span>
                    <span className={`text-xs font-normal ${muted}`}>
                        (<bdi dir="ltr">{analysis.firstYear}–{analysis.lastYear}</bdi>)
                    </span>
                </span>
            }
            subtitle={
                <span className="inline-flex items-center gap-2 flex-wrap">
                    <span>
                        {isHe
                            ? `למ״ס / World Bank · אופק פרישה: ${horizonYears} שנים · נתונים עד ${dataMaxYear}`
                            : `CBS / World Bank · Horizon: ${horizonYears} yrs · Data through ${dataMaxYear}`}
                    </span>
                    {lastCheckedLabel && (
                        <>
                            <span>·</span>
                            <span>{isHe ? `עודכן: ${lastCheckedLabel}` : `Checked: ${lastCheckedLabel}`}</span>
                        </>
                    )}
                    <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => runFetch({ force: true })}
                        disabled={fetchingYears}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                            isLight
                                ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                        } disabled:opacity-50`}
                    >
                        <RefreshCw size={11} className={fetchingYears ? 'animate-spin' : ''} />
                        {isHe ? 'משוך' : 'Fetch'}
                    </button>
                    {fetchFailed && (
                        <span className="text-[11px] text-amber-400">
                            {isHe ? 'לא ניתן למשוך כעת' : 'Fetch unavailable'}
                        </span>
                    )}
                </span>
            }
            icon={TrendingDown}
            iconClass={isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/15 text-amber-400'}
            maxWidthClass="max-w-5xl"
            bodyClassName="flex-1 flex flex-col overflow-hidden"
            testId="inflation-analysis-modal"
        >
            <div className="flex-1 overflow-y-auto custom-scrollbar scrollbar-right p-3 sm:p-4 flex flex-col gap-3" dir={isHe ? 'rtl' : 'ltr'}>
                {/* Controls row */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {[
                            { id: 'IL', labelHe: 'ישראל (מדד הלמ״ס)', labelEn: 'Israel (CPI)' },
                            { id: 'US', labelHe: 'ארה״ב (US CPI)', labelEn: 'US (CPI)' },
                            { id: 'COMPARE', labelHe: 'השוואה (ישראל מול ארה״ב)', labelEn: 'Compare (IL vs US)' },
                        ].map((opt) => (
                            <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleModeChange(opt.id)}
                                className={tabBtn(mode === opt.id)}
                            >
                                {isHe ? opt.labelHe : opt.labelEn}
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                            <label className={`text-xs font-medium ${muted}`} htmlFor="inflation-horizon-select">
                                {isHe ? 'אופק:' : 'Horizon:'}
                            </label>
                            <select
                                id="inflation-horizon-select"
                                value={horizonChoice}
                                onChange={(e) => {
                                    setHorizonChoice(e.target.value === 'plan' ? 'plan' : Number(e.target.value));
                                    setSelectedWindowYear(null);
                                }}
                                className={`text-xs font-medium px-2 py-1.5 rounded-lg border outline-none ${
                                    isLight
                                        ? 'bg-white border-slate-300 text-slate-800'
                                        : 'bg-slate-800 border-white/15 text-slate-100'
                                }`}
                            >
                                <option value="plan">
                                    {isHe ? `הפרישה שלך (${planHorizonYears} ש׳)` : `Your plan (${planHorizonYears}y)`}
                                </option>
                                {HORIZON_PRESETS.filter((h) => h !== planHorizonYears).map((h) => (
                                    <option key={h} value={h}>
                                        {isHe ? `${h} שנים` : `${h} years`}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <label className={`text-xs font-medium ${muted}`} htmlFor="inflation-start-year">
                                {isHe ? 'משנת:' : 'From:'}
                            </label>
                            <select
                                id="inflation-start-year"
                                value={minStartYear}
                                onChange={(e) => {
                                    setMinStartYear(Number(e.target.value));
                                    setSelectedWindowYear(null);
                                }}
                                className={`text-xs font-medium px-2 py-1.5 rounded-lg border outline-none ${
                                    isLight
                                        ? 'bg-white border-slate-300 text-slate-800'
                                        : 'bg-slate-800 border-white/15 text-slate-100'
                                }`}
                            >
                                {startPresets.map((p) => (
                                    <option key={p.year} value={p.year}>
                                        {isHe ? p.labelHe : p.labelEn}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                </div>

                {/* Hyperinflation warning for Israel pre-1986 */}
                {analysis.hasHyperinflationWarning && (
                    <div className={`flex items-start gap-2 px-3 py-2 rounded-lg border text-xs ${
                        isLight
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                    }`}>
                        <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                        <span>
                            {isHe
                                ? 'טווח זה כולל את תקופת ההיפר־אינפלציה בישראל (1979–1985, שיא של 373.8% ב־1984) לפני תוכנית הייצוב. לתכנון פרישה ריאלי מומלץ לבחור משנת 2000 (יעד בנק ישראל 1%–3%) או 1995.'
                                : 'This range includes Israel’s 1979–1985 hyperinflation (peaking at 373.8% in 1984) prior to the Stabilization Plan. For retirement planning, starting from 2000 (BOI 1%–3% target era) is recommended.'}
                        </span>
                    </div>
                )}

                {/* 4 KPI cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {/* KPI 1: Rolling Median CAGR */}
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className={`text-[11px] font-medium ${muted}`}>
                            {isHe ? `חציון מתגלגל (${analysis.windowLength} ש׳)` : `Rolling Median (${analysis.windowLength}y)`}
                        </div>
                        <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                            <bdi dir="ltr" className={`text-xl font-bold ${strong}`}>{analysis.rollingStats.median}%</bdi>
                            <span className={`text-xs ${muted}`}>
                                ({isHe ? 'תוכנית' : 'plan'} <bdi dir="ltr">{planInflationPct}%</bdi>)
                            </span>
                        </div>
                        <div className={`mt-1 text-[11px] ${muted}`}>
                            {isHe ? 'CAGR לכל התקופה:' : 'Full-period CAGR:'}{' '}
                            <bdi dir="ltr" className={strong}>{analysis.annualStats.cagr}%</bdi>
                        </div>
                    </div>

                    {/* KPI 2: Percentile Band */}
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className={`text-[11px] font-medium ${muted}`}>
                            {isHe ? 'טווח הסתברותי (חלונות)' : 'Probability Range (Rolling)'}
                        </div>
                        <div className="mt-1 flex items-baseline gap-1.5">
                            <bdi dir="ltr" className={`text-xl font-bold text-indigo-400`}>
                                {analysis.rollingStats.p25}%–{analysis.rollingStats.p75}%
                            </bdi>
                        </div>
                        <div className={`mt-1 text-[11px] ${muted} flex items-center gap-2 flex-wrap`}>
                            <span>P10: <bdi dir="ltr" className={strong}>{analysis.rollingStats.p10}%</bdi></span>
                            <span>·</span>
                            <span>P90: <bdi dir="ltr" className="text-amber-400 font-semibold">{analysis.rollingStats.p90}%</bdi></span>
                        </div>
                    </div>

                    {/* KPI 3: Highest Inflation Window */}
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className={`text-[11px] font-medium ${muted}`}>
                            {isHe ? 'התקופה האינפלציונית ביותר' : 'Highest Inflation Window'}
                        </div>
                        <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                            <bdi dir="ltr" className="text-xl font-bold text-rose-400">
                                {analysis.rollingStats.worstWindow.cagr}%
                            </bdi>
                            <span className={`text-xs ${muted}`}>
                                (<bdi dir="ltr">{analysis.rollingStats.worstWindow.startYear}–{analysis.rollingStats.worstWindow.endYear}</bdi>)
                            </span>
                        </div>
                        <div className={`mt-1 text-[11px] ${muted}`}>
                            {isHe ? 'שיא שנתי:' : 'Peak year:'}{' '}
                            <bdi dir="ltr" className={strong}>{analysis.annualStats.maxRow.cpi}%</bdi>{' '}
                            (<bdi dir="ltr">{analysis.annualStats.maxRow.year}</bdi>)
                        </div>
                    </div>

                    {/* KPI 4: Purchasing Power Erosion */}
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className={`text-[11px] font-medium ${muted}`}>
                            {isHe ? `שחיקת ₪100 ב־${horizonYears} שנים` : `Purchasing Power (${horizonYears}y)`}
                        </div>
                        <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                            <bdi dir="ltr" className={`text-xl font-bold ${strong}`}>
                                {isHe ? '₪' : '$'}{analysis.purchasingPower100.atMedian}
                            </bdi>
                            <span className={`text-xs ${muted}`}>
                                ({isHe ? 'תוכנית:' : 'plan:'} <bdi dir="ltr">{isHe ? '₪' : '$'}{analysis.purchasingPower100.atPlan}</bdi>)
                            </span>
                        </div>
                        <div className={`mt-1 text-[11px] ${muted}`}>
                            {isHe ? 'שנים ביעד 1%–3%:' : 'Years in 1%–3%:'}{' '}
                            <bdi dir="ltr" className="text-emerald-400 font-semibold">{analysis.annualStats.withinTargetPct}%</bdi>
                        </div>
                    </div>
                </div>

                {/* View tabs */}
                <div className="flex items-center gap-1.5 flex-wrap border-b pb-2 border-white/10">
                    <button type="button" onClick={() => setViewTab('rolling')} className={tabBtn(viewTab === 'rolling')}>
                        <Activity size={13} />
                        {isHe ? `חלונות של ${analysis.windowLength} ש׳ (מכל שנה)` : `${analysis.windowLength}-Yr Windows (All Years)`}
                    </button>
                    <button type="button" onClick={() => setViewTab('annual')} className={tabBtn(viewTab === 'annual')}>
                        <BarChart3 size={13} />
                        {isHe ? 'שנה אחר שנה' : 'Year-by-Year'}
                    </button>
                    <button type="button" onClick={() => setViewTab('decadesWave')} className={tabBtn(viewTab === 'decadesWave')}>
                        <Flame size={13} />
                        {isHe ? 'עשורים + גל אינפלציה' : 'Decades + Inflation Wave'}
                    </button>
                    <button type="button" onClick={() => setViewTab('sensitivity')} className={tabBtn(viewTab === 'sensitivity')}>
                        <SlidersHorizontal size={13} />
                        {isHe ? 'השפעה על התוכנית שלך' : 'Impact on Your Plan'}
                    </button>
                </div>

                {/* Tab 1: Annual CPI */}
                {viewTab === 'annual' && annualChartData && (
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className="h-64">
                            <Bar data={annualChartData} options={commonChartOptions} />
                        </div>
                        <div className={`mt-2 flex items-center justify-between flex-wrap gap-2 text-[11px] ${muted}`}>
                            <div className="flex items-center gap-3 flex-wrap">
                                <span>{isHe ? 'ממוצע שנתי:' : 'Mean:'} <bdi dir="ltr" className={strong}>{analysis.annualStats.mean}%</bdi></span>
                                <span>{isHe ? 'חציון שנתי:' : 'Median:'} <bdi dir="ltr" className={strong}>{analysis.annualStats.median}%</bdi></span>
                                <span>{isHe ? 'מעל 3%:' : 'Above 3%:'} <bdi dir="ltr" className="text-amber-400 font-medium">{analysis.annualStats.above3Pct}%</bdi></span>
                                <span>{isHe ? 'דפלציה (<0%):' : 'Deflation (<0%):'} <bdi dir="ltr" className="text-sky-400 font-medium">{analysis.annualStats.deflationPct}%</bdi></span>
                            </div>
                            {mode === 'COMPARE' && usCompareAnalysis && (
                                <span className="text-amber-400">
                                    {isHe
                                        ? `ארה״ב (מ־${usCompareAnalysis.firstYear}): חציון מתגלגל ${usCompareAnalysis.rollingStats.median}% · ממוצע ${usCompareAnalysis.annualStats.cagr}%`
                                        : `US (from ${usCompareAnalysis.firstYear}): Rolling median ${usCompareAnalysis.rollingStats.median}% · CAGR ${usCompareAnalysis.annualStats.cagr}%`}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {/* Tab 2: Rolling N-Year Windows */}
                {viewTab === 'rolling' && rollingChartData && (
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className="h-48">
                            <Bar data={rollingChartData} options={rollingChartOptions} />
                        </div>
                        <div className={`mt-1.5 text-[11px] ${muted} flex items-center justify-between flex-wrap gap-2`}>
                            <span>
                                {isHe
                                    ? `כל חלון מציג ${analysis.windowLength} שנים רצופות מכל שנת התחלה (CAGR, חציון, וטווח). לחץ על עמודה או שורה כדי לבחור.`
                                    : `Each window shows ${analysis.windowLength} consecutive years from every start year (CAGR, median, range). Click a bar or row to pick.`}
                            </span>
                            <span>
                                {isHe ? `${analysis.rollingStats.totalWindows} טווחים` : `${analysis.rollingStats.totalWindows} windows`}
                            </span>
                        </div>

                        {/* All Rolling Windows Table (every start year) */}
                        <div className={`mt-2.5 rounded-lg border overflow-hidden ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                            <div className="max-h-48 overflow-y-auto custom-scrollbar">
                                <table className="w-full text-xs">
                                    <thead className={`sticky top-0 z-10 ${isLight ? 'bg-slate-100 text-slate-600' : 'bg-slate-800/95 text-slate-300'}`}>
                                        <tr>
                                            <th className="py-1.5 px-2 text-start font-medium">{isHe ? `טווח (${analysis.windowLength} ש׳)` : `Window (${analysis.windowLength}y)`}</th>
                                            <th className="py-1.5 px-2 text-center font-medium">{isHe ? 'ממוצע (CAGR)' : 'CAGR'}</th>
                                            <th className="py-1.5 px-2 text-center font-medium">{isHe ? 'חציון' : 'Median'}</th>
                                            <th className="py-1.5 px-2 text-center font-medium">{isHe ? 'טווח (מינ׳–מקס׳)' : 'Range (Min–Max)'}</th>
                                            <th className="py-1.5 px-2 text-end font-medium">{isHe ? '₪100 ←' : '$100 →'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {analysis.rollingWindows.map((w) => {
                                            const isSelected = selectedWindowYear === w.startYear;
                                            return (
                                                <tr
                                                    key={w.startYear}
                                                    onClick={() => {
                                                        setSelectedWindowYear(w.startYear);
                                                        pickRate(w.cagr, `${w.startYear}–${w.endYear}`);
                                                    }}
                                                    className={`border-t cursor-pointer transition-colors ${
                                                        isSelected
                                                            ? (isLight ? 'bg-indigo-100/80 border-indigo-200' : 'bg-indigo-500/20 border-indigo-400/30')
                                                            : (isLight ? 'border-slate-100 hover:bg-slate-50' : 'border-white/5 hover:bg-white/5')
                                                    }`}
                                                >
                                                    <td className={`py-1.5 px-2 font-semibold ${strong}`}>
                                                        <bdi dir="ltr">{w.startYear}–{w.endYear}</bdi>
                                                    </td>
                                                    <td className="py-1.5 px-2 text-center font-bold text-indigo-400">
                                                        <bdi dir="ltr">{w.cagr}%</bdi>
                                                    </td>
                                                    <td className={`py-1.5 px-2 text-center ${strong}`}>
                                                        <bdi dir="ltr">{w.median}%</bdi>
                                                    </td>
                                                    <td className={`py-1.5 px-2 text-center ${muted}`}>
                                                        <bdi dir="ltr">{w.minCpi}% .. {w.maxCpi}%</bdi>
                                                    </td>
                                                    <td className={`py-1.5 px-2 text-end ${muted}`}>
                                                        <bdi dir="ltr">{isHe ? '₪' : '$'}{w.purchasingPower100}</bdi>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                        {selectedRollingWindow && (
                            <div className={`mt-2 p-2 rounded-lg border flex items-center justify-between flex-wrap gap-2 text-xs ${
                                isLight ? 'bg-indigo-50 border-indigo-200 text-slate-800' : 'bg-indigo-500/10 border-indigo-400/25 text-indigo-100'
                            }`}>
                                <div className="flex items-center gap-3 flex-wrap">
                                    <span className="font-bold">
                                        <bdi dir="ltr">{selectedRollingWindow.startYear}–{selectedRollingWindow.endYear}</bdi>
                                    </span>
                                    <span>
                                        {isHe ? 'ממוצע:' : 'CAGR:'}{' '}
                                        <bdi dir="ltr" className="font-bold text-indigo-400">{selectedRollingWindow.cagr}%</bdi>
                                    </span>
                                    <span>
                                        {isHe ? 'חציון:' : 'Median:'}{' '}
                                        <bdi dir="ltr" className="font-semibold">{selectedRollingWindow.median}%</bdi>
                                    </span>
                                    <span>
                                        {isHe ? 'מצטבר:' : 'Cumulative:'}{' '}
                                        <bdi dir="ltr">+{selectedRollingWindow.cumulativePct}%</bdi>
                                    </span>
                                    <span>
                                        {isHe ? 'שיא:' : 'Peak:'}{' '}
                                        <bdi dir="ltr">{selectedRollingWindow.peakCpi}% ({selectedRollingWindow.peakYear})</bdi>
                                    </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => pickRate(selectedRollingWindow.cagr, `${selectedRollingWindow.startYear}–${selectedRollingWindow.endYear} (CAGR)`)}
                                        className="px-2 py-0.5 rounded bg-indigo-500 hover:bg-indigo-600 text-white text-[11px] font-medium"
                                    >
                                        {isHe ? `בחר CAGR (${selectedRollingWindow.cagr}%)` : `Pick CAGR (${selectedRollingWindow.cagr}%)`}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => pickRate(selectedRollingWindow.median, `${selectedRollingWindow.startYear}–${selectedRollingWindow.endYear} (${isHe ? 'חציון' : 'Median'})`)}
                                        className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                                            isLight ? 'bg-white border-indigo-300 text-indigo-700 hover:bg-indigo-50' : 'bg-white/5 border-indigo-400/40 text-indigo-200 hover:bg-white/10'
                                        }`}
                                    >
                                        {isHe ? `בחר חציון (${selectedRollingWindow.median}%)` : `Pick Median (${selectedRollingWindow.median}%)`}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Multi-Horizon Comparison Table */}
                        {analysis.horizonComparison?.length > 1 && (
                            <div className={`mt-3 pt-3 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                                    <span className={`text-xs font-semibold ${strong}`}>
                                        {isHe ? 'השוואת אורכי טווח במקביל' : 'Multi-Horizon Comparison'}
                                    </span>
                                    <span className={`text-[11px] ${muted}`}>
                                        {isHe ? 'לחץ על שורה לבחירת החציון שלה' : 'Click a row to pick its median'}
                                    </span>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-xs">
                                        <thead>
                                            <tr className={`border-b ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-slate-400'}`}>
                                                <th className="py-1 text-start font-medium">{isHe ? 'אורך טווח' : 'Horizon'}</th>
                                                <th className="py-1 text-center font-medium">{isHe ? 'חלונות' : 'Windows'}</th>
                                                <th className="py-1 text-center font-medium">P25</th>
                                                <th className="py-1 text-center font-medium">{isHe ? 'חציון' : 'Median'}</th>
                                                <th className="py-1 text-center font-medium">P75</th>
                                                <th className="py-1 text-center font-medium">P90</th>
                                                <th className="py-1 text-end font-medium">{isHe ? 'מינ׳–מקס׳' : 'Min–Max'}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {analysis.horizonComparison.map((row) => {
                                                const isActiveHorizon = row.horizon === horizonYears;
                                                return (
                                                    <tr
                                                        key={row.horizon}
                                                        onClick={() => pickRate(row.median, isHe ? `אופק ${row.horizon} ש׳ (חציון)` : `${row.horizon}y Horizon (Median)`)}
                                                        className={`border-b last:border-0 cursor-pointer transition-colors ${
                                                            isActiveHorizon
                                                                ? (isLight ? 'bg-indigo-50/90' : 'bg-indigo-500/15')
                                                                : (isLight ? 'border-slate-100 hover:bg-slate-100' : 'border-white/5 hover:bg-white/5')
                                                        }`}
                                                    >
                                                        <td className={`py-1.5 font-semibold ${strong}`}>
                                                            <span>{isHe ? `${row.horizon} שנים` : `${row.horizon} yrs`}</span>
                                                            {row.isPlanHorizon && (
                                                                <span className="ms-1.5 px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-400 text-[10px] font-semibold">
                                                                    {isHe ? 'הפרישה שלך' : 'Your plan'}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className={`py-1.5 text-center ${muted}`}>{row.count}</td>
                                                        <td className={`py-1.5 text-center ${muted}`}><bdi dir="ltr">{row.p25}%</bdi></td>
                                                        <td className="py-1.5 text-center font-bold text-indigo-400"><bdi dir="ltr">{row.median}%</bdi></td>
                                                        <td className={`py-1.5 text-center ${strong}`}><bdi dir="ltr">{row.p75}%</bdi></td>
                                                        <td className="py-1.5 text-center text-amber-400 font-medium"><bdi dir="ltr">{row.p90}%</bdi></td>
                                                        <td className={`py-1.5 text-end ${muted}`}><bdi dir="ltr">{row.min}% .. {row.max}%</bdi></td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Tab 3: Decades Breakdown + Temporary Inflation Wave Simulator */}
                {viewTab === 'decadesWave' && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        {/* Decades Breakdown */}
                        <div className={`rounded-xl border p-3 ${cardBg} flex flex-col gap-2.5`}>
                            <div className="flex items-center gap-1.5 text-xs font-semibold">
                                <Layers size={14} className="text-indigo-400" />
                                <span className={strong}>
                                    {isHe ? 'חלוקה לפי עשורים' : 'Breakdown by Decade'}
                                </span>
                            </div>
                            {decadeChartData && (
                                <div className="h-44">
                                    <Bar data={decadeChartData} options={commonChartOptions} />
                                </div>
                            )}
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead>
                                        <tr className={`border-b ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-slate-400'}`}>
                                            <th className="py-1 text-start font-medium">{isHe ? 'עשור' : 'Decade'}</th>
                                            <th className="py-1 text-center font-medium">CAGR</th>
                                            <th className="py-1 text-center font-medium">{isHe ? 'חציון' : 'Median'}</th>
                                            <th className="py-1 text-end font-medium">{isHe ? 'טווח' : 'Range'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {analysis.decades.map((d) => (
                                            <tr
                                                key={d.decade}
                                                onClick={() => pickRate(d.cagr, `${d.label} (CAGR)`)}
                                                className={`border-b last:border-0 cursor-pointer transition-colors ${
                                                    isLight
                                                        ? 'border-slate-100 hover:bg-indigo-50/70'
                                                        : 'border-white/5 hover:bg-white/5'
                                                }`}
                                                title={isHe ? 'לחץ לבחירת ממוצע העשור' : 'Click to select decade CAGR'}
                                            >
                                                <td className={`py-1.5 font-semibold ${strong}`}>
                                                    <bdi dir="ltr">{d.label}</bdi>
                                                    <span className={`ms-1 text-[10px] font-normal ${muted}`}>({d.count})</span>
                                                </td>
                                                <td className="py-1.5 text-center font-semibold text-indigo-400">
                                                    <bdi dir="ltr">{d.cagr}%</bdi>
                                                </td>
                                                <td className={`py-1.5 text-center ${strong}`}>
                                                    <bdi dir="ltr">{d.median}%</bdi>
                                                </td>
                                                <td className={`py-1.5 text-end ${muted}`}>
                                                    <bdi dir="ltr">{d.min}% .. {d.max}%</bdi>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Trailing Periods (Last 5 / 10 / 15 / 25 / 35 years) */}
                            {analysis.trailingPeriods?.length > 0 && (
                                <div className={`pt-2.5 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <span className={`text-xs font-semibold ${strong}`}>
                                            {isHe ? 'חלונות זמן אחורה (תקופות עדכניות)' : 'Trailing Periods (Recent History)'}
                                        </span>
                                        <span className={`text-[10px] ${muted}`}>
                                            {isHe ? 'לחץ לבחירה' : 'Click to pick'}
                                        </span>
                                    </div>
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs">
                                            <thead>
                                                <tr className={`border-b ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-slate-400'}`}>
                                                    <th className="py-1 text-start font-medium">{isHe ? 'תקופה' : 'Period'}</th>
                                                    <th className="py-1 text-center font-medium">CAGR</th>
                                                    <th className="py-1 text-center font-medium">{isHe ? 'חציון' : 'Median'}</th>
                                                    <th className="py-1 text-end font-medium">{isHe ? 'שיא שנתי' : 'Peak'}</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {analysis.trailingPeriods.map((tp) => (
                                                    <tr
                                                        key={tp.years}
                                                        onClick={() => pickRate(tp.cagr, isHe ? `${tp.years} ש׳ אחרונות` : `Last ${tp.years}y`)}
                                                        className={`border-b last:border-0 cursor-pointer transition-colors ${
                                                            isLight
                                                                ? 'border-slate-100 hover:bg-indigo-50/70'
                                                                : 'border-white/5 hover:bg-white/5'
                                                        }`}
                                                    >
                                                        <td className={`py-1.5 font-semibold ${strong}`}>
                                                            <span>{isHe ? `${tp.years} ש׳ אחרונות` : `Last ${tp.years}y`}</span>
                                                            <span className={`ms-1 text-[10px] font-normal ${muted}`}>
                                                                (<bdi dir="ltr">{tp.firstYear}–{tp.lastYear}</bdi>)
                                                            </span>
                                                        </td>
                                                        <td className="py-1.5 text-center font-semibold text-indigo-400">
                                                            <bdi dir="ltr">{tp.cagr}%</bdi>
                                                        </td>
                                                        <td className={`py-1.5 text-center ${strong}`}>
                                                            <bdi dir="ltr">{tp.median}%</bdi>
                                                        </td>
                                                        <td className={`py-1.5 text-end ${muted}`}>
                                                            <bdi dir="ltr">{tp.maxRow.cpi}%</bdi> (<bdi dir="ltr">{tp.maxRow.year}</bdi>)
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Temporary Inflation Wave Simulator */}
                        <div className={`rounded-xl border p-3 ${cardBg} flex flex-col justify-between gap-3`}>
                            <div className="flex flex-col gap-2.5">
                                <div className="flex items-center gap-1.5 text-xs font-semibold">
                                    <Flame size={14} className="text-amber-400" />
                                    <span className={strong}>
                                        {isHe ? 'סימולטור גל אינפלציה זמני בתחילת הפרישה' : 'Early-Retirement Inflation Wave Simulator'}
                                    </span>
                                </div>
                                <p className={`text-[11px] leading-relaxed ${muted}`}>
                                    {isHe
                                        ? `מה קורה אם בתחילת הפרישה יש גל אינפלציה זמני (כמו 2022–2024) ואחר כך חוזרים לשגרה, לאורך אופק של ${horizonYears} שנים?`
                                        : `What if retirement starts with a temporary inflation spike (like 2022–2024) before returning to normal over your ${horizonYears}-year horizon?`}
                                </p>

                                <div className="grid grid-cols-3 gap-2">
                                    <div className={`p-2 rounded-lg border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                                        <label className={`block text-[10px] mb-1 ${muted}`}>
                                            {isHe ? 'משך הגל (שנים)' : 'Wave (yrs)'}
                                        </label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={Math.min(8, horizonYears)}
                                            step={1}
                                            value={waveYears}
                                            onChange={(e) => setWaveYears(Math.max(1, Math.min(horizonYears, Number(e.target.value) || 1)))}
                                            className={`w-full text-sm font-bold bg-transparent outline-none ${strong}`}
                                        />
                                    </div>
                                    <div className={`p-2 rounded-lg border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                                        <label className={`block text-[10px] mb-1 ${muted}`}>
                                            {isHe ? 'אינפלציה בגל (%)' : 'Wave Rate (%)'}
                                        </label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={15}
                                            step={0.5}
                                            value={waveRatePct}
                                            onChange={(e) => setWaveRatePct(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                                            className={`w-full text-sm font-bold bg-transparent outline-none text-amber-400`}
                                        />
                                    </div>
                                    <div className={`p-2 rounded-lg border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                                        <label className={`block text-[10px] mb-1 ${muted}`}>
                                            {isHe ? 'שגרה אח״כ (%)' : 'Base After (%)'}
                                        </label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={8}
                                            step={0.1}
                                            value={waveBaseRatePct}
                                            onChange={(e) => setWaveBaseRatePct(Math.max(0, Math.min(8, Number(e.target.value) || 0)))}
                                            className={`w-full text-sm font-bold bg-transparent outline-none ${strong}`}
                                        />
                                    </div>
                                </div>

                                {/* Wave quick scenarios */}
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    {[
                                        { labelHe: 'גל 2022–24 (3 ש׳ · 4.2%)', labelEn: '2022–24 Wave (3y · 4.2%)', y: 3, r: 4.2, b: 2.0 },
                                        { labelHe: 'גל חד (2 ש׳ · 6%)', labelEn: 'Sharp (2y · 6%)', y: 2, r: 6.0, b: 2.0 },
                                        { labelHe: 'גל מתמשך (3 ש׳ · 5.5%)', labelEn: 'Prolonged (3y · 5.5%)', y: 3, r: 5.5, b: 2.2 },
                                    ].map((sc, i) => (
                                        <button
                                            key={i}
                                            type="button"
                                            onClick={() => {
                                                setWaveYears(sc.y);
                                                setWaveRatePct(sc.r);
                                                setWaveBaseRatePct(sc.b);
                                            }}
                                            className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                                                isLight
                                                    ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                                            }`}
                                        >
                                            {isHe ? sc.labelHe : sc.labelEn}
                                        </button>
                                    ))}
                                </div>

                                {/* Wave result box */}
                                <div className={`p-3 rounded-xl border ${
                                    isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-amber-500/10 border-amber-400/25'
                                }`}>
                                    <div className={`text-[10px] font-semibold uppercase tracking-wide mb-1 text-amber-400`}>
                                        {isHe
                                            ? `תרחיש לחץ היפותטי ("מה אם") · לעומת חציון היסטורי ${analysis.rollingStats.median}%`
                                            : `Hypothetical Stress Test ("What-If") · vs ${analysis.rollingStats.median}% historical median`}
                                    </div>
                                    <div className="flex items-baseline justify-between gap-2 flex-wrap">
                                        <span className={`text-xs font-medium ${muted}`}>
                                            {isHe ? 'אינפלציה קבועה שקולה לכל התקופה:' : 'Equivalent Flat Rate:'}
                                        </span>
                                        <div className="flex items-baseline gap-1.5">
                                            <bdi dir="ltr" className="text-xl font-bold text-amber-400">
                                                {waveResult.equivalentFlatRatePct}%
                                            </bdi>
                                            <span className={`text-xs ${muted}`}>
                                                (<bdi dir="ltr">+{waveResult.deltaVsBasePct}%</bdi> {isHe ? 'מעל השגרה' : 'vs base'})
                                            </span>
                                        </div>
                                    </div>
                                    <div className={`mt-2 grid grid-cols-2 gap-2 text-[11px] ${muted}`}>
                                        <div>
                                            {isHe ? 'כוח קנייה של ₪100 (עם הגל):' : '$100 Power (with wave):'}{' '}
                                            <bdi dir="ltr" className={`font-semibold ${strong}`}>
                                                {isHe ? '₪' : '$'}{waveResult.purchasingPower100Wave}
                                            </bdi>
                                        </div>
                                        <div>
                                            {isHe ? 'ללא הגל (שגרה בלבד):' : 'Base only:'}{' '}
                                            <bdi dir="ltr" className="font-semibold">
                                                {isHe ? '₪' : '$'}{waveResult.purchasingPower100Base}
                                            </bdi>{' '}
                                            (<bdi dir="ltr" className="text-rose-400">{waveResult.extraErosionPct}%</bdi>)
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => pickRate(waveResult.equivalentFlatRatePct, isHe ? `גל אינפלציה (${waveYears} ש׳ · ${waveRatePct}%)` : `Inflation Wave (${waveYears}y · ${waveRatePct}%)`)}
                                className="w-full py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-300 text-xs font-semibold transition-colors"
                            >
                                {isHe
                                    ? `בחר ${waveResult.equivalentFlatRatePct}% (שקול לגל)`
                                    : `Pick ${waveResult.equivalentFlatRatePct}% (Wave Equiv.)`}
                            </button>
                        </div>
                    </div>
                )}

                {/* Tab 4: Sensitivity Impact on User's Plan */}
                {viewTab === 'sensitivity' && (
                    <div className={`rounded-xl border p-3 ${cardBg}`}>
                        <div className={`text-xs mb-2 ${muted}`}>
                            {isHe
                                ? 'הרצה מלאה של התוכנית שלך תחת רמות אינפלציה שונות (כולל דליים, אירועי חיים ומס רווחי הון ריאלי). לחץ על שורה כדי לבחור אותה.'
                                : 'Full run of your plan across inflation rates (including buckets, life events, and real capital-gains tax). Click a row to select.'}
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                                <thead>
                                    <tr className={`border-b ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-slate-400'}`}>
                                        <th className="py-2 text-start font-medium">{isHe ? 'אינפלציה' : 'Inflation'}</th>
                                        <th className="py-2 text-center font-medium">{isHe ? 'סטטוס' : 'Status'}</th>
                                        <th className="py-2 text-end font-medium">{isHe ? 'יתרה סופית (נומינלי)' : 'End Balance (Nominal)'}</th>
                                        <th className="py-2 text-end font-medium">{isHe ? 'בכוח קנייה של היום' : 'Today’s Purchasing Power'}</th>
                                        <th className="py-2 text-end font-medium">{isHe ? 'סה״כ מס רווחי הון' : 'Total Cap-Gains Tax'}</th>
                                        <th className="py-2 text-end font-medium">{isHe ? '₪100 ←' : '$100 →'}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sensitivityRows.map((row) => (
                                        <tr
                                            key={row.rate}
                                            onClick={() => pickRate(row.rate, isHe ? `רגישות (${row.rate}%)` : `Sensitivity (${row.rate}%)`)}
                                            className={`border-b last:border-0 cursor-pointer transition-colors ${
                                                row.isCurrent
                                                    ? (isLight ? 'bg-indigo-50/90' : 'bg-indigo-500/15')
                                                    : (isLight ? 'border-slate-100 hover:bg-slate-100' : 'border-white/5 hover:bg-white/5')
                                            }`}
                                        >
                                            <td className={`py-2 font-bold ${strong}`}>
                                                <bdi dir="ltr">{row.rate}%</bdi>
                                                {row.isCurrent && (
                                                    <span className="ms-1.5 px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-400 text-[10px] font-semibold">
                                                        {isHe ? 'נוכחי' : 'Current'}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="py-2 text-center">
                                                {row.survived ? (
                                                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                                                        <ShieldCheck size={13} />
                                                        {isHe ? 'מכוסה' : 'Funded'}
                                                    </span>
                                                ) : (
                                                    <span className="text-rose-400 font-medium">
                                                        {isHe ? `נגמר בגיל ${Math.round(row.ranOutAtAge || 0)}` : `Out at ${Math.round(row.ranOutAtAge || 0)}`}
                                                    </span>
                                                )}
                                            </td>
                                            <td className={`py-2 text-end font-semibold ${strong}`}>
                                                <bdi dir="ltr">{formatShort(row.endBalanceNominal, language)}</bdi>
                                            </td>
                                            <td className="py-2 text-end font-semibold text-sky-400">
                                                <bdi dir="ltr">{formatShort(row.endBalanceReal, language)}</bdi>
                                            </td>
                                            <td className={`py-2 text-end ${muted}`}>
                                                <bdi dir="ltr">{formatShort(row.totalTaxPaid, language)}</bdi>
                                            </td>
                                            <td className={`py-2 text-end ${muted}`}>
                                                <bdi dir="ltr">{isHe ? '₪' : '$'}{row.purchasingPower100}</bdi>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

            </div>

            {/* Pinned Quick-Select & Apply Footer Bar (always visible without scrolling) */}
            <div
                dir={isHe ? 'rtl' : 'ltr'}
                className={`shrink-0 border-t px-4 py-2.5 flex items-center justify-between gap-2.5 flex-wrap ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/95 border-white/15'
                }`}
            >
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={`text-xs font-semibold me-0.5 ${strong}`}>
                        {isHe ? 'בחירה מהירה:' : 'Quick pick:'}
                    </span>
                    {analysis.presets.map((p) => {
                        const active = Math.abs(parseFloat(selectedRate) - p.rate) < 0.05;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => pickRate(p.rate, isHe ? p.labelHe : p.labelEn)}
                                className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                                    active
                                        ? 'bg-indigo-500 text-white border-indigo-400'
                                        : (isLight
                                            ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                            : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10')
                                }`}
                            >
                                {isHe ? p.labelHe : p.labelEn} (<bdi dir="ltr">{p.rate}%</bdi>)
                            </button>
                        );
                    })}
                </div>

                <div className="flex items-center gap-2 ms-auto">
                    {selectedSource && (
                        <span className={`text-[11px] px-2 py-0.5 rounded-md ${
                            isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'
                        }`}>
                            {selectedSource}
                        </span>
                    )}
                    <div className={`flex items-center gap-1 px-2 py-1 rounded-lg border ${
                        isLight ? 'bg-white border-slate-300' : 'bg-black/30 border-white/20'
                    }`}>
                        <input
                            type="number"
                            min={0}
                            max={25}
                            step={0.1}
                            value={selectedRate}
                            onChange={(e) => {
                                setSelectedRate(e.target.value);
                                setSelectedSource(isHe ? 'ערך ידני' : 'Custom');
                            }}
                            aria-label={isHe ? 'אינפלציה להחלה' : 'Inflation to apply'}
                            className={`w-14 text-sm font-bold text-center bg-transparent outline-none ${strong}`}
                        />
                        <span className={`text-xs ${muted}`}>%</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => handleApply()}
                        disabled={!Number.isFinite(parseFloat(selectedRate))}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            appliedFlash
                                ? 'bg-emerald-500 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        } disabled:opacity-50`}
                    >
                        <Check size={14} />
                        {appliedFlash
                            ? (isHe ? 'הוחל בתוכנית!' : 'Applied!')
                            : (isHe ? `החל ${selectedRate || 0}% בתוכנית` : `Apply ${selectedRate || 0}%`)}
                    </button>
                </div>
            </div>
        </DraggableWindow>
    );
}
