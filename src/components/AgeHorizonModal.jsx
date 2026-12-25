import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, CalendarRange, ShieldCheck, Gem, Wallet, TrendingUp, AlertTriangle, CheckCircle2, Landmark, Percent } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { calculateRetirementProjection } from '../utils/calculator';
import {
    buildPensionProjectionModel,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    getPensionAmountFactor,
    getPensionView,
    resolveContributionYears,
} from '../utils/pensionCalculator';
import { getPostPlanGrowth, planReturnText } from '../utils/postPlanGrowth';
import { simulatePostPlanSavings } from '../utils/postPlanSavings';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import EarlyPensionTab from './EarlyPensionTab';

const HORIZON_MAX_AGE = 100;
const WITHDRAW_PRESETS = [0, 1, 2, 3, 4];

export default function AgeHorizonModal({ inputs, onClose, t, language, initialTab = 'horizon' }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const formatCurrency = useCallback((val) => formatCurrencyUtil(Math.round(val || 0), language), [language]);
    const [activeTab, setActiveTab] = useState(initialTab);

    useBodyScrollLock(true);
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(true, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });

    const currentAge = parseFloat(inputs?.currentAge) || 30;
    const retirementStartAge = Math.max(1, parseFloat(inputs?.retirementStartAge) || 60);
    const currentEndAge = Math.max(retirementStartAge + 1, parseFloat(inputs?.retirementEndAge) || 65);
    const bridgeEndAgeInt = Math.round(currentEndAge);
    const minAge = Math.floor(retirementStartAge);
    const maxAge = Math.max(HORIZON_MAX_AGE, Math.ceil(currentEndAge));
    const hasPensionSources = Array.isArray(inputs?.pensionIncomeSources) && inputs.pensionIncomeSources.some(s => s && s.enabled !== false);

    // Optional: draw at least this % of the savings each year after bridgeEndAge (0: only what the pension does not cover)
    const [postBridgeWithdrawPct, setPostBridgeWithdrawPct] = useState(0);
    const [selectedAge, setSelectedAge] = useState(() => Math.min(maxAge, Math.max(minAge, bridgeEndAgeInt)));
    const rowRefs = useRef(new Map());

    // Phase 1: Run the user's exact configured plan up to retirementEndAge (bridge period)
    const baseProjection = useMemo(() => {
        if (!inputs) return null;
        try {
            return calculateRetirementProjection(inputs, t);
        } catch {
            return null;
        }
    }, [inputs, t]);

    // Pre-project pension / manager insurance / NI sources once for exact per-age breakdown
    const pensionModel = useMemo(() => {
        if (!hasPensionSources) return null;
        const model = buildPensionProjectionModel(inputs, { view: getPensionView(inputs) });
        const startAges = new Set();
        model.annuitySources.forEach(s => {
            const sa = Math.round(parseFloat(s.startAge));
            if (Number.isFinite(sa) && sa >= minAge && sa <= maxAge) startAges.add(sa);
        });
        return {
            ...model,
            startAges: [...startAges].sort((a, b) => a - b),
        };
    }, [hasPensionSources, inputs, minAge, maxAge]);

    const growthText = useMemo(() => {
        const g = getPostPlanGrowth(inputs, baseProjection);
        if (g.startAge <= currentEndAge) return isHe ? `${g.pensionRatePct}% בשנה` : `${g.pensionRatePct}% a year`;
        return isHe
            ? `${planReturnText(inputs, true)} בשנה עד גיל ${g.startAge} ומשם ${g.pensionRatePct}%`
            : `${planReturnText(inputs, false)} a year until ${g.startAge}, then ${g.pensionRatePct}%`;
    }, [inputs, baseProjection, currentEndAge, isHe]);

    const postPlan = useMemo(
        () => (baseProjection ? simulatePostPlanSavings({ inputs, results: baseProjection, minYearlyDrawPct: postBridgeWithdrawPct }) : null),
        [inputs, baseProjection, postBridgeWithdrawPct]
    );

    // Build full age-by-age timeline (Phase 1: exact bridge plan up to currentEndAge; Phase 2: the savings after it)
    const timelineByAge = useMemo(() => {
        const map = new Map();
        const nowYear = new Date().getFullYear();
        const hist = baseProjection?.history || [];

        // Populate Phase 1 (accumulation end + decumulation bridge up to retirementEndAge)
        for (const [i, row] of hist.entries()) {
            const ageInt = Math.round(row.age);
            if (ageInt < minAge) continue;
            const next = hist[i + 1];
            const yr = row.calendarYear ?? Math.round(nowYear + (ageInt - currentAge));
            map.set(ageInt, {
                age: ageInt,
                year: yr,
                balance: Math.max(0, row.balance || 0),
                safeBucket: Math.max(0, row.safeBucket || 0),
                surplusBucket: Math.max(0, row.surplusBucket || 0),
                // The draw of the year that starts at this age (the next row), like the pension shown beside it
                monthlyNetDraw: next?.phase === 'decumulation' ? Math.round((next.yearlyNetWithdrawal || 0) / 12) : 0,
                monthlyGrossDraw: next?.phase === 'decumulation' ? Math.round((next.yearlyGrossWithdrawal || 0) / 12) : 0,
                hasBuckets: Boolean(inputs?.enableBuckets) && row.phase === 'decumulation',
                phase: 'bridge',
            });
        }

        // Phase 2: from the plan's end age the savings complete the pension up to the target
        const lastHistRow = hist.at(-1);
        if (postPlan) {
            const lastBridgeAge = lastHistRow ? Math.round(lastHistRow.age) : bridgeEndAgeInt;
            const lastBridgeYear = lastHistRow?.calendarYear ?? Math.round(nowYear + (lastBridgeAge - currentAge));
            for (let age = lastBridgeAge; age <= maxAge; age++) {
                const index = age - lastBridgeAge;
                const { balance } = postPlan.at(currentEndAge + index);
                const total = postPlan.year(index);
                // Buckets exist only until the pension rate starts; from then on the savings are one sum
                const safeShare = postPlan.growth.safeShareAt(currentEndAge + index);
                map.set(age, {
                    age,
                    year: lastBridgeYear + index,
                    balance,
                    safeBucket: balance * (safeShare ?? 0),
                    surplusBucket: safeShare === null ? 0 : balance * (1 - safeShare),
                    monthlyNetDraw: Math.round(total.net / 12),
                    monthlyGrossDraw: Math.round(total.gross / 12),
                    monthlyAdded: Math.round(total.added / 12),
                    monthlyUnfunded: Math.round(total.unfunded / 12),
                    targetMonthly: Math.round(total.spending / 12),
                    additionalMonthly: Math.round(total.additional / 12),
                    hasBuckets: safeShare !== null,
                    phase: 'postBridge',
                });
            }
        }

        return map;
    }, [baseProjection, postPlan, inputs, currentAge, currentEndAge, minAge, maxAge, bridgeEndAgeInt]);

    const getPensionBreakdownAtAge = useCallback((age) => {
        if (!pensionModel) {
            return { totalNet: 0, niMonthly: 0, nonNINet: 0, activeSources: [], upcomingSources: [], lumpSumCapital: 0 };
        }
        const { nonNISources, niSource, niParams, baseParams, contribYears, familyStatus, annuitySources } = pensionModel;
        const incomeExclNI = calculateIncomeAtAge(nonNISources, age, baseParams);
        let niMonthly = 0;
        let niActive = false;
        if (niSource && niSource.enabled !== false) {
            const niStart = parseFloat(niSource.startAge);
            const niEnd = niSource.endAge === null || niSource.endAge === '' ? null : parseFloat(niSource.endAge);
            if ((isNaN(niStart) || age >= niStart) && (niEnd === null || isNaN(niEnd) || age < niEnd)) {
                niActive = true;
                if (niSource.autoCalculated) {
                    const niRes = calculateNationalInsurance(
                        age,
                        resolveContributionYears(niSource.details?.contributionYears, contribYears),
                        niParams,
                        familyStatus,
                        incomeExclNI.workIncome
                    );
                    niMonthly = niRes.netMonthly;
                } else {
                    niMonthly = parseFloat(niSource.amount) || 0;
                }
            }
        }

        const activeSources = [];
        const upcomingSources = [];
        let lumpSumCapital = 0;

        annuitySources.forEach(s => {
            if (s.enabled === false) return;
            const start = parseFloat(s.startAge);
            const end = s.endAge === null || s.endAge === '' ? null : parseFloat(s.endAge);
            if (s.isLumpSum) {
                // Once received after the plan, it is part of the savings
                if (isNaN(start) || age < start || (age === start && age < currentEndAge)) {
                    lumpSumCapital += parseFloat(s.amount) || 0;
                }
                return;
            }
            if (s.type === 'nationalInsurance') {
                if (niActive && niMonthly > 0) {
                    activeSources.push({
                        id: s.id,
                        name: isHe ? (s.name || 'ביטוח לאומי') : (s.nameEn || 'National Insurance'),
                        amount: niMonthly,
                        startAge: isNaN(start) ? 67 : start,
                        isNI: true,
                    });
                } else if (!isNaN(start) && age < start) {
                    upcomingSources.push({
                        id: s.id,
                        name: isHe ? (s.name || 'ביטוח לאומי') : (s.nameEn || 'National Insurance'),
                        startAge: start,
                    });
                }
                return;
            }
            const amt = (parseFloat(s.amount) || 0) * getPensionAmountFactor(s, age, baseParams.pensionView);
            if (amt <= 0) return;
            const isActive = (isNaN(start) || age >= start) && (end === null || isNaN(end) || age < end);
            if (isActive) {
                activeSources.push({
                    id: s.id,
                    name: isHe ? (s.name || s.type) : (s.nameEn || s.name || s.type),
                    amount: amt,
                    startAge: isNaN(start) ? minAge : start,
                    isNI: false,
                });
            } else if (!isNaN(start) && age < start) {
                upcomingSources.push({
                    id: s.id,
                    name: isHe ? (s.name || s.type) : (s.nameEn || s.name || s.type),
                    startAge: start,
                });
            }
        });

        const nonNINet = incomeExclNI.totalNet || 0;
        const totalNet = Math.max(0, Math.round(nonNINet + niMonthly));
        return { totalNet, niMonthly: Math.round(niMonthly), nonNINet: Math.round(nonNINet), activeSources, upcomingSources, lumpSumCapital: Math.round(lumpSumCapital) };
    }, [pensionModel, isHe, minAge, currentEndAge]);

    const getRowForAge = useCallback((age) => {
        if (timelineByAge.has(age)) return timelineByAge.get(age);
        const entries = [...timelineByAge.values()];
        if (!entries.length) return null;
        let closest = entries[0];
        let bestDiff = Math.abs(entries[0].age - age);
        for (const r of entries) {
            const d = Math.abs(r.age - age);
            if (d < bestDiff) {
                bestDiff = d;
                closest = r;
            }
        }
        return closest;
    }, [timelineByAge]);

    // Key milestone ages for quick-jump chips and summary table
    const keyAges = useMemo(() => {
        const set = new Set([minAge, bridgeEndAgeInt, 60, 65, 67, 70, 75, 80, 85, 90, 95, 100]);
        if (pensionModel?.startAges) {
            pensionModel.startAges.forEach(a => set.add(a));
        }
        return [...set]
            .filter(a => a >= minAge && a <= maxAge)
            .sort((a, b) => a - b);
    }, [minAge, maxAge, bridgeEndAgeInt, pensionModel]);

    // Auto-scroll selected milestone row into view cleanly (so age 100 is never clipped)
    useEffect(() => {
        const rowEl = rowRefs.current.get(selectedAge);
        if (rowEl && typeof rowEl.scrollIntoView === 'function') {
            rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    }, [selectedAge]);

    // Keyboard arrow support for both slider (±1 year on Left/Right) and table (Up/Down across keyAges)
    useEffect(() => {
        const onKeyDown = (e) => {
            const tag = e.target?.tagName;
            const inputType = e.target?.type;
            if (tag === 'TEXTAREA' || (tag === 'INPUT' && inputType !== 'range')) return;

            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedAge((cur) => {
                    const idx = keyAges.indexOf(cur);
                    if (e.key === 'ArrowDown') {
                        if (idx !== -1) return keyAges[Math.min(keyAges.length - 1, idx + 1)];
                        const next = keyAges.find(a => a > cur);
                        return next ?? keyAges[keyAges.length - 1];
                    } else {
                        if (idx !== -1) return keyAges[Math.max(0, idx - 1)];
                        const prev = [...keyAges].reverse().find(a => a < cur);
                        return prev ?? keyAges[0];
                    }
                });
            } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && tag !== 'INPUT') {
                e.preventDefault();
                // Match visual slider direction: in RTL, Left increases age and Right decreases age
                const step = isHe
                    ? (e.key === 'ArrowLeft' ? 1 : -1)
                    : (e.key === 'ArrowRight' ? 1 : -1);
                setSelectedAge((cur) => Math.max(minAge, Math.min(maxAge, cur + step)));
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [keyAges, isHe, minAge, maxAge]);

    const selectedRow = getRowForAge(selectedAge);
    const selectedPension = getPensionBreakdownAtAge(selectedAge);
    const selectedTotalNetIncome = selectedPension.totalNet + (selectedRow?.monthlyNetDraw || 0) + (selectedRow?.additionalMonthly || 0);
    const endRow = getRowForAge(maxAge);
    const savingsEndAge = postPlan?.depletedAtAge ?? null;
    const ranOutAtAge = baseProjection?.ranOutAtAge ?? (savingsEndAge !== null && savingsEndAge <= maxAge ? savingsEndAge : null);

    // Why the savings are (or are not) drawn after the plan, in one line
    const postPlanDrawText = (() => {
        const row = selectedRow;
        if (!row || row.phase !== 'postBridge') return '';
        if (row.monthlyUnfunded > 0) {
            return isHe ? `חסרים ${formatCurrency(row.monthlyUnfunded)} ליעד: החיסכון נגמר` : `${formatCurrency(row.monthlyUnfunded)} short of target: savings ran out`;
        }
        const tax = Math.max(0, row.monthlyGrossDraw - row.monthlyNetDraw);
        const taxText = tax > 0 ? (isHe ? ` · ועוד ${formatCurrency(tax)} מס` : ` · plus ${formatCurrency(tax)} tax`) : '';
        const missing = row.targetMonthly - row.additionalMonthly - selectedPension.totalNet;
        if (row.monthlyNetDraw > Math.max(0, missing) + 1) {
            return (isHe ? `לפחות ${postBridgeWithdrawPct}% בשנה` : `At least ${postBridgeWithdrawPct}% a year`) + taxText;
        }
        if (row.monthlyNetDraw > 0) {
            return (isHe ? `השלמה ליעד של ${formatCurrency(row.targetMonthly)}` : `Completes the ${formatCurrency(row.targetMonthly)} target`) + taxText;
        }
        return row.monthlyAdded > 0
            ? (isHe ? `היעד מכוסה · עודף של ${formatCurrency(row.monthlyAdded)} נוסף לחיסכון` : `Target covered · ${formatCurrency(row.monthlyAdded)} surplus added to savings`)
            : (isHe ? 'היעד מכוסה בלי משיכה' : 'Target covered without a draw');
    })();

    return createPortal(
        <div
            className="fixed inset-0 z-[100000] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                role="dialog"
                aria-modal="true"
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
                onClick={(e) => e.stopPropagation()}
                className={`relative w-full ${activeTab === 'earlyPension' ? 'max-w-6xl' : 'max-w-4xl'} max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden ${isLight
                    ? 'bg-white ring-1 ring-slate-200 text-slate-900'
                    : 'bg-slate-900 ring-1 ring-white/15 text-white'}`}
            >
                {/* Header */}
                <div
                    onMouseDown={onDragMouseDown}
                    className={`flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight
                        ? 'bg-slate-50 border-slate-200'
                        : 'bg-white/5 border-white/10'}`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`p-2 rounded-xl ${isLight ? 'bg-cyan-100 text-cyan-700' : 'bg-cyan-500/20 text-cyan-300'}`}>
                            <CalendarRange size={18} />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-sm sm:text-base font-bold truncate">
                                {isHe ? `יתרה והכנסה לפי גיל (עד גיל ${maxAge})` : `Balance & Income by Age (to ${maxAge})`}
                            </h2>
                            <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `עד גיל ${bridgeEndAgeInt}: לפי תוכנית הגשר | החל מגיל ${bridgeEndAgeInt}: פנסיות/מנהלים, ההון צומח ${growthText} ומשלים את הקצבה עד היעד`
                                    : `Up to ${bridgeEndAgeInt}: bridge plan | From ${bridgeEndAgeInt}: pensions, savings grow ${growthText} and complete the pension up to the target`}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        {hasPensionSources && (
                            <div
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`flex items-center p-0.5 rounded-xl border text-xs ${isLight ? 'bg-slate-200/70 border-slate-300' : 'bg-black/30 border-white/15'}`}
                            >
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('horizon')}
                                    className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${activeTab === 'horizon'
                                        ? (isLight ? 'bg-white text-slate-900 shadow-sm' : 'bg-white/15 text-white')
                                        : (isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-white')}`}
                                >
                                    {isHe ? `מסלול עד ${maxAge}` : `Path to ${maxAge}`}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('earlyPension')}
                                    className={`px-2.5 py-1 rounded-lg font-medium transition-colors flex items-center gap-1 ${activeTab === 'earlyPension'
                                        ? (isLight ? 'bg-white text-indigo-700 shadow-sm' : 'bg-indigo-500/30 text-indigo-200')
                                        : (isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-white')}`}
                                >
                                    <Landmark size={13} />
                                    {isHe ? 'הקדמת פנסיה (60–70)' : 'Early Pension (60–70)'}
                                </button>
                            </div>
                        )}
                        <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={onClose}
                            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-gray-400'}`}
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto custom-scrollbar scrollbar-right p-4 sm:p-5 pb-6 space-y-3.5">
                    {activeTab === 'earlyPension' ? (
                        <EarlyPensionTab
                            inputs={inputs}
                            isLight={isLight}
                            isHe={isHe}
                            formatCurrency={formatCurrency}
                        />
                    ) : (
                    <>
                    {/* Top Row: Survival Banner + Post-Bridge Annual % Withdrawal Control */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold ${ranOutAtAge === null
                            ? (isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300')
                            : (isLight ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-rose-500/10 border-rose-500/30 text-rose-300')}`}>
                            {ranOutAtAge === null ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertTriangle size={15} className="shrink-0" />}
                            <span className="tabular-nums">
                                {ranOutAtAge === null
                                    ? (isHe
                                        ? `יתרה בגיל ${maxAge}: ${formatCurrency(endRow?.balance || 0)}`
                                        : `Balance at ${maxAge}: ${formatCurrency(endRow?.balance || 0)}`)
                                    : (isHe
                                        ? `התיק מתרוקן בגיל ${ranOutAtAge.toFixed(1)}`
                                        : `Portfolio depletes at age ${ranOutAtAge.toFixed(1)}`)}
                            </span>
                        </div>

                        {/* Post-Bridge Annual Withdrawal % */}
                        <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-xs ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                            <span className={`flex items-center gap-1.5 text-[11px] font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                <Percent size={12} className="text-amber-500" />
                                {isHe ? `משיכה שנתית מינימלית מהתיק מגיל ${bridgeEndAgeInt}:` : `Minimum annual draw from age ${bridgeEndAgeInt}:`}
                            </span>
                            <div className="flex items-center gap-1">
                                {WITHDRAW_PRESETS.map(pct => (
                                    <button
                                        key={pct}
                                        type="button"
                                        onClick={() => setPostBridgeWithdrawPct(pct)}
                                        className={`px-1.5 py-0.5 rounded text-[11px] font-semibold tabular-nums transition-colors border ${postBridgeWithdrawPct === pct
                                            ? (isLight ? 'bg-amber-100 border-amber-400 text-amber-900' : 'bg-amber-500/25 border-amber-400/60 text-amber-200')
                                            : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/15')}`}
                                    >
                                        {pct}%
                                    </button>
                                ))}
                                <div className="relative w-14">
                                    <input
                                        type="number"
                                        min="0"
                                        max="4"
                                        step="0.25"
                                        value={postBridgeWithdrawPct}
                                        onChange={(e) => {
                                            const n = parseFloat(e.target.value);
                                            setPostBridgeWithdrawPct(isNaN(n) ? 0 : Math.max(0, Math.min(4, n)));
                                        }}
                                        className={`w-full rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums border text-center ${isLight
                                            ? 'bg-white border-slate-300 text-slate-900'
                                            : 'bg-black/30 border-white/20 text-white'}`}
                                        aria-label={isHe ? 'אחוז משיכה שנתית מינימלית מהתיק' : 'Minimum annual portfolio withdrawal percent'}
                                    />
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Age Slider + Quick Jump Chips */}
                    <div className={`rounded-xl p-3 border space-y-2.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                                <span className={`text-xs font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                    {isHe ? 'בחר גיל:' : 'Inspect age:'}
                                </span>
                                <span className={`px-2.5 py-0.5 rounded-full text-sm font-bold tabular-nums ${isLight ? 'bg-cyan-100 text-cyan-800' : 'bg-cyan-500/20 text-cyan-300'}`}>
                                    {isHe ? `גיל ${selectedAge}` : `Age ${selectedAge}`}
                                </span>
                                {selectedRow?.year && (
                                    <span className={`text-xs tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        ({selectedRow.year})
                                    </span>
                                )}
                            </div>
                            <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe ? '← / → שנה | ↑ / ↓ טבלה' : '← / → year | ↑ / ↓ table'}
                            </span>
                        </div>

                        <input
                            type="range"
                            min={minAge}
                            max={maxAge}
                            step={1}
                            value={selectedAge}
                            onChange={(e) => setSelectedAge(parseInt(e.target.value, 10))}
                            className="w-full accent-cyan-500 cursor-pointer"
                        />

                        <div className="flex flex-wrap gap-1.5">
                            {keyAges.map(age => {
                                const isActive = age === selectedAge;
                                const isPensionStart = pensionModel?.startAges?.includes(age);
                                return (
                                    <button
                                        key={age}
                                        type="button"
                                        onClick={() => setSelectedAge(age)}
                                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums transition-colors border ${isActive
                                            ? (isLight ? 'bg-cyan-600 text-white border-cyan-600' : 'bg-cyan-500 text-slate-950 border-cyan-400 font-bold')
                                            : isPensionStart
                                                ? (isLight ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100' : 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30 hover:bg-indigo-500/25')
                                                : (isLight ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100' : 'bg-white/5 text-gray-300 border-white/10 hover:bg-white/15')}`}
                                        title={isPensionStart
                                            ? (isHe ? `גיל ${age} — תחילת קצבה/מקור פנסיוני` : `Age ${age} — pension/NI source starts`)
                                            : undefined}
                                    >
                                        {age}{isPensionStart ? ' ★' : ''}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Selected Age 4 KPI Cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {/* Liquid Balance */}
                        <div className={`rounded-xl p-3 border ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
                            <div className={`text-[11px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                <TrendingUp size={12} className="text-cyan-500" />
                                {isHe ? `יתרה נזילה (${selectedAge})` : `Liquid (${selectedAge})`}
                            </div>
                            <div className={`text-base sm:text-lg font-bold tabular-nums mt-0.5 ${(selectedRow?.balance || 0) <= 0 ? 'text-rose-500' : (isLight ? 'text-slate-900' : 'text-white')}`}>
                                {formatCurrency(selectedRow?.balance || 0)}
                            </div>
                            {selectedRow?.hasBuckets && (
                                <div className={`mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    <span className="inline-flex items-center gap-0.5" title={isHe ? 'דלי בטוח' : 'Safe Bucket'}>
                                        <ShieldCheck size={10} className="text-emerald-500" />
                                        {formatCurrency(selectedRow.safeBucket || 0)}
                                    </span>
                                    <span className="inline-flex items-center gap-0.5" title={isHe ? 'דלי עודף' : 'Surplus Bucket'}>
                                        <Gem size={10} className="text-purple-500" />
                                        {formatCurrency(selectedRow.surplusBucket || 0)}
                                    </span>
                                </div>
                            )}
                            {selectedPension.lumpSumCapital > 0 && (
                                <div className={`mt-0.5 text-[10px] tabular-nums ${isLight ? 'text-indigo-600' : 'text-indigo-300'}`}>
                                    + {formatCurrency(selectedPension.lumpSumCapital)} {isHe ? 'הון גמל' : 'lump-sum'}
                                </div>
                            )}
                        </div>

                        {/* Active Pension + Manager Insurance + NI */}
                        <div className={`rounded-xl p-3 border ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
                            <div className={`text-[11px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                <Landmark size={12} className="text-indigo-500" />
                                {isHe ? 'פנסיה / בט״ל (נטו)' : 'Pension / NI (net)'}
                            </div>
                            <div className={`text-base sm:text-lg font-bold tabular-nums mt-0.5 ${selectedPension.totalNet > 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                {formatCurrency(selectedPension.totalNet)}
                            </div>
                            <div className={`mt-1 text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {selectedPension.activeSources.length > 0
                                    ? `${selectedPension.activeSources.length} ${isHe ? 'מקורות פעילים' : 'active sources'}`
                                    : (isHe ? 'טרם נכנסו קצבאות' : 'Not active yet')}
                            </div>
                        </div>

                        {/* Portfolio Net Draw */}
                        <div className={`rounded-xl p-3 border ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
                            <div className={`text-[11px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                <Wallet size={12} className="text-amber-500" />
                                {isHe ? 'משיכה מהתיק (נטו)' : 'Portfolio Draw (net)'}
                            </div>
                            <div className={`text-base sm:text-lg font-bold tabular-nums mt-0.5 ${(selectedRow?.monthlyNetDraw || 0) > 0 ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                {formatCurrency(selectedRow?.monthlyNetDraw || 0)}
                            </div>
                            <div className={`mt-1 text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {selectedRow?.phase === 'postBridge'
                                    ? postPlanDrawText
                                    : (isHe ? 'תקופת גשר' : 'Bridge period')}
                            </div>
                        </div>

                        {/* Combined Total Monthly Net Income */}
                        <div className={`rounded-xl p-3 border ${isLight ? 'bg-cyan-50/60 border-cyan-200 shadow-sm' : 'bg-cyan-500/10 border-cyan-400/30'}`}>
                            <div className={`text-[11px] font-medium flex items-center gap-1 ${isLight ? 'text-cyan-800' : 'text-cyan-300'}`}>
                                <CheckCircle2 size={12} />
                                {isHe ? 'סה״כ הכנסה נטו/חו׳' : 'Total Net Income/mo'}
                            </div>
                            <div className={`text-base sm:text-lg font-bold tabular-nums mt-0.5 ${isLight ? 'text-cyan-900' : 'text-white'}`}>
                                {formatCurrency(selectedTotalNetIncome)}
                            </div>
                            <div className={`mt-1 text-[10px] ${isLight ? 'text-cyan-700/80' : 'text-cyan-300/80'}`}>
                                {selectedRow?.additionalMonthly > 0
                                    ? (isHe ? `כולל ${formatCurrency(selectedRow.additionalMonthly)} הכנסה נוספת` : `Incl. ${formatCurrency(selectedRow.additionalMonthly)} other income`)
                                    : (isHe ? 'קצבאות + משיכה מהתיק' : 'Pensions + portfolio draw')}
                            </div>
                        </div>
                    </div>

                    {/* Active & Upcoming Pension Sources at Selected Age */}
                    {hasPensionSources && (selectedPension.activeSources.length > 0 || selectedPension.upcomingSources.length > 0) && (
                        <div className={`rounded-xl px-3 py-2 border text-xs space-y-1.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                            {selectedPension.activeSources.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {isHe ? `מקורות פעילים בגיל ${selectedAge}:` : `Active at ${selectedAge}:`}
                                    </span>
                                    {selectedPension.activeSources.map(s => (
                                        <span
                                            key={s.id}
                                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] tabular-nums border ${s.isNI
                                                ? (isLight ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-blue-500/15 border-blue-400/30 text-blue-300')
                                                : (isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300')}`}
                                        >
                                            <span>{s.name}:</span>
                                            <span className="font-bold">{formatCurrency(s.amount)}</span>
                                        </span>
                                    ))}
                                </div>
                            )}
                            {selectedPension.upcomingSources.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className={`text-[11px] font-medium ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                        {isHe ? 'ייכנסו בהמשך:' : 'Upcoming:'}
                                    </span>
                                    {selectedPension.upcomingSources.map(s => (
                                        <span
                                            key={s.id}
                                            className={`px-2 py-0.5 rounded-full text-[10px] border ${isLight ? 'bg-white border-slate-200 text-slate-500' : 'bg-white/5 border-white/10 text-gray-400'}`}
                                        >
                                            {s.name} ({isHe ? `גיל ${s.startAge}` : `age ${s.startAge}`})
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Milestone Summary Table */}
                    <div className={`rounded-xl border overflow-hidden ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs tabular-nums">
                                <thead>
                                    <tr className={`border-b text-[11px] ${isLight ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-white/5 border-white/10 text-gray-400'}`}>
                                        <th className="py-2 px-3 text-start font-semibold">{isHe ? 'גיל' : 'Age'}</th>
                                        <th className="py-2 px-3 text-start font-semibold">{isHe ? 'שנה' : 'Year'}</th>
                                        <th className="py-2 px-3 text-start font-semibold">{isHe ? 'יתרה נזילה' : 'Liquid Balance'}</th>
                                        <th className="py-2 px-3 text-start font-semibold">{isHe ? 'פנסיה/בט״ל' : 'Pension/NI'}</th>
                                        <th className="py-2 px-3 text-start font-semibold">
                                            {isHe ? `משיכה מהתיק${postBridgeWithdrawPct > 0 ? ` (לפחות ${postBridgeWithdrawPct}%)` : ''}` : `Portfolio Draw${postBridgeWithdrawPct > 0 ? ` (min ${postBridgeWithdrawPct}%)` : ''}`}
                                        </th>
                                        <th className="py-2 px-3 text-start font-semibold">{isHe ? 'סה״כ הכנסה נטו' : 'Total Net/mo'}</th>
                                    </tr>
                                </thead>
                                <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                                    {keyAges.map(age => {
                                        const r = getRowForAge(age);
                                        const p = getPensionBreakdownAtAge(age);
                                        const bal = r?.balance || 0;
                                        const draw = r?.monthlyNetDraw || 0;
                                        const totalNet = p.totalNet + draw + (r?.additionalMonthly || 0);
                                        const isSelected = age === selectedAge;
                                        const isCurrentEnd = age === bridgeEndAgeInt;
                                        return (
                                            <tr
                                                key={age}
                                                ref={(el) => {
                                                    if (el) rowRefs.current.set(age, el);
                                                    else rowRefs.current.delete(age);
                                                }}
                                                onClick={() => setSelectedAge(age)}
                                                className={`cursor-pointer transition-colors ${isSelected
                                                    ? (isLight ? 'bg-cyan-50/90' : 'bg-cyan-500/20')
                                                    : (isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5')}`}
                                            >
                                                <td className="py-1.5 px-3 font-bold whitespace-nowrap">
                                                    <span>{age}</span>
                                                    {isCurrentEnd && (
                                                        <span className={`ms-1.5 px-1.5 py-0.5 rounded text-[9px] font-medium ${isLight ? 'bg-slate-200 text-slate-700' : 'bg-white/15 text-gray-200'}`}>
                                                            {isHe ? 'סיום גשר' : 'Bridge end'}
                                                        </span>
                                                    )}
                                                    {age === Math.round(parseFloat(inputs?.pensionOfficialRetirementAge) || 67) && (parseFloat(inputs?.pensionForm161d?.commutationAmount) || 0) > 0 && (
                                                        <span className={`ms-1 px-1.5 py-0.5 rounded text-[9px] font-semibold ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}>
                                                            {isHe ? `+היוון ${formatCurrency(inputs.pensionForm161d.commutationAmount)}` : `+161d ${formatCurrency(inputs.pensionForm161d.commutationAmount)}`}
                                                        </span>
                                                    )}
                                                </td>
                                                <td className={`py-1.5 px-3 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{r?.year || '—'}</td>
                                                <td className={`py-1.5 px-3 font-semibold ${bal <= 0 ? 'text-rose-500' : (isLight ? 'text-slate-900' : 'text-white')}`}>
                                                    {formatCurrency(bal)}
                                                </td>
                                                <td className={`py-1.5 px-3 font-medium ${p.totalNet > 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                                    {formatCurrency(p.totalNet)}
                                                </td>
                                                <td className={`py-1.5 px-3 ${draw > 0 ? (isLight ? 'text-amber-700 font-medium' : 'text-amber-300 font-medium') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                                    {formatCurrency(draw)}
                                                </td>
                                                <td className={`py-1.5 px-3 font-bold ${totalNet > 0 ? (isLight ? 'text-cyan-800' : 'text-cyan-300') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                                    {formatCurrency(totalNet)}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
