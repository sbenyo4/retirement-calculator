import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, CalendarRange, ShieldCheck, Gem, Wallet, TrendingUp, AlertTriangle, CheckCircle2, Landmark, Percent } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { calculateRetirementProjection } from '../utils/calculator';
import {
    projectCurrentPensionSource,
    getIncomeSourcesWithProvidentAnnuities,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    getNationalInsuranceSourceParameters,
    resolveContributionYears,
} from '../utils/pensionCalculator';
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

    // Annual % withdrawal from the liquid portfolio AFTER bridgeEndAge (default 0% — bridge withdrawals end at retirementEndAge)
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
        const officialAge = parseFloat(inputs.pensionOfficialRetirementAge) || 67;
        const inflationRate = parseFloat(inputs.inflationRate) || 0;
        const toRealRate = (nominal) => (
            inflationRate !== 0
                ? (((1 + (nominal || 0) / 100) / (1 + inflationRate / 100)) - 1) * 100
                : (nominal || 0)
        );
        const nominalPensionRate = parseFloat(inputs.pensionInterestRate ?? inputs.annualReturnRate) || 0;
        const realPensionRate = toRealRate(nominalPensionRate);
        const contribYears = resolveContributionYears(inputs.contributionYears);
        const familyStatus = inputs.familyStatus || 'single';
        const ignoreIncomeTest = Boolean(inputs.fiscalParameters?.ignoreIncomeTest);
        const form161d = inputs.pensionForm161d || null;
        const baseParams = inputs.fiscalParameters
            ? { ...inputs.fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest, ...(form161d ? { form161d } : {}) }
            : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest, ...(form161d ? { form161d } : {}) };

        const projected = inputs.pensionIncomeSources
            .filter(s => s && s.enabled !== false)
            .map(s => {
                if (s.currentAsset && inflationRate !== 0 && s.currentAsset.returnRate !== undefined && s.currentAsset.returnRate !== '') {
                    const realSourceRate = toRealRate(parseFloat(s.currentAsset.returnRate));
                    return projectCurrentPensionSource(
                        { ...s, currentAsset: { ...s.currentAsset, returnRate: realSourceRate } },
                        currentAge,
                        officialAge,
                        realPensionRate
                    );
                }
                return projectCurrentPensionSource(s, currentAge, officialAge, realPensionRate);
            });

        const annuitySources = getIncomeSourcesWithProvidentAnnuities(projected);
        const nonNISources = annuitySources.filter(s => s.type !== 'nationalInsurance');
        const niSource = annuitySources.find(s => s.type === 'nationalInsurance') || null;
        const niParams = getNationalInsuranceSourceParameters(niSource, baseParams);

        const startAges = new Set();
        annuitySources.forEach(s => {
            const sa = Math.round(parseFloat(s.startAge));
            if (Number.isFinite(sa) && sa >= minAge && sa <= maxAge) startAges.add(sa);
        });

        return {
            annuitySources,
            nonNISources,
            niSource,
            niParams,
            baseParams,
            contribYears,
            familyStatus,
            startAges: [...startAges].sort((a, b) => a - b),
        };
    }, [hasPensionSources, inputs, currentAge, minAge, maxAge]);

    // Build full age-by-age timeline (Phase 1: exact bridge plan up to currentEndAge; Phase 2: post-bridge growth - optional % withdrawal)
    const timelineByAge = useMemo(() => {
        const map = new Map();
        const nowYear = new Date().getFullYear();
        const hist = baseProjection?.history || [];

        // Populate Phase 1 (accumulation end + decumulation bridge up to retirementEndAge)
        for (const row of hist) {
            const ageInt = Math.round(row.age);
            if (ageInt < minAge) continue;
            const yr = row.calendarYear ?? Math.round(nowYear + (ageInt - currentAge));
            map.set(ageInt, {
                age: ageInt,
                year: yr,
                balance: Math.max(0, row.balance || 0),
                safeBucket: Math.max(0, row.safeBucket || 0),
                surplusBucket: Math.max(0, row.surplusBucket || 0),
                monthlyNetDraw: row.phase === 'decumulation' && row.yearlyNetWithdrawal != null
                    ? Math.round(row.yearlyNetWithdrawal / 12)
                    : 0,
                monthlyGrossDraw: row.phase === 'decumulation' && row.yearlyGrossWithdrawal != null
                    ? Math.round(row.yearlyGrossWithdrawal / 12)
                    : 0,
                phase: 'bridge',
            });
        }

        // Seed Phase 2 from the last bridge row (at currentEndAge)
        const lastHistRow = hist[hist.length - 1];
        let bal = Math.max(0, baseProjection?.balanceAtEnd ?? lastHistRow?.balance ?? 0);
        let safeBal = inputs?.enableBuckets ? Math.max(0, lastHistRow?.safeBucket ?? 0) : 0;
        let surplusBal = inputs?.enableBuckets ? Math.max(0, lastHistRow?.surplusBucket ?? Math.max(0, bal - safeBal)) : bal;
        // Approximate remaining cost basis ratio for post-bridge capital gains tax on optional % draw
        const initBalAtRet = baseProjection?.balanceAtRetirement || bal || 1;
        const initPrincipal = baseProjection?._accumResult?.totalPrincipal ?? baseProjection?.totalPrincipal ?? initBalAtRet * 0.6;
        let principalRatio = Math.max(0, Math.min(1, initPrincipal / initBalAtRet));

        const inflationRate = parseFloat(inputs?.inflationRate) || 0;
        const toReal = (nom) => (inflationRate !== 0 ? ((1 + nom / 100) / (1 + inflationRate / 100)) - 1 : nom / 100);
        const realSafe = toReal(parseFloat(inputs?.bucketSafeRate) || 0);
        const realSurplus = toReal(parseFloat(inputs?.bucketSurplusRate) || parseFloat(inputs?.annualReturnRate) || 0);
        const realGeneral = toReal(parseFloat(inputs?.annualReturnRate) || 0);

        const taxExemptRatio = baseProjection?.taxExemptRatio || 0;
        const generalTaxDecimal = ((parseFloat(inputs?.taxRate) || 0) / 100) * (1 - taxExemptRatio);
        const parsedSafeTax = (inputs?.bucketSafeTaxRate !== null && inputs?.bucketSafeTaxRate !== undefined && inputs?.bucketSafeTaxRate !== '')
            ? parseFloat(inputs.bucketSafeTaxRate)
            : NaN;
        const safeTaxDecimal = !isNaN(parsedSafeTax) ? Math.min(1, Math.max(0, parsedSafeTax / 100)) : generalTaxDecimal;

        const withdrawRate = Math.max(0, Math.min(100, parseFloat(postBridgeWithdrawPct) || 0)) / 100;
        const lastBridgeAge = lastHistRow ? Math.round(lastHistRow.age) : bridgeEndAgeInt;
        const lastBridgeYear = lastHistRow?.calendarYear ?? Math.round(nowYear + (lastBridgeAge - currentAge));
        const officialAgeInt = Math.round(parseFloat(inputs?.pensionOfficialRetirementAge) || 67);
        const commutationLumpSum = Math.max(0, parseFloat(inputs?.pensionForm161d?.commutationAmount) || 0);
        // When pension sources are included in the main projection and the commutation happens within
        // its horizon, the money is already in the projected balance ('pension' source: injected as a
        // lump sum; 'provident' source: part of the provident capital source) — don't add it again.
        const commutationAlreadyInProjection = Boolean(inputs?.includePensionInProjection) &&
            (parseFloat(inputs?.pensionOfficialRetirementAge) || 67) <= (parseFloat(inputs?.retirementEndAge) || 0);
        let commutationInjected = commutationAlreadyInProjection;

        const injectCommutationIfDue = (age) => {
            if (commutationLumpSum > 0 && !commutationInjected && age >= officialAgeInt) {
                const oldPrincipal = bal * principalRatio;
                bal += commutationLumpSum;
                if (inputs?.enableBuckets) surplusBal += commutationLumpSum;
                // Tax-free commutation enters as fresh post-tax principal (zero tax on principal)
                principalRatio = bal > 0 ? Math.min(1, (oldPrincipal + commutationLumpSum) / bal) : 1;
                commutationInjected = true;
            }
        };

        // At bridgeEndAge itself (e.g. 65), bridge withdrawals have ended; show 0 or optional post-bridge % draw
        injectCommutationIfDue(lastBridgeAge);
        if (map.has(lastBridgeAge)) {
            const bridgeEndEntry = map.get(lastBridgeAge);
            let endAgeGrossDraw = 0;
            let endAgeNetDraw = 0;
            if (withdrawRate > 0 && bal > 0) {
                const grossAnnual = Math.min(bal, bal * withdrawRate);
                const profitRatio = Math.max(0, Math.min(1, 1 - principalRatio));
                const safeShare = bal > 0 ? safeBal / bal : 0;
                const annualTax = inputs?.enableBuckets
                    ? (grossAnnual * safeShare * profitRatio * safeTaxDecimal + grossAnnual * (1 - safeShare) * profitRatio * generalTaxDecimal)
                    : (grossAnnual * profitRatio * generalTaxDecimal);
                endAgeGrossDraw = Math.round(grossAnnual / 12);
                endAgeNetDraw = Math.round((grossAnnual - annualTax) / 12);
                // Deduct the withdrawal from the portfolio so it does not double-count into age + 1
                if (inputs?.enableBuckets) {
                    const fromSafe = Math.min(safeBal, grossAnnual * safeShare);
                    const fromSurplus = Math.min(surplusBal, grossAnnual - fromSafe);
                    safeBal = Math.max(0, safeBal - fromSafe);
                    surplusBal = Math.max(0, surplusBal - fromSurplus);
                    bal = safeBal + surplusBal;
                } else {
                    bal = Math.max(0, bal - grossAnnual);
                }
            }
            map.set(lastBridgeAge, {
                ...bridgeEndEntry,
                balance: Math.max(0, bal),
                safeBucket: inputs?.enableBuckets ? Math.max(0, safeBal) : 0,
                surplusBucket: inputs?.enableBuckets ? Math.max(0, surplusBal) : 0,
                monthlyNetDraw: endAgeNetDraw,
                monthlyGrossDraw: endAgeGrossDraw,
                phase: 'postBridge',
            });
        }

        for (let age = lastBridgeAge + 1; age <= maxAge; age++) {
            const yr = lastBridgeYear + (age - lastBridgeAge);

            // 1. Compound portfolio by 1 year of real return
            if (inputs?.enableBuckets) {
                safeBal = Math.max(0, safeBal * (1 + realSafe));
                surplusBal = Math.max(0, surplusBal * (1 + realSurplus));
                bal = safeBal + surplusBal;
            } else {
                bal = Math.max(0, bal * (1 + realGeneral));
            }

            // Principal ratio dilutes with growth
            const blendedGrowth = inputs?.enableBuckets
                ? (bal > 0 ? ((safeBal * realSafe + surplusBal * realSurplus) / bal) : realGeneral)
                : realGeneral;
            if (1 + blendedGrowth > 0) {
                principalRatio = Math.max(0, Math.min(1, principalRatio / (1 + Math.max(0, blendedGrowth))));
            }

            // Inject tax-free Form 161d commutation into liquid portfolio at official retirement age (67)
            injectCommutationIfDue(age);

            // 2. Optional post-bridge % withdrawal (default 0% = no withdrawal after bridge ends)
            let monthlyGrossDraw = 0;
            let monthlyNetDraw = 0;
            if (withdrawRate > 0 && bal > 0) {
                const grossAnnual = bal * withdrawRate;
                const profitRatio = Math.max(0, Math.min(1, 1 - principalRatio));
                let annualTax = 0;

                if (inputs?.enableBuckets) {
                    const safeShare = bal > 0 ? safeBal / bal : 0;
                    const fromSafe = grossAnnual * safeShare;
                    const fromSurplus = grossAnnual - fromSafe;
                    annualTax = fromSafe * profitRatio * safeTaxDecimal + fromSurplus * profitRatio * generalTaxDecimal;
                    safeBal = Math.max(0, safeBal - fromSafe);
                    surplusBal = Math.max(0, surplusBal - fromSurplus);
                    bal = safeBal + surplusBal;
                } else {
                    annualTax = grossAnnual * profitRatio * generalTaxDecimal;
                    bal = Math.max(0, bal - grossAnnual);
                }

                monthlyGrossDraw = Math.round(grossAnnual / 12);
                monthlyNetDraw = Math.round((grossAnnual - annualTax) / 12);
            }

            map.set(age, {
                age,
                year: yr,
                balance: Math.max(0, bal),
                safeBucket: inputs?.enableBuckets ? Math.max(0, safeBal) : 0,
                surplusBucket: inputs?.enableBuckets ? Math.max(0, surplusBal) : 0,
                monthlyNetDraw,
                monthlyGrossDraw,
                phase: 'postBridge',
            });
        }

        return map;
    }, [baseProjection, inputs, currentAge, minAge, maxAge, bridgeEndAgeInt, postBridgeWithdrawPct]);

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
                if (isNaN(start) || age <= start) {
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
            const amt = parseFloat(s.amount) || 0;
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
    }, [pensionModel, isHe, minAge]);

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
    const selectedTotalNetIncome = selectedPension.totalNet + (selectedRow?.monthlyNetDraw || 0);
    const endRow = getRowForAge(maxAge);
    const ranOutAtAge = baseProjection?.ranOutAtAge ?? null;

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
                            <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `עד גיל ${bridgeEndAgeInt}: לפי תוכנית הגשר | החל מגיל ${bridgeEndAgeInt}: פנסיות/מנהלים + משיכה אופציונלית ב-% מהתיק`
                                    : `Up to ${bridgeEndAgeInt}: bridge plan | From ${bridgeEndAgeInt}: pensions + optional % portfolio draw`}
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
                                {isHe ? `משיכה שנתית מהתיק החל מגיל ${bridgeEndAgeInt}:` : `Annual draw from age ${bridgeEndAgeInt}:`}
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
                                        aria-label={isHe ? 'אחוז משיכה שנתית מהתיק' : 'Annual portfolio withdrawal percent'}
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
                            {inputs?.enableBuckets && selectedRow && (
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
                                    ? (postBridgeWithdrawPct > 0
                                        ? (isHe ? `${postBridgeWithdrawPct}% שנתי מהתיק` : `${postBridgeWithdrawPct}%/yr of portfolio`)
                                        : (isHe ? 'אין משיכה (סיום גשר)' : 'No draw (post-bridge)'))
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
                                {isHe ? 'קצבאות + משיכה מהתיק' : 'Pensions + portfolio draw'}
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
                                            {isHe ? `משיכה מהתיק${postBridgeWithdrawPct > 0 ? ` (${postBridgeWithdrawPct}%)` : ''}` : `Portfolio Draw${postBridgeWithdrawPct > 0 ? ` (${postBridgeWithdrawPct}%)` : ''}`}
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
                                        const totalNet = p.totalNet + draw;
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
