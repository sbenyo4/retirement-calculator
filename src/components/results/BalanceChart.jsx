import { useMemo, useDeferredValue } from 'react';
import { calculateRetirementProjection } from '../../utils/calculator';
import { summarizePlanVsActual } from '../../utils/retirementSummary';
import { AmortizationTableButton, HistoricalBacktestButton } from '../ResultsToolbarButtons';
import { TrendingUp, Table2, BookmarkCheck } from 'lucide-react';
import { toPurchasingPower } from '../../utils/valueView';
import { Line } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler } from 'chart.js';
import { BalanceFanChart, BalanceFanLegend } from '../BalanceFanChart';
import { strategyChart } from '../../utils/strategyChart';

ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
);

const makeAreaGradient = (topRgba, bottomRgba) => (context) => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return topRgba;
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, topRgba);
    gradient.addColorStop(1, bottomRgba);
    return gradient;
};

const retirementMarkerPlugin = {
    id: 'retirementMarker',
    afterDatasetsDraw(chart) {
        const cfg = chart.options?.plugins?.retirementMarker;
        if (!cfg || cfg.index == null || cfg.index < 0) return;
        const { ctx, chartArea, scales: { x } } = chart;
        if (!chartArea || !x) return;

        const floorIdx = Math.floor(cfg.index);
        const ceilIdx = Math.ceil(cfg.index);
        const frac = cfg.index - floorIdx;
        const x1 = x.getPixelForValue(floorIdx);
        const x2 = x.getPixelForValue(ceilIdx);
        if (!Number.isFinite(x1)) return;
        const xPos = Number.isFinite(x2) ? x1 + (x2 - x1) * frac : x1;
        if (xPos < chartArea.left || xPos > chartArea.right) return;

        ctx.save();
        // Dashed vertical line
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = cfg.isLight ? 'rgba(234, 88, 12, 0.55)' : 'rgba(251, 146, 60, 0.65)';
        ctx.moveTo(xPos, chartArea.top + 20);
        ctx.lineTo(xPos, chartArea.bottom);
        ctx.stroke();
        ctx.setLineDash([]);

        // Top pill badge
        if (cfg.label) {
            ctx.font = '600 10px system-ui, -apple-system, sans-serif';
            const textW = ctx.measureText(cfg.label).width;
            const padX = 7;
            const pillW = textW + padX * 2;
            const pillH = 18;
            const pillX = Math.max(chartArea.left + 2, Math.min(chartArea.right - pillW - 2, xPos - pillW / 2));
            const pillY = chartArea.top + 1;
            const r = 6;

            ctx.beginPath();
            ctx.roundRect(pillX, pillY, pillW, pillH, r);
            ctx.fillStyle = cfg.isLight ? 'rgba(255, 247, 237, 0.95)' : 'rgba(124, 45, 18, 0.75)';
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = cfg.isLight ? 'rgba(234, 88, 12, 0.4)' : 'rgba(251, 146, 60, 0.55)';
            ctx.stroke();

            ctx.fillStyle = cfg.isLight ? '#c2410c' : '#fdba74';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(cfg.label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
        }
        ctx.restore();
    }
};

export function BalanceChart({
    isCompareMode, isSimMode, activeResults, fanSelected, showStrategyComparison, profileHistoryState, inputs,
    showActualTrend, analysisInputs, purchasingPowerView, language, orderedColumns, isLight, t, isAiMode,
    sensitivityResults, strategies, formatCurrency, setShowAmortizationModal, setShowStrategyComparison,
    setFanSelected, setStrategyTable, setShowHistoricalBacktestModal, setShowActualTrend, activeProfileId,
    onOpenActualsCheckIn,
}) {
    const { history } = activeResults;
    const fanAvailable = !isCompareMode && isSimMode && activeResults?.isMonteCarlo && activeResults.balanceFan?.length > 1;
    const showFan = fanAvailable && fanSelected && !showStrategyComparison;

    const actualsChartSeries = useMemo(() => {
        const hist = activeResults?.history;
        const { entries: profileHistoryEntries, fetchedAt: nowTs } = profileHistoryState;
        if (!Array.isArray(hist) || hist.length === 0 || !Array.isArray(profileHistoryEntries) || profileHistoryEntries.length === 0) {
            return { data: null, count: 0 };
        }
        const curAge = parseFloat(inputs?.currentAge);
        const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;
        const asc = [...profileHistoryEntries]
            .filter((e) => e && Number.isFinite(parseFloat(e.data?.currentSavings)))
            .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

        const series = new Array(hist.length).fill(null);
        let count = 0;
        for (const entry of asc) {
            const bal = Math.round(parseFloat(entry.data.currentSavings));
            const storedAge = parseFloat(entry.data.currentAge);
            const snapAge = Number.isFinite(storedAge)
                ? storedAge
                : (Number.isFinite(curAge) && entry.createdAt && nowTs
                    ? curAge - Math.max(0, (nowTs - entry.createdAt) / MS_PER_YEAR)
                    : NaN);
            if (!Number.isFinite(snapAge)) continue;

            let bestIdx = -1;
            let bestDiff = Infinity;
            for (let i = 0; i < hist.length; i++) {
                const diff = Math.abs((hist[i].age ?? 0) - snapAge);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    bestIdx = i;
                }
            }
            if (bestIdx !== -1 && bestDiff <= 0.75) {
                if (series[bestIdx] === null) count += 1;
                series[bestIdx] = bal;
            }
        }
        return count > 0 ? { data: series, count } : { data: null, count: 0 };
    }, [activeResults?.history, profileHistoryState, inputs?.currentAge]);

    const actualTrendMeta = useMemo(() => {
        const { entries, fetchedAt } = profileHistoryState;
        if (!Array.isArray(entries) || entries.length < 2) return null;
        const summary = summarizePlanVsActual(entries, inputs, fetchedAt || undefined);
        if (!summary?.hasData || summary.annualizedActualPct == null || !(summary.monthsTracked >= 1)) return null;
        const rawRate = summary.annualizedActualPct;
        const clampedRate = Math.round(Math.max(0, Math.min(12, rawRate)) * 10) / 10;
        return {
            rawRate,
            clampedRate,
            wasClamped: Math.abs(rawRate - clampedRate) >= 0.05,
            monthsTracked: summary.monthsTracked,
            shortWindow: summary.monthsTracked < 6,
        };
    }, [profileHistoryState, inputs]);

    const actualTrendProjection = useMemo(() => {
        if (!showActualTrend || !actualTrendMeta || !analysisInputs || isCompareMode) return null;
        try {
            const trendInputs = {
                ...analysisInputs,
                variableRatesEnabled: false,
                scenarioEnabled: false,
                annualReturnRate: actualTrendMeta.clampedRate,
                ...(analysisInputs.enableBuckets ? { bucketSurplusRate: actualTrendMeta.clampedRate } : {}),
            };
            const raw = calculateRetirementProjection(trendInputs);
            return purchasingPowerView ? toPurchasingPower(raw, trendInputs) : raw;
        } catch {
            return null;
        }
    }, [showActualTrend, actualTrendMeta, analysisInputs, isCompareMode, purchasingPowerView]);

    // Memoized Chart Data for performance
    const chartData = useMemo(() => {
        try {
            return {
                labels: activeResults?.history?.map(h => `${language === 'he' ? 'גיל' : 'Age'} ${Math.floor(h.age)}`) || [],
                datasets: [
                    // In compare mode, use orderedColumns for datasets
                    ...(isCompareMode ? orderedColumns.map((col, i) => ({
                        label: col.name,
                        data: col.data?.history?.map(h => h.balance) || [],
                        borderColor: col.color,
                        borderWidth: i === 0 ? 2.5 : 2,
                        borderDash: col.type !== 'math' ? [2, 2] : undefined,
                        backgroundColor: i === 0 ? makeAreaGradient('rgba(96, 165, 250, 0.25)', 'rgba(96, 165, 250, 0.0)') : 'transparent',
                        fill: i === 0,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHoverBackgroundColor: isLight ? '#ffffff' : '#0f172a',
                        pointHoverBorderWidth: 2.5,
                        pointHoverBorderColor: col.color,
                        pointHitRadius: 10,
                        clip: 10,
                    })) : [{
                        // Non-compare mode: single line
                        label: t('wealthProjection'),
                        data: activeResults?.history?.map(h => h.balance) || [],
                        borderColor: isAiMode ? '#a78bfa' : (isSimMode ? '#f472b6' : '#60a5fa'),
                        borderWidth: 2.5,
                        backgroundColor: isAiMode
                            ? makeAreaGradient('rgba(167, 139, 250, 0.28)', 'rgba(167, 139, 250, 0.0)')
                            : (isSimMode
                                ? makeAreaGradient('rgba(244, 114, 182, 0.28)', 'rgba(244, 114, 182, 0.0)')
                                : makeAreaGradient('rgba(96, 165, 250, 0.28)', 'rgba(96, 165, 250, 0.0)')),
                        fill: true,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHoverBackgroundColor: isLight ? '#ffffff' : '#0f172a',
                        pointHoverBorderWidth: 2.5,
                        pointHoverBorderColor: isLight
                            ? (isAiMode ? '#7c3aed' : (isSimMode ? '#db2777' : '#2563eb'))
                            : (isAiMode ? '#c4b5fd' : (isSimMode ? '#f9a8d4' : '#93c5fd')),
                        pointHitRadius: 10,
                        clip: 10,
                    }]),

                    // Sensitivity Datasets
                    ...(sensitivityResults?.minus?.history && sensitivityResults?.plus?.history ? [
                        {
                            label: `${sensitivityResults.baseName} (${sensitivityResults.minusLabel})`,
                            data: sensitivityResults.minus.history.map(h => h.balance),
                            borderColor: sensitivityResults.color,
                            borderDash: [5, 5],
                            backgroundColor: 'transparent',
                            fill: false,
                            tension: 0.4,
                            pointRadius: 0,
                            pointHitRadius: 10,
                            borderWidth: 1
                        },
                        {
                            label: `${sensitivityResults.baseName} (${sensitivityResults.plusLabel})`,
                            data: sensitivityResults.plus.history.map(h => h.balance),
                            borderColor: sensitivityResults.color,
                            borderDash: [10, 5],
                            backgroundColor: 'transparent',
                            fill: false,
                            tension: 0.4,
                            pointRadius: 0,
                            pointHitRadius: 10,
                            borderWidth: 1
                        }
                    ] : []),

                    {
                        label: t('accumulatedWithdrawals'),
                        data: activeResults?.history?.map(h => h.accumulatedWithdrawals) || [],
                        borderColor: '#facc15',
                        borderWidth: 2,
                        backgroundColor: makeAreaGradient('rgba(250, 204, 21, 0.18)', 'rgba(250, 204, 21, 0.0)'),
                        fill: true,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHoverBackgroundColor: isLight ? '#ffffff' : '#0f172a',
                        pointHoverBorderWidth: 2.5,
                        pointHoverBorderColor: isLight ? '#d97706' : '#fb923c',
                        pointHitRadius: 10,
                        clip: 10,
                    },
                    ...(!isCompareMode && actualTrendProjection?.history ? [{
                        label: language === 'he'
                            ? `מגמה בפועל (${actualTrendMeta?.clampedRate}%/שנה)`
                            : `Actual trend (${actualTrendMeta?.clampedRate}%/yr)`,
                        data: actualTrendProjection.history.map((h) => h.balance),
                        borderColor: '#10b981',
                        backgroundColor: 'transparent',
                        borderWidth: 2,
                        borderDash: [6, 4],
                        fill: false,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHitRadius: 10,
                        clip: 10,
                    }] : []),
                    ...(!isCompareMode && actualsChartSeries.data ? [{
                        label: language === 'he' ? 'בפועל (תיעוד)' : 'Actual (Check-ins)',
                        data: actualsChartSeries.data,
                        borderColor: '#10b981',
                        backgroundColor: '#10b981',
                        borderWidth: 2,
                        borderDash: [3, 3],
                        fill: false,
                        spanGaps: true,
                        pointRadius: 5,
                        pointHoverRadius: 7,
                        pointStyle: 'rectRot',
                        pointBorderColor: isLight ? '#ffffff' : '#0f172a',
                        pointBorderWidth: 1.5,
                        pointHitRadius: 12,
                    }] : [])
                ]
            };
        } catch {
            // Silently handle expected errors during profile loading
            return { labels: [], datasets: [] };
        }
    }, [activeResults?.history, isCompareMode, isAiMode, isSimMode, orderedColumns, sensitivityResults, actualsChartSeries.data, actualTrendProjection?.history, actualTrendMeta?.clampedRate, t, isLight, language]);

    const deferredStrategyInputs = useDeferredValue(showStrategyComparison ? analysisInputs : null);
    const strategyComparisonData = useMemo(() => {
        if (!deferredStrategyInputs) return null;
        const series = strategies.map(({ key, label, color }) => {
            try {
                const res = calculateRetirementProjection({ ...deferredStrategyInputs, withdrawalStrategy: key }, null, { skipRequiredCapitalSearch: true });
                return { label, color, history: res.history };
            } catch { return null; }
        }).filter(Boolean);
        return strategyChart(series, language);
    }, [deferredStrategyInputs, strategies, language]);

    const retirementMarkerIndex = useMemo(() => {
        const hist = activeResults?.history;
        const retAge = parseFloat(inputs?.retirementStartAge);
        if (!Array.isArray(hist) || hist.length < 2 || !Number.isFinite(retAge)) return null;
        if (retAge <= hist[0].age || retAge >= hist[hist.length - 1].age) return null;
        for (let i = 0; i < hist.length - 1; i++) {
            const a0 = hist[i].age;
            const a1 = hist[i + 1].age;
            if (retAge >= a0 && retAge <= a1) {
                return a1 === a0 ? i : i + (retAge - a0) / (a1 - a0);
            }
        }
        return null;
    }, [activeResults?.history, inputs?.retirementStartAge]);

    const options = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: {
                display: false
            },
            datalabels: {
                display: false
            },
            retirementMarker: {
                index: showStrategyComparison ? null : retirementMarkerIndex,
                label: inputs?.retirementStartAge != null
                    ? (language === 'he' ? `פרישה · ${inputs.retirementStartAge}` : `Retire · ${inputs.retirementStartAge}`)
                    : '',
                isLight
            },
            tooltip: {
                mode: 'index',
                intersect: false,
                rtl: language === 'he',
                textDirection: language === 'he' ? 'rtl' : 'ltr',
                backgroundColor: isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(15, 23, 42, 0.94)',
                titleColor: isLight ? '#0f172a' : '#f8fafc',
                bodyColor: isLight ? '#334155' : '#cbd5e1',
                borderColor: isLight ? 'rgba(148, 163, 184, 0.45)' : 'rgba(255, 255, 255, 0.16)',
                borderWidth: 1,
                cornerRadius: 10,
                padding: 10,
                boxPadding: 5,
                usePointStyle: true,
                titleFont: { size: 12, weight: '700' },
                bodyFont: { size: 11, weight: '500' },
                callbacks: {
                    label: (context) => {
                        let label = context.dataset.label || '';
                        if (label) {
                            label += ': ';
                        }
                        if (context.parsed.y !== null) {
                            label += formatCurrency(context.parsed.y);
                        }
                        return label;
                    },
                    afterBody: (items) => {
                        if (showStrategyComparison || !items?.length) return '';
                        const idx = items[0].dataIndex;
                        const hist = activeResults?.history;
                        const entry = Array.isArray(hist) ? hist[idx] : null;
                        if (!entry || entry.phase !== 'decumulation') return '';
                        const yearlyGross = entry.yearlyGrossWithdrawal ?? entry.withdrawal ?? 0;
                        const startOfYearBal = (idx > 0 ? hist[idx - 1]?.balance : null) ?? activeResults?.balanceAtRetirement ?? 0;
                        if (yearlyGross <= 0 || startOfYearBal <= 0) return '';
                        const yearRatePct = (yearlyGross / startOfYearBal) * 100;
                        return language === 'he'
                            ? `שיעור משיכה שנתי: ${yearRatePct.toFixed(2)}%`
                            : `Annual withdrawal rate: ${yearRatePct.toFixed(2)}%`;
                    }
                }
            }
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#475569' : '#9ca3af', maxTicksLimit: 8 }
            },
            y: {
                grid: { color: isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.1)' },
                ticks: {
                    color: isLight ? '#475569' : '#9ca3af',
                    callback: (val) => {
                        const abs = Math.abs(val);
                        const sign = val < 0 ? '-' : '';
                        if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}M`;
                        if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}K`;
                        return `${sign}${Math.round(abs)}`;
                    }
                }
            }
        },
        interaction: {
            mode: 'nearest',
            axis: 'x',
            intersect: false
        }
    }), [formatCurrency, isLight, language, retirementMarkerIndex, showStrategyComparison, inputs?.retirementStartAge, activeResults?.history, activeResults?.balanceAtRetirement]);

    return (
        <div className={`backdrop-blur-md border rounded-2xl p-4 shadow-xl ${isLight ? 'bg-white border-slate-300 shadow-md' : 'bg-white/10 border-white/40'}`}>
            {/* Chart Title with Custom Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <h3 className={`text-lg font-semibold whitespace-nowrap shrink-0 ${isLight ? 'text-slate-900' : 'text-white'}`}>{t('wealthProjection')}</h3>
                    {/* Year-by-Year Progress Button */}
                    {!isCompareMode && !showStrategyComparison && history && (
                        <AmortizationTableButton
                            onClick={() => setShowAmortizationModal(true)}
                            t={t}
                        />
                    )}
                    {fanAvailable && (
                        <button type="button" aria-pressed={showFan}
                            title={language === 'he' ? 'האחוזונים מחושבים בנפרד בכל גיל מכל התרחישים. עברו על הגרף להצגת היתרות ושיעור התרחישים שהגיעו לאפס.' : 'Percentiles are calculated independently at each age across all runs. Hover for balances and the share that hit zero.'}
                            onClick={() => { setShowStrategyComparison(false); setFanSelected(!showFan); }}
                            className={`px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap transition-colors border ${showFan
                                ? (isLight ? 'bg-blue-100 border-blue-300 text-blue-800' : 'bg-blue-500/25 border-blue-400/60 text-blue-200')
                                : (isLight ? 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-blue-50' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-blue-500/15')}`}
                        >
                            {language === 'he' ? 'טווחי יתרה בפרישה' : 'Retirement ranges'}
                        </button>
                    )}
                    {/* Strategy Comparison Toggle */}
                    <button
                        type="button" aria-pressed={showStrategyComparison}
                        onClick={() => { setFanSelected(false); setShowStrategyComparison(v => !v); }}
                        className={`px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap shrink-0 transition-all border ${showStrategyComparison
                            ? (isLight ? 'bg-indigo-100 border-indigo-300 text-indigo-700' : 'bg-indigo-500/30 border-indigo-400/50 text-indigo-300')
                            : (isLight ? 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200' : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10')
                        }`}
                    >
                        {language === 'he' ? 'השוואת אסטרטגיות' : 'Compare strategies'}
                    </button>
                    {showStrategyComparison && (
                        <button type="button" onClick={() => setStrategyTable(true)}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1 border text-[10px] font-medium whitespace-nowrap ${isLight
                                ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                                : 'bg-blue-500/15 border-blue-400/40 text-blue-200 hover:bg-blue-500/25'}`}>
                            <Table2 size={13} />{language === 'he' ? 'השוואת סיכויים' : 'Compare probabilities'}
                        </button>
                    )}
                    {!isCompareMode && (
                        <HistoricalBacktestButton
                            onClick={() => setShowHistoricalBacktestModal(true)}
                            language={language}
                        />
                    )}
                    {!isCompareMode && actualTrendMeta && !showStrategyComparison && !showFan && (
                        <button
                            type="button"
                            onClick={() => setShowActualTrend((v) => !v)}
                            title={language === 'he'
                                ? `תחזית לפי קצב התשואה בפועל מהיסטוריית השינויים (${actualTrendMeta.rawRate}%/שנה על פני ${actualTrendMeta.monthsTracked} חודשים${actualTrendMeta.wasClamped ? `, הוגבל ל-${actualTrendMeta.clampedRate}% לשפיות` : ''}${actualTrendMeta.shortWindow ? ' · תקופת מעקב קצרה' : ''})`
                                : `Projection at your actual annualized return from history (${actualTrendMeta.rawRate}%/yr over ${actualTrendMeta.monthsTracked}m${actualTrendMeta.wasClamped ? `, capped at ${actualTrendMeta.clampedRate}%` : ''}${actualTrendMeta.shortWindow ? ' · short window' : ''})`}
                            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap shrink-0 transition-all border ${
                                showActualTrend
                                    ? (isLight ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-emerald-500/30 border-emerald-400 text-emerald-200')
                                    : (isLight ? 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-emerald-500/15 hover:text-emerald-300')
                            }`}
                        >
                            <TrendingUp size={12} />
                            <span>
                                {language === 'he' ? 'מגמה בפועל' : 'Actual trend'}{' '}
                                <bdi dir="ltr">({actualTrendMeta.clampedRate}%)</bdi>
                            </span>
                        </button>
                    )}
                    {!isCompareMode && activeProfileId && onOpenActualsCheckIn && (
                        <button
                            type="button"
                            onClick={onOpenActualsCheckIn}
                            title={language === 'he' ? 'הוסף נקודת תיעוד בהיסטוריית השינויים להצגה על הגרף' : 'Add a snapshot in Change History to plot on chart'}
                            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap shrink-0 transition-all border ${
                                isLight
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                    : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25'
                            }`}
                        >
                            <BookmarkCheck size={12} />
                            <span>{language === 'he' ? 'תעד מצב' : 'Check-in'}</span>
                        </button>
                    )}
                </div>
                {showFan ? <BalanceFanLegend isLight={isLight} language={language} /> : showStrategyComparison ? (
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {strategies.map(({ key, label, color }) => (
                            <div key={key} className="flex items-center gap-1">
                                <span className="w-3 h-0.5 inline-block rounded" style={{ backgroundColor: color, display: 'inline-block', height: 2, width: 12 }}></span>
                                <span className={`text-[10px] ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{label}</span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="flex gap-6">
                        <div className="flex items-center gap-1.5">
                            <span className={`w-3 h-3 inline-block ${isAiMode ? 'bg-[#a78bfa]' : (isSimMode ? 'bg-[#f472b6]' : 'bg-[#60a5fa]')}`}></span>
                            <span className={`text-sm ${isLight ? 'text-slate-700' : 'text-white'}`}>{t('wealthProjection')}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <span className="w-3 h-3 bg-[#facc15] inline-block"></span>
                            <span className={`text-sm ${isLight ? 'text-slate-700' : 'text-white'}`}>{t('accumulatedWithdrawals')}</span>
                        </div>
                        {!isCompareMode && actualTrendProjection && actualTrendMeta && (
                            <div className="flex items-center gap-1.5">
                                <span className="w-3.5 h-0.5 inline-block border-t-2 border-dashed border-emerald-500"></span>
                                <span className={`text-sm ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                    {language === 'he' ? 'מגמה בפועל' : 'Actual trend'}{' '}
                                    <bdi dir="ltr">({actualTrendMeta.clampedRate}%)</bdi>
                                </span>
                            </div>
                        )}
                        {!isCompareMode && actualsChartSeries.count > 0 && (
                            <div className="flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 bg-emerald-500 inline-block rotate-45"></span>
                                <span className={`text-sm ${isLight ? 'text-slate-700' : 'text-white'}`}>
                                    {language === 'he' ? 'בפועל' : 'Actual'}
                                </span>
                            </div>
                        )}
                    </div>
                )}
            </div>
            <div className="h-52">
                {showFan ? <BalanceFanChart rows={activeResults.balanceFan} isLight={isLight} language={language} formatCurrency={formatCurrency} /> : <Line
                    data={showStrategyComparison && strategyComparisonData ? strategyComparisonData : chartData}
                    options={options}
                    plugins={[retirementMarkerPlugin]}
                />}
            </div>
        </div>
    );
}
