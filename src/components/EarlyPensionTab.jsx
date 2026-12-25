import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, Chart as ReactChart, Scatter } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    PointElement,
    LineElement,
    Filler,
    Tooltip,
    Legend,
} from 'chart.js';
import { Landmark, Sparkles, Info, TrendingUp, X, ChevronDown, ChevronUp, Grid3x3, BarChart3, LineChart } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getUserSettings, setUserSettings } from '../utils/db';
import { ValueViewToggle } from './common/ValueViewToggle';
import { useDisplayPref } from '../utils/displayPrefs';
import { canShowPurchasingPower } from '../utils/valueView';
import { planReturnText } from '../utils/postPlanGrowth';
import {
    buildEarlyPensionMatrix,
    getEligibleEarlyPensionSources,
    runEarlyPensionAnalysis,
} from '../utils/earlyPensionAnalysis';

ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler, Tooltip, Legend);

const TARGET_AGES = [85, 90, 95];
const EARLY_PENSION_PREFS_KEY = 'rc.earlyPensionPrefs';

function loadEarlyPensionPrefs() {
    try {
        const raw = localStorage.getItem(EARLY_PENSION_PREFS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}
const SOURCE_FRACTION_OPTIONS = [
    { val: 0, labelHe: 'לא', labelEn: 'Off' },
    { val: 0.25, labelHe: '25%', labelEn: '25%' },
    { val: 0.5, labelHe: '50%', labelEn: '50%' },
    { val: 0.75, labelHe: '75%', labelEn: '75%' },
    { val: 1, labelHe: '100%', labelEn: '100%' },
];

function fmtShort(val, isHe) {
    const n = Number(val) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    const sym = isHe ? '₪' : '$';
    if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
    return `${sign}${sym}${Math.round(abs).toLocaleString()}`;
}

function fmtSignedShort(val, isHe) {
    const n = Math.round(Number(val) || 0);
    if (n === 0) return '0';
    return `${n > 0 ? '+' : ''}${fmtShort(n, isHe)}`;
}

export default function EarlyPensionTab({ inputs, isLight, isHe, formatCurrency }) {
    const { currentUser } = useAuth() || {};
    const uid = currentUser?.uid || null;
    const cloudHydratedRef = useRef(false);
    const eligibleSources = useMemo(() => getEligibleEarlyPensionSources(inputs), [inputs]);
    const hasCustomPensionEarly = useMemo(
        () => eligibleSources.some((s) => s.configuredStartAge < s.baseStartAge),
        [eligibleSources]
    );
    const pensionConfiguredFractions = useMemo(() => (
        Object.fromEntries(eligibleSources.map((s) => {
            if (s.configuredStartAge < s.baseStartAge) {
                return [s.id, s.configuredEarlyFraction];
            }
            return [s.id, hasCustomPensionEarly ? 0 : 1];
        }))
    ), [eligibleSources, hasCustomPensionEarly]);
    const pensionConfigSig = useMemo(() => (
        eligibleSources.map((s) => `${s.id}:${s.configuredStartAge}:${s.configuredEarlyFraction}:${s.configuredDeferredStartAge}`).join('|')
    ), [eligibleSources]);

    const [initialPrefs] = useState(() => loadEarlyPensionPrefs());
    const prefsMatchCurrentPension = initialPrefs?.pensionConfigSig === pensionConfigSig;
    const [sourceFractions, setSourceFractions] = useState(() => {
        if (prefsMatchCurrentPension && initialPrefs?.sourceFractions && typeof initialPrefs.sourceFractions === 'object') {
            return Object.fromEntries(eligibleSources.map((s) => {
                const v = Number(initialPrefs.sourceFractions[s.id]);
                return [s.id, Number.isFinite(v) && v >= 0 && v <= 1 ? v : (pensionConfiguredFractions[s.id] ?? 1)];
            }));
        }
        return pensionConfiguredFractions;
    });
    const [matchSpending, setMatchSpending] = useState(() => (
        prefsMatchCurrentPension ? Boolean(initialPrefs?.matchSpending) : false
    ));
    const [targetAt67Enabled, setTargetAt67Enabled] = useState(() => (
        prefsMatchCurrentPension ? Boolean(initialPrefs?.targetAt67Enabled) : false
    ));
    const [targetPensionAt67Input, setTargetPensionAt67Input] = useState(() => {
        const v = Number(initialPrefs?.targetPensionAt67);
        return Number.isFinite(v) && v > 0 ? String(Math.round(v)) : '';
    });
    const [debouncedTargetAt67Input, setDebouncedTargetAt67Input] = useState(targetPensionAt67Input);

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedTargetAt67Input(targetPensionAt67Input);
        }, 250);
        return () => clearTimeout(timer);
    }, [targetPensionAt67Input]);
    const [targetWealthAge, setTargetWealthAge] = useState(() => (
        TARGET_AGES.includes(initialPrefs?.targetWealthAge) ? initialPrefs.targetWealthAge : 90
    ));
    const [chartMetric, setChartMetric] = useState(() => (
        initialPrefs?.chartMetric === 'income' ? 'income' : 'netWorth'
    )); // 'netWorth' | 'income'
    const [visualMode, setVisualMode] = useState('bar'); // 'bar' | 'heatmap' | 'frontier'
    const [frontierYAxis, setFrontierYAxis] = useState('netWorth'); // 'netWorth' | 'portfolio70'
    const [highlightedAge, setHighlightedAge] = useState(() => (
        Number.isFinite(initialPrefs?.highlightedAge) ? initialPrefs.highlightedAge : null
    ));
    const [showAllPathYears, setShowAllPathYears] = useState(() => Boolean(initialPrefs?.showAllPathYears));
    const pathSectionRef = useRef(null);
    const [valueView] = useDisplayPref('valueView');
    const purchasingPowerView = valueView === 'today' && canShowPurchasingPower(inputs);

    useEffect(() => {
        if (!uid || cloudHydratedRef.current) return;
        cloudHydratedRef.current = true;
        getUserSettings(uid)
            .then((settings) => {
                const saved = settings?.earlyPensionPrefs;
                if (!saved || typeof saved !== 'object') return;
                if (saved.pensionConfigSig === pensionConfigSig) {
                    if (saved.sourceFractions && typeof saved.sourceFractions === 'object') {
                        setSourceFractions((prev) => {
                            const next = { ...prev };
                            for (const s of eligibleSources) {
                                const v = Number(saved.sourceFractions[s.id]);
                                if (Number.isFinite(v) && v >= 0 && v <= 1) next[s.id] = v;
                            }
                            return next;
                        });
                    }
                    if (typeof saved.matchSpending === 'boolean') setMatchSpending(saved.matchSpending);
                    if (typeof saved.targetAt67Enabled === 'boolean') setTargetAt67Enabled(saved.targetAt67Enabled);
                    if (Number.isFinite(Number(saved.targetPensionAt67)) && Number(saved.targetPensionAt67) > 0) {
                        const sVal = String(Math.round(Number(saved.targetPensionAt67)));
                        setTargetPensionAt67Input(sVal);
                        setDebouncedTargetAt67Input(sVal);
                    }
                }
                if (TARGET_AGES.includes(saved.targetWealthAge)) setTargetWealthAge(saved.targetWealthAge);
                if (saved.chartMetric === 'income' || saved.chartMetric === 'netWorth') setChartMetric(saved.chartMetric);
                if (saved.highlightedAge === null || Number.isFinite(saved.highlightedAge)) setHighlightedAge(saved.highlightedAge);
                if (typeof saved.showAllPathYears === 'boolean') setShowAllPathYears(saved.showAllPathYears);
            })
            .catch(() => { cloudHydratedRef.current = false; });
    }, [uid, eligibleSources, pensionConfigSig]);

    useEffect(() => {
        const parsedT67 = parseFloat(debouncedTargetAt67Input);
        const payload = {
            pensionConfigSig,
            sourceFractions,
            matchSpending,
            targetAt67Enabled,
            targetPensionAt67: Number.isFinite(parsedT67) && parsedT67 > 0 ? Math.round(parsedT67) : null,
            targetWealthAge,
            chartMetric,
            highlightedAge,
            showAllPathYears,
        };
        try {
            localStorage.setItem(EARLY_PENSION_PREFS_KEY, JSON.stringify(payload));
        } catch { /* storage unavailable */ }
        if (uid && cloudHydratedRef.current) {
            setUserSettings(uid, { earlyPensionPrefs: payload }).catch(() => {});
        }
    }, [uid, pensionConfigSig, sourceFractions, matchSpending, targetAt67Enabled, debouncedTargetAt67Input, targetWealthAge, chartMetric, highlightedAge, showAllPathYears]);

    const openPathForAge = (age) => {
        setHighlightedAge((prev) => {
            const next = prev === age ? null : age;
            if (next != null) {
                requestAnimationFrame(() => {
                    pathSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                });
            }
            return next;
        });
    };

    const effectiveFractions = useMemo(() => {
        const map = {};
        let anyPositive = false;
        for (const s of eligibleSources) {
            const v = sourceFractions[s.id];
            const clean = Number.isFinite(v) ? v : 1;
            map[s.id] = clean;
            if (clean > 0) anyPositive = true;
        }
        if (!anyPositive) {
            for (const s of eligibleSources) map[s.id] = 1;
        }
        return map;
    }, [eligibleSources, sourceFractions]);

    const setSourceFraction = (id, nextVal) => {
        setMatchSpending(false);
        setTargetAt67Enabled(false);
        setSourceFractions((prev) => {
            const updated = { ...effectiveFractions, ...prev, [id]: nextVal };
            const anyPositive = eligibleSources.some((s) => (updated[s.id] ?? 0) > 0);
            if (!anyPositive) return prev; // Keep at least one source active
            return updated;
        });
    };

    const parsedTargetAt67 = useMemo(() => {
        const n = parseFloat(debouncedTargetAt67Input);
        return Number.isFinite(n) && n > 0 ? n : 0;
    }, [debouncedTargetAt67Input]);

    const activeClaimMode = (targetAt67Enabled && parsedTargetAt67 > 0)
        ? 'targetAt67'
        : (matchSpending ? 'target' : 'custom');

    const analysis = useMemo(
        () => runEarlyPensionAnalysis(inputs, {
            sourceFractions: effectiveFractions,
            targetWealthAge,
            purchasingPower: purchasingPowerView,
            claimMode: activeClaimMode,
            targetPensionAt67: parsedTargetAt67,
        }),
        [inputs, effectiveFractions, targetWealthAge, purchasingPowerView, activeClaimMode, parsedTargetAt67]
    );

    // Lazy-computed 2D matrix (tier × claimAge) — only runs when Heatmap or Efficient Frontier view is open!
    const matrix = useMemo(() => {
        if (visualMode === 'bar') return null;
        return buildEarlyPensionMatrix(inputs, {
            targetWealthAge,
            purchasingPower: purchasingPowerView,
        });
    }, [visualMode, inputs, targetWealthAge, purchasingPowerView]);

    const frontierChartData = useMemo(() => {
        if (visualMode !== 'frontier' || !matrix?.hasEligibleSources || !matrix.ages.length) return null;
        // Pick up to 4 well-spaced early ages (e.g. 60, 62, 64, 66) so curves stay clean and readable
        const agesToPlot = matrix.ages.length <= 4
            ? matrix.ages
            : matrix.ages.filter((a, idx) => idx === 0 || idx === matrix.ages.length - 1 || idx % 2 === 0);
        const palette = ['#10b981', '#38bdf8', '#a78bfa', '#f59e0b', '#fb7185'];
        const datasets = agesToPlot.map((age, idx) => {
            const ageIdx = matrix.ages.indexOf(age);
            const pts = matrix.tiers
                .map((tier) => tier.cells[ageIdx])
                .filter(Boolean)
                .map((cell) => ({
                    x: cell.netPensionAtOfficial,
                    y: frontierYAxis === 'portfolio70' ? cell.portfolioAtHorizon : cell.netWorthAtTarget,
                    meta: cell,
                }))
                .sort((a, b) => a.x - b.x);
            const color = palette[idx % palette.length];
            return {
                label: isHe ? `התחלה בגיל ${age}` : `Start at ${age}`,
                data: pts,
                showLine: true,
                borderColor: color,
                backgroundColor: color,
                borderWidth: idx === 0 ? 2.5 : 1.75,
                pointRadius: idx === 0 ? 5 : 4,
                pointHoverRadius: 7,
                tension: 0.2,
            };
        });
        if (matrix.baseline) {
            datasets.push({
                label: isHe ? `המתנה ל־${matrix.officialAge} (בסיס)` : `Wait to ${matrix.officialAge} (Base)`,
                data: [{
                    x: matrix.baseline.netPensionAtOfficial,
                    y: frontierYAxis === 'portfolio70' ? matrix.baseline.portfolioAtHorizon : matrix.baseline.netWorthAtTarget,
                    meta: {
                        isBaseline: true,
                        claimAge: matrix.officialAge,
                        netPensionAtOfficial: matrix.baseline.netPensionAtOfficial,
                        netWorthAtTarget: matrix.baseline.netWorthAtTarget,
                        portfolioAtHorizon: matrix.baseline.portfolioAtHorizon,
                        netWorthDeltaAtTarget: 0,
                    },
                }],
                showLine: false,
                pointStyle: 'rectRot',
                pointRadius: 8,
                pointHoverRadius: 10,
                borderColor: '#f59e0b',
                backgroundColor: '#f59e0b',
            });
        }
        return { datasets };
    }, [visualMode, matrix, frontierYAxis, isHe]);

    const frontierChartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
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
                backgroundColor: 'rgba(15, 23, 42, 0.96)',
                titleColor: '#f8fafc',
                bodyColor: '#e2e8f0',
                padding: 10,
                callbacks: {
                    title: (items) => {
                        const meta = items?.[0]?.raw?.meta;
                        if (!meta) return '';
                        if (meta.isBaseline) return isHe ? `המתנה לגיל ${meta.claimAge} (בסיס)` : `Wait to ${meta.claimAge} (Base)`;
                        return isHe
                            ? `גיל ${meta.claimAge} · ${meta.tierLabelHe}`
                            : `Age ${meta.claimAge} · ${meta.tierLabelEn}`;
                    },
                    label: (ctx) => {
                        const meta = ctx.raw?.meta;
                        if (!meta) return '';
                        const lines = [
                            `${isHe ? `קצבה נטו ב־${analysis?.officialAge ?? 67}: ` : `Net pension at ${analysis?.officialAge ?? 67}: `}${formatCurrency(meta.netPensionAtOfficial)}/ח׳`,
                        ];
                        if (!meta.isBaseline && meta.netPensionAtClaim > 0) {
                            lines.push(`${isHe ? `קצבה בהתחלה (גיל ${meta.claimAge}): ` : `At start (${meta.claimAge}): `}${formatCurrency(meta.netPensionAtClaim)}/ח׳`);
                        }
                        lines.push(`${isHe ? `עושר בגיל ${targetWealthAge}: ` : `Wealth at ${targetWealthAge}: `}${fmtShort(meta.netWorthAtTarget, isHe)}${!meta.isBaseline ? ` (${fmtSignedShort(meta.netWorthDeltaAtTarget, isHe)})` : ''}`);
                        lines.push(`${isHe ? 'תיק בגיל 70: ' : 'Portfolio at 70: '}${fmtShort(meta.portfolioAtHorizon, isHe)}`);
                        return lines;
                    },
                },
            },
        },
        scales: {
            x: {
                type: 'linear',
                title: {
                    display: true,
                    text: isHe ? `קצבה חודשית נטו בגיל ${analysis?.officialAge ?? 67}` : `Net Monthly Pension at ${analysis?.officialAge ?? 67}`,
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 11, weight: '600' },
                },
                grid: { color: isLight ? 'rgba(148,163,184,0.2)' : 'rgba(255,255,255,0.07)' },
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => fmtShort(v, isHe),
                },
            },
            y: {
                type: 'linear',
                title: {
                    display: true,
                    text: frontierYAxis === 'portfolio70'
                        ? (isHe ? 'תיק השקעות בגיל 70' : 'Portfolio at Age 70')
                        : (isHe ? `עושר בגיל ${targetWealthAge}` : `Wealth at Age ${targetWealthAge}`),
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 11, weight: '600' },
                },
                grid: { color: isLight ? 'rgba(148,163,184,0.2)' : 'rgba(255,255,255,0.07)' },
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => fmtShort(v, isHe),
                },
            },
        },
    }), [isLight, isHe, formatCurrency, targetWealthAge, frontierYAxis, analysis]);

    const cardBg = isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.04] border-white/10';
    const muted = isLight ? 'text-slate-500' : 'text-slate-400';
    const strong = isLight ? 'text-slate-900' : 'text-white';

    const chartData = useMemo(() => {
        if (!analysis?.rows?.length) return null;
        const rows = analysis.rows;
        const bestAge = chartMetric === 'netWorth'
            ? analysis.bestByNetWorth?.claimAge
            : analysis.bestByIncome?.claimAge;

        return {
            labels: rows.map((r) => String(r.claimAge)),
            datasets: [
                {
                    label: chartMetric === 'netWorth'
                        ? (isHe ? `עושר כולל בגיל ${targetWealthAge} (הוצאות זהות)` : `Total Net Worth at Age ${targetWealthAge} (Identical Spending)`)
                        : (isHe ? `הכנסה חודשית כוללת מגיל ${analysis.officialAge} (קצבה + ${analysis.postOfficialRatePct}%)` : `Total Monthly Income at ${analysis.officialAge}+ (Pension + ${analysis.postOfficialRatePct}%)`),
                    data: rows.map((r) => (chartMetric === 'netWorth' ? r.netWorthAtTarget : r.totalMonthlyIncomeAtSteady)),
                    backgroundColor: rows.map((r) => {
                        if (r.claimAge === bestAge) return 'rgba(16, 185, 129, 0.85)';
                        if (r.isOfficialAge) return 'rgba(245, 158, 11, 0.85)';
                        if (r.claimAge === highlightedAge) return 'rgba(99, 102, 241, 0.9)';
                        return 'rgba(99, 102, 241, 0.55)';
                    }),
                    borderRadius: 5,
                },
            ],
        };
    }, [analysis, chartMetric, targetWealthAge, highlightedAge, isHe]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_evt, elements) => {
            if (!elements?.length || !analysis?.rows) return;
            const row = analysis.rows[elements[0].index];
            if (row) setHighlightedAge(row.claimAge);
        },
        plugins: {
            legend: { display: false },
            tooltip: {
                backgroundColor: 'rgba(15, 23, 42, 0.95)',
                titleColor: '#f8fafc',
                bodyColor: '#e2e8f0',
                padding: 10,
                callbacks: {
                    title: (items) => {
                        const age = items?.[0]?.label;
                        return isHe ? `התחלת פנסיה בגיל ${age}` : `Claim Pension at Age ${age}`;
                    },
                    label: (ctx) => {
                        const v = ctx.parsed.y;
                        return chartMetric === 'netWorth'
                            ? `${isHe ? `עושר בגיל ${targetWealthAge}: ` : `Wealth at ${targetWealthAge}: `}${fmtShort(v, isHe)}`
                            : `${isHe ? 'הכנסה חודשית: ' : 'Monthly income: '}${formatCurrency(v)}`;
                    },
                },
            },
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#475569' : '#cbd5e1', font: { size: 11, weight: '600' } },
            },
            y: {
                grid: { color: isLight ? 'rgba(148,163,184,0.2)' : 'rgba(255,255,255,0.07)' },
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => fmtShort(v, isHe),
                },
            },
        },
    }), [analysis, chartMetric, targetWealthAge, isLight, isHe, formatCurrency]);

    const bestW = analysis?.bestByNetWorth || null;
    const base = analysis?.baselineRow || null;

    // Selected path row (shown when the user clicks any row or the "Show Optimal Path" button)
    const selectedPathRow = highlightedAge != null
        ? (analysis?.rows?.find((r) => r.claimAge === highlightedAge) || null)
        : null;

    const baselinePathByAge = useMemo(() => {
        const m = new Map();
        for (const p of (base?.yearlyPath || [])) m.set(p.age, p);
        return m;
    }, [base]);

    const selectedPathPoints = useMemo(() => {
        if (!selectedPathRow?.yearlyPath?.length) return [];
        return selectedPathRow.yearlyPath.filter((p) => p.age >= selectedPathRow.claimAge);
    }, [selectedPathRow]);

    const selectedPathChartData = useMemo(() => {
        if (!selectedPathRow || selectedPathPoints.length === 0 || !analysis) return null;
        const labels = selectedPathPoints.map((p) => String(p.age));
        const datasets = [
            {
                type: 'line',
                label: isHe ? `תיק השקעות (התחלה ב־${selectedPathRow.claimAge})` : `Portfolio (Claim at ${selectedPathRow.claimAge})`,
                data: selectedPathPoints.map((p) => p.portfolio),
                yAxisID: 'yPortfolio',
                borderColor: '#10b981',
                backgroundColor: 'rgba(16, 185, 129, 0.14)',
                borderWidth: 2.5,
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: true,
                tension: 0.25,
                order: 1,
            },
            {
                type: 'bar',
                label: isHe ? 'קצבה חודשית נטו' : 'Net Monthly Pension',
                data: selectedPathPoints.map((p) => p.netPensionMonthly),
                yAxisID: 'yPension',
                backgroundColor: selectedPathPoints.map((p) => (
                    p.age < analysis.officialAge ? 'rgba(245, 158, 11, 0.45)' : 'rgba(56, 189, 248, 0.45)'
                )),
                borderColor: selectedPathPoints.map((p) => (
                    p.age < analysis.officialAge ? 'rgba(245, 158, 11, 0.8)' : 'rgba(56, 189, 248, 0.8)'
                )),
                borderWidth: 1,
                borderRadius: 2,
                order: 3,
            },
        ];

        if (!selectedPathRow.isOfficialAge && baselinePathByAge.size > 0) {
            datasets.push({
                type: 'line',
                label: isHe ? `תיק בהמתנה ל־${analysis.officialAge} (בסיס)` : `Portfolio Waiting to ${analysis.officialAge} (Base)`,
                data: selectedPathPoints.map((p) => baselinePathByAge.get(p.age)?.portfolio ?? null),
                yAxisID: 'yPortfolio',
                borderColor: '#f59e0b',
                borderWidth: 1.8,
                borderDash: [5, 4],
                pointRadius: 0,
                pointHoverRadius: 3,
                fill: false,
                tension: 0.25,
                order: 2,
            });
        }

        return { labels, datasets };
    }, [selectedPathRow, selectedPathPoints, baselinePathByAge, analysis, isHe]);

    const selectedPathChartOptions = useMemo(() => ({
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
                backgroundColor: 'rgba(15, 23, 42, 0.95)',
                titleColor: '#f8fafc',
                bodyColor: '#e2e8f0',
                padding: 10,
                callbacks: {
                    title: (items) => (isHe ? `גיל ${items?.[0]?.label}` : `Age ${items?.[0]?.label}`),
                    label: (ctx) => {
                        const v = ctx.parsed.y;
                        if (v == null) return null;
                        if (ctx.dataset.yAxisID === 'yPension') {
                            return `${ctx.dataset.label}: ${formatCurrency(v)}/${isHe ? 'ח׳' : 'mo'}`;
                        }
                        return `${ctx.dataset.label}: ${fmtShort(v, isHe)}`;
                    },
                },
            },
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#475569' : '#94a3b8', font: { size: 10 }, maxRotation: 0, autoSkip: true },
            },
            yPortfolio: {
                type: 'linear',
                position: isHe ? 'right' : 'left',
                grid: { color: isLight ? 'rgba(148,163,184,0.2)' : 'rgba(255,255,255,0.07)' },
                ticks: {
                    color: isLight ? '#047857' : '#34d399',
                    font: { size: 10 },
                    callback: (v) => fmtShort(v, isHe),
                },
            },
            yPension: {
                type: 'linear',
                position: isHe ? 'left' : 'right',
                grid: { drawOnChartArea: false },
                ticks: {
                    color: isLight ? '#0369a1' : '#38bdf8',
                    font: { size: 10 },
                    callback: (v) => fmtShort(v, isHe),
                },
            },
        },
    }), [isLight, isHe, formatCurrency]);

    const displayedPathRows = useMemo(() => {
        if (!selectedPathPoints.length) return [];
        if (showAllPathYears) return selectedPathPoints;
        const milestones = new Set([selectedPathRow?.claimAge, 65, analysis?.officialAge, 70, 75, 80, 85, 90, 95, 100]);
        return selectedPathPoints.filter((p) => milestones.has(p.age) || p.lumpSum > 0);
    }, [selectedPathPoints, showAllPathYears, selectedPathRow, analysis]);

    if (!analysis?.hasEligibleSources || analysis.rows.length === 0) {
        return (
            <div className={`rounded-xl border p-6 text-center ${cardBg}`}>
                <Landmark size={24} className="mx-auto mb-2 text-amber-400" />
                <p className={`text-sm font-semibold ${strong}`}>
                    {isHe ? 'לא נמצאו מקורות פנסיה או ביטוח מנהלים פעילים לבדיקה' : 'No active pension or managers insurance sources found'}
                </p>
                <p className={`mt-1 text-xs ${muted}`}>
                    {isHe
                        ? 'הוסף מקורות קצבה במסך הפנסיה כדי להשוות מתי משתלם להתחיל למשוך קצבה.'
                        : 'Add annuity sources in the Pension screen to compare claiming ages.'}
                </p>
            </div>
        );
    }

    const earlyRows = analysis.rows.filter((r) => r.claimAge < analysis.officialAge);
    const bestEarly = earlyRows.length > 0
        ? earlyRows.reduce((b, r) => (r.netWorthAtTarget > b.netWorthAtTarget ? r : b), earlyRows[0])
        : null;

    const insightText = (() => {
        if (!bestW || !base) return null;
        if (activeClaimMode === 'targetAt67') {
            if (!analysis.targetAt67Feasible) {
                return isHe
                    ? `יעד הקצבה שבחרת (${formatCurrency(parsedTargetAt67)}/ח׳) גבוה מהקצבה המרבית בגיל ${base.claimAge} (${formatCurrency(base.netPensionAtOfficial)}/ח׳). כדי להגיע אליו יש להמתין לגיל ${base.claimAge} או לדחות מעבר אליו.`
                    : `Your target (${formatCurrency(parsedTargetAt67)}/mo) exceeds the maximum pension at age ${base.claimAge} (${formatCurrency(base.netPensionAtOfficial)}/mo). Wait until ${base.claimAge} or defer further.`;
            }
            const splitParts = (bestW.perSource || [])
                .map((ps) => `${ps.name} ${ps.earlyFractionPct}%`)
                .join(' + ');
            if (bestW.claimAge < base.claimAge) {
                return isHe
                    ? `ליעד קצבה של ${formatCurrency(parsedTargetAt67)}/ח׳ בגיל ${base.claimAge}: הגיל האופטימלי להתחיל הוא ${bestW.claimAge} עם חלוקה של ${splitParts} — משיג ${formatCurrency(bestW.netPensionAtOfficial)}/ח׳ ב־${base.claimAge} (ו־${formatCurrency(bestW.netPensionAtClaim)}/ח׳ ב־${bestW.claimAge}), ושומר עוד ${fmtSignedShort(bestW.portfolioDeltaAtOfficial, true)} בתיק בגיל ${base.claimAge} (${fmtSignedShort(bestW.netWorthDeltaAtTarget, true)} בעושר ב־${targetWealthAge}).`
                    : `For ${formatCurrency(parsedTargetAt67)}/mo at age ${base.claimAge}: optimal start age is ${bestW.claimAge} with ${splitParts} — achieving ${formatCurrency(bestW.netPensionAtOfficial)}/mo at ${base.claimAge} and keeping ${fmtSignedShort(bestW.portfolioDeltaAtOfficial, false)} more invested.`;
            }
            return isHe
                ? `ליעד קצבה של ${formatCurrency(parsedTargetAt67)}/ח׳ בגיל ${base.claimAge}: עדיף להתחיל בגיל ${bestW.claimAge} (${formatCurrency(bestW.netPensionAtOfficial)}/ח׳) ללא הקדמה.`
                : `For ${formatCurrency(parsedTargetAt67)}/mo at age ${base.claimAge}: starting at age ${bestW.claimAge} (${formatCurrency(bestW.netPensionAtOfficial)}/mo) is optimal.`;
        }
        if (bestW.claimAge < base.claimAge) {
            return isHe
                ? `עד גיל ${targetWealthAge}, הקדמת הקצבה לגיל ${bestW.claimAge} מנצחת ב־${fmtSignedShort(bestW.netWorthDeltaAtTarget, true)} — היא שומרת עוד ${fmtSignedShort(bestW.portfolioDeltaAtOfficial, true)} בתיק ההשקעות בגיל ${base.claimAge}, במחיר ירידה קבועה של ${formatCurrency(Math.abs(bestW.pensionDeltaAtSteady))}/ח׳ בקצבה (בסכומי גיל ${analysis.horizonEvalAge}).${bestW.breakEvenAgeVsOfficial ? ` גיל האיזון מול המתנה ל־${base.claimAge} הוא ${bestW.breakEvenAgeVsOfficial}.` : ` ההקדמה נשארת עדיפה גם בגיל 100.`}`
                : `Through age ${targetWealthAge}, claiming early at ${bestW.claimAge} leads by ${fmtSignedShort(bestW.netWorthDeltaAtTarget, false)} — keeping ${fmtSignedShort(bestW.portfolioDeltaAtOfficial, false)} more invested at ${base.claimAge}, at the cost of ${formatCurrency(Math.abs(bestW.pensionDeltaAtSteady))}/mo lower permanent pension (at age ${analysis.horizonEvalAge}).${bestW.breakEvenAgeVsOfficial ? ` Break-even vs waiting to ${base.claimAge} is age ${bestW.breakEvenAgeVsOfficial}.` : ''}`;
        }
        if (bestW.claimAge === base.claimAge) {
            return isHe
                ? `המתנה לגיל הפרישה הרשמי (${base.claimAge}) עדיפה על הקדמה עד גיל ${targetWealthAge}.${bestEarly ? ` הקדמה לגיל ${bestEarly.claimAge} אמנם משאירה עוד ${fmtSignedShort(bestEarly.portfolioDeltaAtOfficial, true)} בתיק בגיל ${base.claimAge}, אבל הפגיעה בקצבה (${fmtSignedShort(bestEarly.pensionDeltaAtSteady, true)}/ח׳ בגיל ${analysis.horizonEvalAge}) והמס לפני 161ד עולים על החיסכון${bestEarly.breakEvenAgeVsOfficial ? ` כבר מגיל ${bestEarly.breakEvenAgeVsOfficial}` : ''}.` : ''}`
                : `Waiting until official retirement age (${base.claimAge}) outperforms early claiming through age ${targetWealthAge}.`;
        }
        return isHe
            ? `דחיית הקצבה לגיל ${bestW.claimAge} מנצחת עד גיל ${targetWealthAge} בפער של ${fmtSignedShort(bestW.netWorthDeltaAtTarget, true)} בזכות מקדם קצבה משופר (${bestW.appliedCoefficient} מול ${base.appliedCoefficient}) ותוספת קצבה קבועה של ${fmtSignedShort(bestW.pensionDeltaAtSteady, true)}/ח׳ (בסכומי גיל ${analysis.horizonEvalAge}).`
            : `Deferring pension to age ${bestW.claimAge} wins through age ${targetWealthAge} by ${fmtSignedShort(bestW.netWorthDeltaAtTarget, false)} thanks to a better annuity factor (${bestW.appliedCoefficient} vs ${base.appliedCoefficient}) and ${fmtSignedShort(bestW.pensionDeltaAtSteady, false)}/mo higher permanent pension (at age ${analysis.horizonEvalAge}).`;
    })();

    const pillBtn = (active) =>
        `px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border ${
            active
                ? (isLight ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-500 text-white border-indigo-400')
                : (isLight ? 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100' : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10')
        }`;

    // Preview row for per-source live amounts in the top control strip:
    // In targetAt67 mode default to the optimal row (`bestW`) so the optimal split is immediately visible!
    const previewRow = (highlightedAge != null
        ? analysis.rows.find((r) => r.claimAge === highlightedAge)
        : null) || (activeClaimMode === 'targetAt67' && bestW ? bestW : analysis.rows[0]);
    const previewBySourceId = new Map((previewRow?.perSource || []).map((p) => [p.id, p]));
    const isAutoMode = matchSpending || activeClaimMode === 'targetAt67';

    return (
        <div className="flex flex-col gap-3">
            {/* Per-Source Independent Early Claiming Controls */}
            <div className={`rounded-xl border p-3 flex flex-col gap-2 ${cardBg}`}>
                <div className="flex flex-col gap-1.5">
                    {eligibleSources.map((src) => {
                        const curFrac = effectiveFractions[src.id] ?? 0;
                        const ps = previewBySourceId.get(src.id);
                        return (
                            <div
                                key={src.id}
                                className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${
                                    curFrac > 0
                                        ? (isLight ? 'bg-white border-emerald-200' : 'bg-black/20 border-emerald-500/25')
                                        : (isLight ? 'bg-slate-100/70 border-slate-200 opacity-75' : 'bg-white/[0.02] border-white/10 opacity-75')
                                }`}
                            >
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                    <span className={`text-xs font-semibold ${strong}`}>{src.name}</span>
                                    <span className={`text-[11px] ${muted}`}>
                                        (<bdi dir="ltr">{isHe ? `גיל ${src.baseStartAge}` : `age ${src.baseStartAge}`}{src.baseCoefficient ? ` · ${isHe ? 'מקדם' : 'c.'} ${src.baseCoefficient}` : ''}</bdi>)
                                    </span>
                                    {src.configuredStartAge < src.baseStartAge && (
                                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}>
                                            {isHe
                                                ? `מוגדר בפנסיה: ${Math.round(src.configuredEarlyFraction * 100)}% ב־${src.configuredStartAge}`
                                                : `Pension: ${Math.round(src.configuredEarlyFraction * 100)}% at ${src.configuredStartAge}`}
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-2 flex-wrap">
                                    <div className="flex items-center gap-1">
                                        {SOURCE_FRACTION_OPTIONS.map((opt) => {
                                            const active = !isAutoMode && Math.abs(curFrac - opt.val) < 0.01;
                                            return (
                                                <button
                                                    key={opt.val}
                                                    type="button"
                                                    onClick={() => setSourceFraction(src.id, opt.val)}
                                                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                                                        active
                                                            ? (opt.val === 0
                                                                ? (isLight ? 'bg-slate-600 text-white border-slate-600' : 'bg-slate-600 text-white border-slate-500')
                                                                : (isLight ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-emerald-500 text-white border-emerald-400'))
                                                            : (isLight ? 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100' : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10')
                                                    }`}
                                                >
                                                    {isHe ? opt.labelHe : opt.labelEn}
                                                </button>
                                            );
                                        })}
                                        {isAutoMode && ps && (
                                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                                ps.earlyFractionPct > 0
                                                    ? (isLight ? 'bg-indigo-100 text-indigo-700 border-indigo-300' : 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40')
                                                    : (isLight ? 'bg-slate-100 text-slate-500 border-slate-200' : 'bg-white/5 text-slate-400 border-white/10')
                                            }`}>
                                                {ps.earlyFractionPct > 0
                                                    ? (activeClaimMode === 'targetAt67'
                                                        ? (previewRow.claimAge === bestW?.claimAge
                                                            ? (isHe ? `אופטימלי (ב־${previewRow.claimAge}): ${ps.earlyFractionPct}%` : `Optimal (${previewRow.claimAge}): ${ps.earlyFractionPct}%`)
                                                            : (isHe ? `בגיל ${previewRow.claimAge}: ${ps.earlyFractionPct}%` : `At ${previewRow.claimAge}: ${ps.earlyFractionPct}%`))
                                                        : (isHe ? `אוטומטי: ${ps.earlyFractionPct}%` : `Auto: ${ps.earlyFractionPct}%`))
                                                    : (isHe ? `0% (נדחה ל־${src.baseStartAge})` : `0% (at ${src.baseStartAge})`)}
                                            </span>
                                        )}
                                    </div>
                                    <span className={`text-xs font-semibold tabular-nums min-w-[96px] text-end ${
                                        ps?.earlyGrossMonthly > 0
                                            ? (isLight ? 'text-emerald-700' : 'text-emerald-300')
                                            : muted
                                    }`}>
                                        {ps?.earlyGrossMonthly > 0
                                            ? (isHe
                                                ? `${formatCurrency(ps.earlyGrossMonthly)}/ח׳ (ב־${previewRow.claimAge})`
                                                : `${formatCurrency(ps.earlyGrossMonthly)}/mo (at ${previewRow.claimAge})`)
                                            : (isHe ? `נשאר לגיל ${src.baseStartAge}` : `Stays at ${src.baseStartAge}`)}
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Secondary Controls Row: Match Spending + ValueView + Target Age + Chart Metric */}
                <div className={`flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                    <div className="flex items-center gap-2 flex-wrap">
                        {hasCustomPensionEarly && (
                            <button
                                type="button"
                                onClick={() => {
                                    setMatchSpending(false);
                                    setTargetAt67Enabled(false);
                                    setSourceFractions(pensionConfiguredFractions);
                                }}
                                className={pillBtn(
                                    !isAutoMode && eligibleSources.every((s) => Math.abs((effectiveFractions[s.id] ?? 0) - (pensionConfiguredFractions[s.id] ?? 0)) < 0.01)
                                )}
                                title={isHe ? 'טען את אחוזי ההקדמה שהגדרת במסך הפנסיה' : 'Load early claiming fractions configured in the Pension screen'}
                            >
                                {isHe ? 'לפי הגדרות הפנסיה' : 'Use Pension Settings'}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => {
                                setMatchSpending((v) => {
                                    const next = !v;
                                    if (next) setTargetAt67Enabled(false);
                                    return next;
                                });
                            }}
                            className={pillBtn(matchSpending)}
                            title={isHe
                                ? 'מקטין אוטומטית את המקורות הפעילים כך שסה״כ הקצבה המוקדמת תכסה בדיוק את יעד ההוצאה החודשית, ואת השאר משאיר לצבור עד 67'
                                : 'Automatically scales active sources to match target monthly spending, leaving the rest compounding to 67'}
                        >
                            {isHe ? 'התאם אוטומטית ליעד ההוצאה' : 'Auto-Match Spending'}
                        </button>
                        <div className="inline-flex items-center gap-1.5 flex-wrap">
                            <button
                                type="button"
                                onClick={() => {
                                    setTargetAt67Enabled((v) => {
                                        const next = !v;
                                        if (next) {
                                            setMatchSpending(false);
                                            setHighlightedAge(null);
                                            if (!parsedTargetAt67 && analysis?.maxNetAtOfficial > 0) {
                                                const lo = analysis.minNetAtOfficial || 0;
                                                const hi = analysis.maxNetAtOfficial;
                                                const mid = lo > 0 && hi > lo ? (lo + hi) / 2 : hi * 0.85;
                                                const suggested = String(Math.max(1000, Math.round(mid / 500) * 500));
                                                setTargetPensionAt67Input(suggested);
                                                setDebouncedTargetAt67Input(suggested);
                                            }
                                        }
                                        return next;
                                    });
                                }}
                                className={pillBtn(targetAt67Enabled)}
                                title={isHe
                                    ? `קבע יעד קצבה נטו בגיל ${analysis.officialAge} ומצא את הגיל האופטימלי וחלוקת המקורות והאחוזים המיטבית`
                                    : `Set a net monthly pension target at age ${analysis.officialAge} to find the optimal claiming age and source split`}
                            >
                                {isHe ? `יעד קצבה ב־${analysis.officialAge}` : `Target at ${analysis.officialAge}`}
                            </button>
                            {targetAt67Enabled && (
                                <div className="inline-flex items-center gap-1">
                                    <input
                                        type="number"
                                        inputMode="numeric"
                                        min="0"
                                        step="500"
                                        value={targetPensionAt67Input}
                                        onChange={(e) => {
                                            setHighlightedAge(null);
                                            setTargetPensionAt67Input(e.target.value);
                                        }}
                                        onBlur={() => setDebouncedTargetAt67Input(targetPensionAt67Input)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') setDebouncedTargetAt67Input(targetPensionAt67Input);
                                        }}
                                        aria-label={isHe ? `יעד קצבה נטו בגיל ${analysis.officialAge}` : `Net pension target at ${analysis.officialAge}`}
                                        className={`w-24 px-2 py-1 rounded-lg text-xs font-semibold tabular-nums border text-center ${
                                            isLight
                                                ? 'bg-white border-indigo-300 text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500'
                                                : 'bg-slate-900 border-indigo-400/50 text-white focus:outline-none focus:ring-1 focus:ring-indigo-400'
                                        }`}
                                    />
                                    <span className={`text-[11px] ${muted}`}>
                                        {isHe ? '₪/ח׳' : '/mo'}
                                    </span>
                                </div>
                            )}
                        </div>
                        <ValueViewToggle inputs={inputs} language={isHe ? 'he' : 'en'} />
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <div className="flex items-center gap-1">
                            <span className={`text-xs ${muted}`}>{isHe ? 'גיל יעד:' : 'Target age:'}</span>
                            {TARGET_AGES.map((age) => (
                                <button
                                    key={age}
                                    type="button"
                                    onClick={() => setTargetWealthAge(age)}
                                    className={pillBtn(targetWealthAge === age)}
                                >
                                    {age}
                                </button>
                            ))}
                        </div>
                        <div className="flex items-center gap-1">
                            <button type="button" onClick={() => setChartMetric('netWorth')} className={pillBtn(chartMetric === 'netWorth')}>
                                {isHe ? `עושר בגיל ${targetWealthAge}` : `Wealth at ${targetWealthAge}`}
                            </button>
                            <button type="button" onClick={() => setChartMetric('income')} className={pillBtn(chartMetric === 'income')}>
                                {isHe ? `הכנסה חודשית (${analysis.officialAge}+)` : `Monthly Income (${analysis.officialAge}+)`}
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Bottom-line insight + quick button to inspect optimal path */}
            {insightText && (
                <div className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2.5 flex-wrap text-xs leading-relaxed ${
                    isLight ? 'bg-indigo-50/80 border-indigo-200 text-slate-800' : 'bg-indigo-500/10 border-indigo-400/25 text-indigo-100'
                }`}>
                    <div className="flex items-start gap-2.5 flex-1 min-w-[240px]">
                        <Sparkles size={15} className="text-indigo-400 shrink-0 mt-0.5" />
                        <div className="flex flex-col gap-1">
                            <span>{insightText}</span>
                            {analysis.maxNetAtOfficial > 0 && (
                                <span className={`text-[11px] tabular-nums ${isLight ? 'text-slate-600' : 'text-indigo-200/80'}`}>
                                    {isHe
                                        ? `טווח קצבה נטו בגיל ${analysis.officialAge}: מינימום ${formatCurrency(analysis.minNetAtOfficial)}/ח׳ (משיכה מלאה ב־${analysis.rows[0]?.claimAge ?? 60}) · מקסימום ${formatCurrency(analysis.maxNetAtOfficial)}/ח׳ (ללא הקדמה)`
                                        : `Net pension range at ${analysis.officialAge}: min ${formatCurrency(analysis.minNetAtOfficial)}/mo (100% at ${analysis.rows[0]?.claimAge ?? 60}) · max ${formatCurrency(analysis.maxNetAtOfficial)}/mo (no early claim)`}
                                </span>
                            )}
                        </div>
                    </div>
                    {bestW && (
                        <button
                            type="button"
                            onClick={() => openPathForAge(bestW.claimAge)}
                            className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                        >
                            <TrendingUp size={13} />
                            {isHe ? `הצג מסלול מיטבי (גיל ${bestW.claimAge})` : `View Optimal Path (Age ${bestW.claimAge})`}
                        </button>
                    )}
                </div>
            )}

            {/* Chart / Heatmap / Efficient Frontier Card */}
            {chartData && (
                <div className={`rounded-xl border p-3 ${cardBg}`}>
                    {/* Visual Mode Switcher */}
                    <div className="flex items-center justify-between flex-wrap gap-2 mb-2.5">
                        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-white/10 bg-black/10">
                            <button
                                type="button"
                                onClick={() => setVisualMode('bar')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                    visualMode === 'bar'
                                        ? (isLight ? 'bg-indigo-600 text-white shadow-sm' : 'bg-indigo-500 text-white shadow-sm')
                                        : (isLight ? 'text-slate-600 hover:bg-white/80' : 'text-slate-300 hover:bg-white/10')
                                }`}
                            >
                                <BarChart3 size={12} />
                                <span>{isHe ? 'גרף עמודות' : 'Bar Chart'}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setVisualMode('heatmap')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                    visualMode === 'heatmap'
                                        ? (isLight ? 'bg-indigo-600 text-white shadow-sm' : 'bg-indigo-500 text-white shadow-sm')
                                        : (isLight ? 'text-slate-600 hover:bg-white/80' : 'text-slate-300 hover:bg-white/10')
                                }`}
                            >
                                <Grid3x3 size={12} />
                                <span>{isHe ? 'מפת חום (גיל × אחוזים)' : 'Heatmap (Age × Split)'}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setVisualMode('frontier')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                    visualMode === 'frontier'
                                        ? (isLight ? 'bg-indigo-600 text-white shadow-sm' : 'bg-indigo-500 text-white shadow-sm')
                                        : (isLight ? 'text-slate-600 hover:bg-white/80' : 'text-slate-300 hover:bg-white/10')
                                }`}
                            >
                                <LineChart size={12} />
                                <span>{isHe ? 'חזית יעילה (קצבה מול הון)' : 'Efficient Frontier'}</span>
                            </button>
                        </div>
                        {visualMode === 'frontier' && (
                            <div className="inline-flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => setFrontierYAxis('netWorth')}
                                    className={pillBtn(frontierYAxis === 'netWorth')}
                                >
                                    {isHe ? `ציר Y: עושר ב־${targetWealthAge}` : `Y: Wealth @ ${targetWealthAge}`}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setFrontierYAxis('portfolio70')}
                                    className={pillBtn(frontierYAxis === 'portfolio70')}
                                >
                                    {isHe ? 'ציר Y: תיק ב־70' : 'Y: Portfolio @ 70'}
                                </button>
                            </div>
                        )}
                    </div>

                    {visualMode === 'bar' && (
                        <>
                            <div className="h-44">
                                <Bar data={chartData} options={chartOptions} />
                            </div>
                            <div className={`mt-1.5 flex items-center justify-between flex-wrap gap-2 text-[11px] ${muted}`}>
                                <div className="flex items-center gap-3">
                                    <span className="inline-flex items-center gap-1">
                                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                                        {isHe ? 'הגיל המיטבי' : 'Optimal Age'}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                        <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                                        {isHe ? `גיל פרישה רשמי (${analysis.officialAge})` : `Official Age (${analysis.officialAge})`}
                                    </span>
                                </div>
                                <span>
                                    {purchasingPowerView
                                        ? (isHe ? 'במונחי כוח קנייה של היום (ריאלי)' : 'In today’s purchasing power (real)')
                                        : (isHe ? 'בסכומים נומינליים (שקלים בחשבון)' : 'In nominal account values')}
                                </span>
                            </div>
                        </>
                    )}

                    {visualMode === 'heatmap' && matrix?.hasEligibleSources && (
                        <div className="space-y-2">
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs border-separate border-spacing-1">
                                    <thead>
                                        <tr>
                                            <th className={`text-start px-2 py-1 font-semibold ${muted}`}>
                                                {isHe ? 'שילוב מקורות \\ גיל התחלה' : 'Split \\ Claim Age'}
                                            </th>
                                            {matrix.ages.map((age) => (
                                                <th key={age} className={`text-center px-1.5 py-1 font-bold tabular-nums ${strong}`}>
                                                    {isHe ? `גיל ${age}` : age}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {matrix.tiers.map((tier) => (
                                            <tr key={tier.id}>
                                                <td className={`px-2 py-1.5 font-semibold whitespace-nowrap text-[11px] ${strong}`}>
                                                    {isHe ? tier.labelHe : tier.labelEn}
                                                </td>
                                                {tier.cells.map((cell, idx) => {
                                                    if (!cell) return <td key={idx} className="text-center opacity-40">—</td>;
                                                    const delta = cell.netWorthDeltaAtTarget;
                                                    const isBest = matrix.bestCell && matrix.bestCell.tierId === cell.tierId && matrix.bestCell.claimAge === cell.claimAge;
                                                    let bgStyle;
                                                    if (delta >= 0) {
                                                        const ratio = matrix.maxDelta > 0 ? Math.min(1, delta / matrix.maxDelta) : 0.5;
                                                        const alpha = isLight ? (0.1 + ratio * 0.28) : (0.12 + ratio * 0.34);
                                                        bgStyle = { backgroundColor: `rgba(16, 185, 129, ${alpha.toFixed(2)})` };
                                                    } else {
                                                        const ratio = matrix.minDelta < 0 ? Math.min(1, delta / matrix.minDelta) : 0.5;
                                                        const alpha = isLight ? (0.1 + ratio * 0.25) : (0.14 + ratio * 0.30);
                                                        bgStyle = { backgroundColor: `rgba(244, 63, 94, ${alpha.toFixed(2)})` };
                                                    }
                                                    return (
                                                        <td key={cell.claimAge} className="p-0">
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setMatchSpending(false);
                                                                    setTargetAt67Enabled(false);
                                                                    setSourceFractions(cell.fractions);
                                                                    openPathForAge(cell.claimAge);
                                                                }}
                                                                style={bgStyle}
                                                                title={isHe
                                                                    ? `${tier.labelHe} בגיל ${cell.claimAge}\nקצבה בהתחלה: ${formatCurrency(cell.netPensionAtClaim)}/ח׳\nקצבה ב־${matrix.officialAge}: ${formatCurrency(cell.netPensionAtOfficial)}/ח׳\nתיק ב־70: ${fmtShort(cell.portfolioAtHorizon, true)}\nעושר ב־${targetWealthAge}: ${fmtShort(cell.netWorthAtTarget, true)} (${fmtSignedShort(delta, true)})\nלחץ להחלה והצגת מסלול`
                                                                    : `${tier.labelEn} at ${cell.claimAge}\nStart: ${formatCurrency(cell.netPensionAtClaim)}/mo\nAt ${matrix.officialAge}: ${formatCurrency(cell.netPensionAtOfficial)}/mo\nWealth @ ${targetWealthAge}: ${fmtShort(cell.netWorthAtTarget, false)} (${fmtSignedShort(delta, false)})`}
                                                                className={`w-full rounded-lg px-1.5 py-1.5 text-center transition-all hover:brightness-110 cursor-pointer relative ${
                                                                    isBest
                                                                        ? 'ring-2 ring-emerald-400'
                                                                        : (isLight ? 'border border-slate-200/70' : 'border border-white/10')
                                                                }`}
                                                            >
                                                                <div className={`font-bold tabular-nums text-[12px] leading-tight ${strong}`}>
                                                                    {fmtShort(cell.netPensionAtOfficial, isHe)}
                                                                </div>
                                                                <div className={`text-[10px] font-semibold tabular-nums leading-tight mt-0.5 ${
                                                                    delta >= 0
                                                                        ? (isLight ? 'text-emerald-800' : 'text-emerald-200')
                                                                        : (isLight ? 'text-rose-700' : 'text-rose-200')
                                                                }`} dir="ltr">
                                                                    {fmtSignedShort(delta, isHe)}
                                                                </div>
                                                                {cell.coversSpendingAtClaim && (
                                                                    <span
                                                                        className="absolute top-1 end-1 w-1.5 h-1.5 rounded-full bg-sky-400"
                                                                        aria-hidden="true"
                                                                    />
                                                                )}
                                                            </button>
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <div className={`flex items-center justify-between flex-wrap gap-2 text-[11px] ${muted}`}>
                                <div className="flex items-center gap-3 flex-wrap">
                                    <span>{isHe ? 'למעלה: קצבה נטו ב־67 · למטה: פער עושר ב־' + targetWealthAge + ' מול המתנה ל־67' : `Top: Net pension @ 67 · Bottom: Wealth delta @ ${targetWealthAge} vs 67`}</span>
                                    <span className="inline-flex items-center gap-1">
                                        <span className="w-2 h-2 rounded-full bg-sky-400 inline-block" />
                                        {isHe ? 'הקצבה מכסה את יעד ההוצאות כבר מההתחלה' : 'Covers spending from start'}
                                    </span>
                                </div>
                                <span>{isHe ? 'לחץ על כל תא להחלת החלוקה והצגת המסלול' : 'Click any cell to apply & view path'}</span>
                            </div>
                        </div>
                    )}

                    {visualMode === 'frontier' && frontierChartData && (
                        <div className="space-y-1.5">
                            <div className="h-60">
                                <Scatter data={frontierChartData} options={frontierChartOptions} />
                            </div>
                            <div className={`flex items-center justify-between flex-wrap gap-2 text-[11px] ${muted}`}>
                                <span>
                                    {isHe
                                        ? 'כל נקודה על עקומה היא שילוב מקורות (משמאל: 100% הכל → מימין: 50% מהמקור היעיל). יהלום כתום = המתנה ל־67.'
                                        : 'Each point along a curve is a source split (left: 100% all → right: 50% primary). Gold diamond = wait to 67.'}
                                </span>
                                <span>{isHe ? 'ככל שלמעלה וימינה יותר — גם יותר קצבה וגם יותר הון' : 'Up & right = higher pension and higher wealth'}</span>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Comparison Table */}
            <div className={`rounded-xl border overflow-hidden ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                        <thead className={isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/5 text-slate-300'}>
                            <tr>
                                <th className="py-2 px-2 text-start font-semibold">{isHe ? 'גיל התחלה' : 'Claim Age'}</th>
                                {eligibleSources.map((src) => (
                                    <th key={src.id} className="py-2 px-2 text-end font-semibold whitespace-nowrap">
                                        {src.name}
                                        <span className={`block text-[10px] font-normal ${muted}`}>
                                            {isHe ? 'ברוטו / מקדם' : 'Gross / Coeff'}
                                        </span>
                                    </th>
                                ))}
                                <th className="py-2 px-2 text-end font-semibold">
                                    {isHe ? `סה״כ קצבה נטו (גיל ${analysis.horizonEvalAge})` : `Total Net Pension (age ${analysis.horizonEvalAge})`}
                                    <span className={`block text-[10px] font-normal ${muted}`}>
                                        {isHe ? 'ובהתחלה לפני 161ד' : '& initial pre-161d'}
                                    </span>
                                </th>
                                <th className="py-2 px-2 text-end font-semibold">
                                    {isHe ? `תיק השקעות ב־${analysis.horizonEvalAge}` : `Portfolio at ${analysis.horizonEvalAge}`}
                                    <span className={`block text-[10px] font-normal ${muted}`}>
                                        {analysis.rateStartAge > analysis.bridgeStopAge
                                            ? (isHe
                                                ? `צמיחה ${planReturnText(inputs, true)} עד גיל ${analysis.rateStartAge} ומשם ${analysis.pensionRatePct}%`
                                                : `${planReturnText(inputs, false)} growth until ${analysis.rateStartAge}, then ${analysis.pensionRatePct}%`)
                                            : (isHe ? `צמיחה ${analysis.pensionRatePct}% מ־${analysis.bridgeStopAge}` : `${analysis.pensionRatePct}% growth from ${analysis.bridgeStopAge}`)}
                                    </span>
                                </th>
                                <th className="py-2 px-2 text-end font-semibold">{isHe ? `הכנסה כוללת (${analysis.postOfficialRatePct}%+קצבה)` : `Total Income (${analysis.postOfficialRatePct}%+Pen)`}</th>
                                <th className="py-2 px-2 text-end font-semibold">{isHe ? `עושר בגיל ${targetWealthAge}` : `Wealth at ${targetWealthAge}`}</th>
                                <th className="py-2 px-2 text-center font-semibold">{isHe ? `איזון מול ${analysis.officialAge}` : `Break-even vs ${analysis.officialAge}`}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {analysis.rows.map((r) => {
                                const isBest = r.claimAge === bestW?.claimAge;
                                const isSelected = r.claimAge === highlightedAge;
                                const totalCols = 6 + eligibleSources.length;
                                return (
                                    <React.Fragment key={r.claimAge}>
                                    <tr
                                        onClick={() => openPathForAge(r.claimAge)}
                                        className={`border-t cursor-pointer transition-colors ${
                                            isSelected
                                                ? (isLight ? 'bg-indigo-100/80 border-indigo-200' : 'bg-indigo-500/20 border-indigo-400/30')
                                                : r.isOfficialAge
                                                    ? (isLight ? 'bg-amber-50/80 border-amber-200' : 'bg-amber-500/10 border-amber-400/20')
                                                    : isBest
                                                        ? (isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-400/20')
                                                        : (isLight ? 'border-slate-100 hover:bg-slate-50' : 'border-white/5 hover:bg-white/5')
                                        }`}
                                    >
                                        <td className={`py-2 px-2 font-bold whitespace-nowrap ${strong}`}>
                                            <span className="inline-flex items-center gap-1">
                                                {isSelected
                                                    ? <ChevronUp size={13} className="text-indigo-400 shrink-0" />
                                                    : <ChevronDown size={13} className={`${muted} shrink-0`} />}
                                                <bdi dir="ltr">{r.claimAge}</bdi>
                                            </span>
                                            {r.isOfficialAge && (
                                                <span className="ms-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[10px] font-semibold">
                                                    {isHe ? 'רשמי' : 'Official'}
                                                </span>
                                            )}
                                            {isBest && (
                                                <span className="ms-1.5 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[10px] font-semibold">
                                                    {isHe ? 'מיטבי' : 'Best'}
                                                </span>
                                            )}
                                            {r.isBeforeOfficial && r.appliedFractionPct < 100 && (
                                                <div className={`text-[10px] font-normal ${muted}`}>
                                                    {isHe ? `${r.appliedFractionPct}% מוקדם` : `${r.appliedFractionPct}% early`}
                                                </div>
                                            )}
                                        </td>
                                        {(r.perSource || []).map((ps) => (
                                            <td
                                                key={ps.id}
                                                className={`py-2 px-2 text-end tabular-nums whitespace-nowrap ${ps.isShifted ? strong : muted}`}
                                                title={ps.projectedBalance > 0 && ps.appliedCoefficient
                                                    ? (isHe
                                                        ? `${ps.name} (גיל ${ps.startAge}): יתרה ${fmtShort(ps.projectedBalance, true)} ÷ מקדם ${ps.appliedCoefficient} = ${formatCurrency(ps.grossMonthly)}/ח׳ ברוטו`
                                                        : `${ps.name} (age ${ps.startAge}): ${fmtShort(ps.projectedBalance, false)} ÷ ${ps.appliedCoefficient} = ${formatCurrency(ps.grossMonthly)}/mo gross`)
                                                    : undefined}
                                            >
                                                <div className="font-semibold">
                                                    <bdi dir="ltr">{formatCurrency(ps.grossMonthly)}</bdi>
                                                    {ps.isPartial && ps.earlyGrossMonthly > 0 && (
                                                        <span className="ms-1 text-[10px] font-medium text-emerald-400">
                                                            (<bdi dir="ltr">{formatCurrency(ps.earlyGrossMonthly)}</bdi> · {ps.earlyFractionPct}%)
                                                        </span>
                                                    )}
                                                </div>
                                                <div className={`text-[10px] ${muted}`}>
                                                    {ps.appliedCoefficient != null && (
                                                        <span>{isHe ? `מקדם ${ps.appliedCoefficient}` : `c. ${ps.appliedCoefficient}`}</span>
                                                    )}
                                                    {!ps.isShifted && (
                                                        <span> · {isHe ? `מגיל ${ps.startAge}` : `at ${ps.startAge}`}</span>
                                                    )}
                                                </div>
                                            </td>
                                        ))}
                                        <td className={`py-2 px-2 text-end tabular-nums whitespace-nowrap ${strong}`}>
                                            <div className="font-bold">
                                                <bdi dir="ltr">{formatCurrency(r.netPensionAtSteady)}</bdi>
                                                {!r.isOfficialAge && (
                                                    <span className={`ms-1 text-[10px] font-medium ${r.pensionDeltaAtSteady >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                        (<bdi dir="ltr">{fmtSignedShort(r.pensionDeltaAtSteady, isHe)}</bdi>)
                                                    </span>
                                                )}
                                            </div>
                                            {r.isBeforeOfficial && (
                                                <div className="text-[10px] text-amber-400">
                                                    {isHe
                                                        ? `בגיל ${r.claimAge}: ${formatCurrency(r.netPensionAtClaim)} (מס+ב״ל ${r.taxPctAtClaim}%)`
                                                        : `At ${r.claimAge}: ${formatCurrency(r.netPensionAtClaim)} (${r.taxPctAtClaim}% tax+NI)`}
                                                </div>
                                            )}
                                        </td>
                                        <td className={`py-2 px-2 text-end tabular-nums whitespace-nowrap ${strong}`}>
                                            <div><bdi dir="ltr">{fmtShort(r.portfolioAtHorizon, isHe)}</bdi></div>
                                            {!r.isOfficialAge && r.portfolioDeltaAtHorizon !== 0 && (
                                                <div className={`text-[10px] ${r.portfolioDeltaAtHorizon >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                    <bdi dir="ltr">{fmtSignedShort(r.portfolioDeltaAtHorizon, isHe)}</bdi>
                                                </div>
                                            )}
                                        </td>
                                        <td className="py-2 px-2 text-end tabular-nums whitespace-nowrap font-semibold text-indigo-400">
                                            <bdi dir="ltr">{formatCurrency(r.totalMonthlyIncomeAtSteady)}</bdi>
                                        </td>
                                        <td className={`py-2 px-2 text-end tabular-nums whitespace-nowrap font-bold ${strong}`}>
                                            <div><bdi dir="ltr">{fmtShort(r.netWorthAtTarget, isHe)}</bdi></div>
                                            {!r.isOfficialAge && (
                                                <div className={`text-[10px] font-medium ${r.netWorthDeltaAtTarget >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                    <bdi dir="ltr">{fmtSignedShort(r.netWorthDeltaAtTarget, isHe)}</bdi>
                                                </div>
                                            )}
                                        </td>
                                        <td className={`py-2 px-2 text-center whitespace-nowrap text-[11px] ${muted}`}>
                                            {r.isOfficialAge
                                                ? (isHe ? 'בסיס' : 'Baseline')
                                                : r.isBeforeOfficial
                                                    ? (r.breakEvenAgeVsOfficial === analysis.officialAge
                                                        ? <span className="text-rose-400">{isHe ? `${analysis.officialAge} עדיף מיד` : `${analysis.officialAge} wins now`}</span>
                                                        : r.breakEvenAgeVsOfficial
                                                            ? <span className="text-amber-400">{isHe ? `עד גיל ${r.breakEvenAgeVsOfficial}` : `Up to ${r.breakEvenAgeVsOfficial}`}</span>
                                                            : <span className="text-emerald-400">{isHe ? 'עדיף גם ב־100' : 'Wins to 100'}</span>)
                                                    : (r.breakEvenAgeVsOfficial
                                                        ? <span className="text-sky-400">{isHe ? `מגיל ${r.breakEvenAgeVsOfficial}` : `From ${r.breakEvenAgeVsOfficial}`}</span>
                                                        : <span>{isHe ? 'מעל 100' : '> 100'}</span>)}
                                        </td>
                                    </tr>
                                    {isSelected && selectedPathRow && selectedPathChartData && (
                                        <tr className={`border-t ${isLight ? 'border-indigo-200 bg-slate-50/90' : 'border-indigo-400/25 bg-slate-900/60'}`}>
                                            <td colSpan={totalCols} className="p-3">
                                                <div
                                                    ref={pathSectionRef}
                                                    className={`rounded-xl border p-3 flex flex-col gap-3 ${
                                                        isLight ? 'bg-emerald-50/50 border-emerald-200' : 'bg-emerald-500/[0.06] border-emerald-400/25'
                                                    }`}
                                                >
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <TrendingUp size={16} className="text-emerald-400" />
                                                            <h4 className={`text-sm font-bold ${strong}`}>
                                                                {isHe
                                                                    ? `מסלול מפורט לאורך השנים: התחלת קצבה בגיל ${selectedPathRow.claimAge} (${selectedPathRow.claimAge} ← 100)`
                                                                    : `Detailed Lifetime Path: Claiming at Age ${selectedPathRow.claimAge} (${selectedPathRow.claimAge} → 100)`}
                                                            </h4>
                                                            {selectedPathRow.claimAge === bestW?.claimAge && (
                                                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[10px] font-semibold">
                                                                    {isHe ? 'מיטבי' : 'Optimal'}
                                                                </span>
                                                            )}
                                                            {selectedPathRow.isOfficialAge && (
                                                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[10px] font-semibold">
                                                                    {isHe ? 'בסיס (רשמי)' : 'Baseline (Official)'}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                            {bestW && selectedPathRow.claimAge !== bestW.claimAge && (
                                                                <button type="button" onClick={() => setHighlightedAge(bestW.claimAge)} className={pillBtn(false)}>
                                                                    {isHe ? `מיטבי (${bestW.claimAge})` : `Optimal (${bestW.claimAge})`}
                                                                </button>
                                                            )}
                                                            {!selectedPathRow.isOfficialAge && (
                                                                <button type="button" onClick={() => setHighlightedAge(analysis.officialAge)} className={pillBtn(false)}>
                                                                    {isHe ? `בסיס (${analysis.officialAge})` : `Base (${analysis.officialAge})`}
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => setShowAllPathYears((v) => !v)}
                                                                className={pillBtn(showAllPathYears)}
                                                            >
                                                                {showAllPathYears
                                                                    ? (isHe ? 'אבני דרך בלבד' : 'Milestones Only')
                                                                    : (isHe ? 'כל השנים' : 'All Years')}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setHighlightedAge(null)}
                                                                aria-label={isHe ? 'סגור מסלול' : 'Close path'}
                                                                className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-slate-400'}`}
                                                            >
                                                                <X size={15} />
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Dual-axis chart: Portfolio Balance (Line) + Net Monthly Pension (Bars) */}
                                                    <div className={`rounded-lg border p-2.5 ${cardBg}`}>
                                                        <div className="h-56">
                                                            <ReactChart type="bar" data={selectedPathChartData} options={selectedPathChartOptions} />
                                                        </div>
                                                    </div>

                                                    {/* Milestone / Year-by-year table */}
                                                    <div className={`rounded-lg border overflow-hidden ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                                        <div className="max-h-56 overflow-y-auto custom-scrollbar">
                                                            <table className="w-full text-xs">
                                                                <thead className={`sticky top-0 z-10 ${isLight ? 'bg-slate-100 text-slate-600' : 'bg-slate-800/95 text-slate-300'}`}>
                                                                    <tr>
                                                                        <th className="py-1.5 px-2 text-start font-semibold">{isHe ? 'גיל' : 'Age'}</th>
                                                                        <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'תיק השקעות' : 'Portfolio'}</th>
                                                                        {!selectedPathRow.isOfficialAge && (
                                                                            <th className="py-1.5 px-2 text-end font-semibold">{isHe ? `פער מול ${analysis.officialAge}` : `Vs ${analysis.officialAge}`}</th>
                                                                        )}
                                                                        <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'קצבה נטו/ח׳' : 'Net Pension/mo'}</th>
                                                                        <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'הוצאה/ח׳' : 'Expense/mo'}</th>
                                                                        <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'עודף מושקע / משיכה' : 'Surplus / Draw'}</th>
                                                                        <th className="py-1.5 px-2 text-start font-semibold">{isHe ? 'אירוע' : 'Event'}</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {displayedPathRows.map((p) => {
                                                                        const baseAtAge = baselinePathByAge.get(p.age)?.portfolio;
                                                                        const deltaVsBase = baseAtAge != null ? p.portfolio - baseAtAge : null;
                                                                        const events = [];
                                                                        if (p.age === selectedPathRow.claimAge) events.push(isHe ? 'תחילת קצבה' : 'Claim start');
                                                                        if (p.age === analysis.officialAge) events.push(isHe ? '161ד + ביטוח לאומי' : '161d + NI');
                                                                        if (p.lumpSum > 0) events.push(isHe ? `הון הוני +${fmtShort(p.lumpSum, true)}` : `Lump +${fmtShort(p.lumpSum, false)}`);
                                                                        return (
                                                                            <tr
                                                                                key={p.age}
                                                                                className={`border-t ${
                                                                                    p.age === analysis.officialAge
                                                                                        ? (isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-amber-500/10 border-amber-400/20')
                                                                                        : (isLight ? 'border-slate-100' : 'border-white/5')
                                                                                }`}
                                                                            >
                                                                                <td className={`py-1.5 px-2 font-bold tabular-nums ${strong}`}>{p.age}</td>
                                                                                <td className={`py-1.5 px-2 text-end font-semibold tabular-nums ${strong}`}>
                                                                                    <bdi dir="ltr">{fmtShort(p.portfolio, isHe)}</bdi>
                                                                                </td>
                                                                                {!selectedPathRow.isOfficialAge && (
                                                                                    <td className={`py-1.5 px-2 text-end tabular-nums text-[11px] font-medium ${
                                                                                        deltaVsBase == null ? muted : deltaVsBase >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                                                                    }`}>
                                                                                        {deltaVsBase != null ? <bdi dir="ltr">{fmtSignedShort(deltaVsBase, isHe)}</bdi> : '—'}
                                                                                    </td>
                                                                                )}
                                                                                <td className="py-1.5 px-2 text-end tabular-nums font-medium text-sky-400">
                                                                                    <bdi dir="ltr">{formatCurrency(p.netPensionMonthly)}</bdi>
                                                                                </td>
                                                                                <td className={`py-1.5 px-2 text-end tabular-nums ${muted}`}>
                                                                                    <bdi dir="ltr">{formatCurrency(p.livingExpenseMonthly)}</bdi>
                                                                                </td>
                                                                                <td className={`py-1.5 px-2 text-end tabular-nums text-[11px] font-medium ${
                                                                                    p.surplusReinvestedMonthly > 0
                                                                                        ? 'text-emerald-400'
                                                                                        : p.portfolioDrawMonthly > 0
                                                                                            ? 'text-amber-400'
                                                                                            : muted
                                                                                }`}>
                                                                                    {p.surplusReinvestedMonthly > 0
                                                                                        ? <bdi dir="ltr">+{formatCurrency(p.surplusReinvestedMonthly)}</bdi>
                                                                                        : p.portfolioDrawMonthly > 0
                                                                                            ? <bdi dir="ltr">-{formatCurrency(p.portfolioDrawMonthly)}</bdi>
                                                                                            : '0'}
                                                                                </td>
                                                                                <td className={`py-1.5 px-2 text-[11px] ${muted}`}>
                                                                                    {events.length > 0 ? events.join(' · ') : '—'}
                                                                                </td>
                                                                            </tr>
                                                                        );
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Assumptions footnote */}
            <div className={`flex items-start gap-1.5 text-[11px] ${muted}`}>
                <Info size={13} className="shrink-0 mt-0.5" />
                <span>
                    {isHe
                        ? `הסימולציה כוללת: התאמת מקדם קצבה אקטוארית וצבירה לכל גיל, מיסוי מלא ללא פטור 161ד וללא ביטוח לאומי לפני גיל ${analysis.officialAge}, כניסת 161ד וביטוח לאומי בגיל ${analysis.officialAge}, הפחתת משיכות מתיק ההשקעות, והשוואת עושר כולל תחת הוצאות מחיה זהות עד גיל 100 (עודף קצבה מושקע בתיק).`
                        : `Includes actuarial annuity coefficient & compounding per claim age, full income tax without 161d or NI before age ${analysis.officialAge}, 161d & NI from ${analysis.officialAge}, exact portfolio withdrawal reduction, and identical living expenses through age 100 (pension surplus reinvested).`}
                    {analysis.lumpSumsIncluded?.length > 0 && (
                        <>
                            {' '}
                            <strong className={strong}>
                                {isHe ? 'סכומים הוניים מהפנסיה שנכללים בתיק:' : 'Pension lump sums included in portfolio:'}
                            </strong>{' '}
                            {analysis.lumpSumsIncluded
                                .map((l) => `${l.label} (${fmtShort(l.amountDisplay, isHe)} ${isHe ? `בגיל ${l.age}` : `at ${l.age}`})`)
                                .join(', ')}
                            .
                        </>
                    )}
                </span>
            </div>
        </div>
    );
}
