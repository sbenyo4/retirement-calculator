import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, ShieldCheck, Check, RotateCcw, Sparkles, AlertTriangle, CheckCircle2, BookOpen } from 'lucide-react';
import { Line } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale, LinearScale,
    LineElement, PointElement, Title, Tooltip, Legend, Filler
} from 'chart.js';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDebouncedValue } from '../hooks/useDebounce';
import { calculateRetirementProjection } from '../utils/calculator';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import { HISTORICAL_CRASH_PRESETS } from '../utils/scenarioUtils';
import {
    getRetirementStartYear,
    buildCrashScenario,
    computeDualCurve,
    recommendSafeBucket,
    evaluateResilienceMatrix,
    computeCrashTimingSweep,
} from '../utils/safeBucketRecommendation';
import BucketWithdrawalsChart from './BucketWithdrawalsChart';
import CrashTimingChart from './CrashTimingChart';
import SafeBucketMonteCarloCard from './SafeBucketMonteCarloCard';

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Title, Tooltip, Legend, Filler);

export default function SafeBucketAmountModal({
    isOpen,
    onClose,
    onCancel,
    onPreview,
    onSave,
    onApplyScenario,
    inputs,
    results,
    language
}) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen, { onEscape: () => { onCancel?.(); onClose(); } });
    useBodyScrollLock(isOpen);

    const retirementStartYear = useMemo(() => getRetirementStartYear(inputs), [inputs]);
    const hasEditedRef = useRef(false);
    const [mode, setMode] = useState('auto'); // 'auto' | 'custom'
    const [amountStr, setAmountStr] = useState('');
    const [drawMode, setDrawMode] = useState('weak'); // 'weak' | 'negative' | 'drawdown' | 'first'
    const [weakOrder, setWeakOrder] = useState('chronological'); // 'chronological' | 'weakest'
    const [refillEnabled, setRefillEnabled] = useState(false);
    const [refillTaxable, setRefillTaxable] = useState(true);
    const [riskProfile, setRiskProfile] = useState('balanced'); // 'conservative' | 'balanced' | 'aggressive'
    const [stressCrashId, setStressCrashId] = useState(null); // 'bear2022' | 'gfc' | 'dotcom' | 'japan' | 'active' | null
    const [stressStartYearStr, setStressStartYearStr] = useState(() => String(retirementStartYear));
    const [appliedScenarioKey, setAppliedScenarioKey] = useState(null);

    // Freeze non-bucket inputs while modal is open so live `onPreview` updates
    // don't bounce back through `inputs` and double-trigger heavy curve/sweep memos.
    const frozenInputsRef = useRef(inputs);
    if (!isOpen || !frozenInputsRef.current) {
        frozenInputsRef.current = inputs;
    }
    const baseInputs = isOpen ? frozenInputsRef.current : inputs;

    const balanceAtRetirement = results?.balanceAtRetirement || 0;
    const autoRequired = useMemo(() => {
        if (!isOpen) return 0;
        if (results?.safeBucketAutoRequired > 0) return results.safeBucketAutoRequired;
        if (!baseInputs) return 0;
        try {
            return calculateRetirementProjection({ ...baseInputs, bucketSafeAmount: null })?.safeBucketAutoRequired || 0;
        } catch {
            return 0;
        }
    }, [isOpen, baseInputs, results?.safeBucketAutoRequired]);

    const autoCapped = Math.min(balanceAtRetirement, autoRequired);
    const totalRetYears = Math.max(0, (parseFloat(inputs?.retirementEndAge) || 0) - (parseFloat(inputs?.retirementStartAge) || 0));
    const retirementEndAge = parseFloat(inputs?.retirementEndAge) || 90;
    const effectiveStressStartYear = useMemo(() => {
        const parsed = parseInt(stressStartYearStr, 10);
        if (!isNaN(parsed) && parsed >= 2000 && parsed <= 2200) return parsed;
        return retirementStartYear;
    }, [stressStartYearStr, retirementStartYear]);
    const activeStressPreset = useMemo(() => {
        if (!stressCrashId) return null;
        if (stressCrashId === 'active' && inputs?.scenarioEnabled && inputs?.scenario?.type === 'crash') {
            return {
                id: 'active',
                he: 'תרחיש שמור',
                en: 'Saved Crash',
                customScenario: inputs.scenario,
            };
        }
        return HISTORICAL_CRASH_PRESETS.find((p) => p.id === stressCrashId) || null;
    }, [stressCrashId, inputs?.scenarioEnabled, inputs?.scenario]);

    // Exact PV-consistent mapping between Safe Bucket years and Safe Bucket amount
    // (normalized to autoCapped at totalRetYears so presets, chart X-axis, and "~X yrs" match 100%).
    const { amountForYears, yearsForAmount } = useMemo(() => {
        const nominalSafePct = parseFloat(inputs?.bucketSafeRate) || 0;
        const infPct = parseFloat(inputs?.inflationRate) || 0;
        const safeAnnualPct = infPct !== 0
            ? (((1 + nominalSafePct / 100) / (1 + infPct / 100)) - 1) * 100
            : nominalSafePct;
        const safeM = Math.pow(1 + Math.max(-99.99, safeAnnualPct) / 100, 1 / 12) - 1;
        const pvAnnuity = (yrs) => {
            const m = Math.max(0, yrs * 12);
            if (m === 0) return 0;
            return Math.abs(safeM) < 1e-9 ? m : (1 - Math.pow(1 + safeM, -m)) / safeM;
        };
        const totalPV = pvAnnuity(totalRetYears);

        const toAmt = (yrs) => {
            if (yrs <= 0 || totalPV <= 0 || autoCapped <= 0) return 0;
            if (yrs >= totalRetYears - 0.05) return Math.round(autoCapped);
            return Math.round(autoCapped * (pvAnnuity(yrs) / totalPV));
        };
        const toYrs = (amt) => {
            if (amt <= 0 || autoCapped <= 0 || totalRetYears <= 0) return 0;
            if (amt >= autoCapped) return totalRetYears;
            const targetPV = (amt / autoCapped) * totalPV;
            if (Math.abs(safeM) < 1e-9) return targetPV / 12;
            const inner = 1 - targetPV * safeM;
            return inner > 0 ? (-Math.log(inner) / Math.log(1 + safeM)) / 12 : totalRetYears;
        };
        return { amountForYears: toAmt, yearsForAmount: toYrs };
    }, [inputs?.bucketSafeRate, inputs?.inflationRate, totalRetYears, autoCapped]);

    // Initialize state on open (strictly read-only — never triggers onPreview until user edits)
    useEffect(() => {
        hasEditedRef.current = false;
        if (!isOpen) return;
        const current = inputs?.bucketSafeAmount;
        if (current !== null && current !== undefined && current !== '' && !isNaN(parseFloat(current))) {
            setMode('custom');
            setAmountStr(String(Math.round(parseFloat(current))));
        } else {
            setMode('auto');
            setAmountStr(String(Math.round(autoCapped)));
        }
        const savedDrawMode = inputs?.bucketSafeDrawMode;
        setDrawMode(['weak', 'negative', 'drawdown', 'first'].includes(savedDrawMode) ? savedDrawMode : 'weak');
        const savedWeakOrder = inputs?.bucketSafeWeakOrder;
        setWeakOrder(['chronological', 'weakest'].includes(savedWeakOrder) ? savedWeakOrder : 'chronological');
        setRefillEnabled(Boolean(inputs?.bucketSafeRefill));
        setRefillTaxable(inputs?.bucketSafeRefillTaxable !== false);

        // Only pre-select a crash if the user actually has an active crash scenario saved
        if (inputs?.scenarioEnabled && inputs?.scenario?.type === 'crash') {
            const savedRates = inputs.scenario.historicalRates;
            const matched = Array.isArray(savedRates)
                ? HISTORICAL_CRASH_PRESETS.find(
                    (p) => Array.isArray(p.historicalRates) &&
                        p.historicalRates.length === savedRates.length &&
                        p.historicalRates.every((r, i) => r === savedRates[i])
                )
                : null;
            setStressCrashId(matched ? matched.id : 'active');
            setStressStartYearStr(String(inputs.scenario.startYear || retirementStartYear));
        } else {
            setStressCrashId(null);
            setStressStartYearStr(String(retirementStartYear));
        }
    }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

    const effectiveCustomValue = useMemo(() => {
        if (mode === 'auto') return null;
        const parsed = parseFloat(amountStr);
        return isNaN(parsed) ? 0 : Math.max(0, parsed);
    }, [mode, amountStr]);

    // Debounce slider/typing updates for heavy multi-projection memos & parent preview
    const debouncedCustomValue = useDebouncedValue(effectiveCustomValue, 120);

    // Push live preview only after user edits (debounced so slider stays 60fps)
    useEffect(() => {
        if (!isOpen || !onPreview || !hasEditedRef.current) return;
        onPreview({
            bucketSafeAmount: debouncedCustomValue,
            bucketSafeDrawMode: drawMode,
            bucketSafeWeakOrder: weakOrder,
            bucketSafeRefill: refillEnabled,
            bucketSafeRefillTaxable: refillTaxable,
        });
    }, [debouncedCustomValue, drawMode, weakOrder, refillEnabled, refillTaxable, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

    const autoProjMemo = useMemo(() => {
        if (!isOpen || !baseInputs) return null;
        try {
            return calculateRetirementProjection({
                ...baseInputs,
                bucketSafeAmount: null,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refillEnabled,
                bucketSafeRefillTaxable: refillTaxable,
            });
        } catch {
            return null;
        }
    }, [isOpen, baseInputs, drawMode, weakOrder, refillEnabled, refillTaxable]);

    const curProjMemo = useMemo(() => {
        if (!isOpen || !baseInputs) return null;
        if (debouncedCustomValue === null) return autoProjMemo;
        try {
            return calculateRetirementProjection({
                ...baseInputs,
                bucketSafeAmount: debouncedCustomValue,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refillEnabled,
                bucketSafeRefillTaxable: refillTaxable,
            });
        } catch {
            return null;
        }
    }, [isOpen, baseInputs, autoProjMemo, debouncedCustomValue, drawMode, weakOrder, refillEnabled, refillTaxable]);

    const comparison = useMemo(() => {
        if (!isOpen || !baseInputs || !autoProjMemo || !curProjMemo) return null;
        const retBal = curProjMemo.balanceAtRetirement || 0;
        const autoReq = autoProjMemo.safeBucketAutoRequired || 0;
        const safeBal = effectiveCustomValue === null
            ? Math.min(retBal, autoReq)
            : Math.min(retBal, effectiveCustomValue);
        const surplusBal = Math.max(0, retBal - safeBal);
        const approxYears = yearsForAmount(safeBal);

        return {
            retBal,
            autoReq,
            safeBal,
            surplusBal,
            approxYears,
            endBalance: curProjMemo.balanceAtEnd || 0,
            autoEndBalance: autoProjMemo.balanceAtEnd || 0,
            deltaEnd: (curProjMemo.balanceAtEnd || 0) - (autoProjMemo.balanceAtEnd || 0),
            ranOutAtAge: curProjMemo.ranOutAtAge ?? null,
        };
    }, [isOpen, baseInputs, autoProjMemo, curProjMemo, effectiveCustomValue, yearsForAmount]);

    // Dual-curve data: Normal Market vs Stress Crash as a function of Safe Bucket years
    const curvePoints = useMemo(() => {
        if (!isOpen || !baseInputs) return [];
        return computeDualCurve({
            inputs: baseInputs,
            totalRetYears,
            autoCapped,
            amountForYears,
            drawMode,
            weakOrder,
            refill: refillEnabled,
            refillTaxable,
            stressPreset: activeStressPreset,
            retirementStartYear: effectiveStressStartYear,
        });
    }, [isOpen, baseInputs, autoCapped, totalRetYears, amountForYears, drawMode, weakOrder, refillEnabled, refillTaxable, activeStressPreset, effectiveStressStartYear]);

    // Smart Recommendation based on dual curve + risk profile (requires an active stress crash)
    const recommendation = useMemo(() => {
        if (!isOpen || !activeStressPreset || curvePoints.length === 0) return null;
        return recommendSafeBucket({
            points: curvePoints,
            riskProfile,
            retirementEndAge,
        });
    }, [isOpen, activeStressPreset, curvePoints, riskProfile, retirementEndAge]);

    // 4-Crash Resilience Matrix for the currently selected Safe Bucket amount (debounced on slider drag)
    const resilienceMatrix = useMemo(() => {
        if (!isOpen || !baseInputs || totalRetYears <= 0) return [];
        return evaluateResilienceMatrix({
            inputs: baseInputs,
            bucketSafeAmount: debouncedCustomValue,
            drawMode,
            weakOrder,
            refill: refillEnabled,
            refillTaxable,
            retirementStartYear: effectiveStressStartYear,
        });
    }, [isOpen, baseInputs, totalRetYears, debouncedCustomValue, drawMode, weakOrder, refillEnabled, refillTaxable, effectiveStressStartYear]);

    // Year-by-year history + risk/pain metrics for the active scenario (crash if selected, else normal)
    const activeScenarioDetails = useMemo(() => {
        if (!isOpen || !baseInputs || totalRetYears <= 0) return { history: [], metrics: null };
        try {
            const scenarioOpts = {
                scenarioEnabled: Boolean(activeStressPreset),
                scenario: activeStressPreset ? buildCrashScenario(activeStressPreset, effectiveStressStartYear) : baseInputs.scenario,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refillEnabled,
                bucketSafeRefillTaxable: refillTaxable,
            };
            const curProj = calculateRetirementProjection({
                ...baseInputs,
                ...scenarioOpts,
                bucketSafeAmount: debouncedCustomValue,
            });
            const zeroProj = calculateRetirementProjection({
                ...baseInputs,
                ...scenarioOpts,
                bucketSafeAmount: 0,
            });
            return {
                history: curProj?.history || [],
                metrics: {
                    maxDrawdownPct: curProj?.maxMarketDrawdownPct || 0,
                    zeroMaxDrawdownPct: zeroProj?.maxMarketDrawdownPct || 0,
                    forcedLossSales: curProj?.forcedLossSales || 0,
                    zeroForcedLossSales: zeroProj?.forcedLossSales || 0,
                    totalTaxPaid: curProj?.totalTaxPaid || 0,
                    zeroTotalTaxPaid: zeroProj?.totalTaxPaid || 0,
                    totalRefillTaxPaid: curProj?.totalRefillTaxPaid || 0,
                },
            };
        } catch {
            return { history: [], metrics: null };
        }
    }, [isOpen, baseInputs, totalRetYears, activeStressPreset, effectiveStressStartYear, debouncedCustomValue, drawMode, weakOrder, refillEnabled, refillTaxable]);
    const activeWithdrawalHistory = activeScenarioDetails.history;
    const activeRiskMetrics = activeScenarioDetails.metrics;

    // Crash Timing Sweep: End Balance across all possible crash start years (debounced on slider drag)
    const crashTimingSweep = useMemo(() => {
        if (!isOpen || !baseInputs || !activeStressPreset || totalRetYears <= 1) return null;
        return computeCrashTimingSweep({
            inputs: baseInputs,
            stressPreset: activeStressPreset,
            retirementStartYear,
            totalRetYears,
            bucketSafeAmount: debouncedCustomValue,
            drawMode,
            weakOrder,
            refill: refillEnabled,
            refillTaxable,
        });
    }, [isOpen, baseInputs, activeStressPreset, retirementStartYear, totalRetYears, debouncedCustomValue, drawMode, weakOrder, refillEnabled, refillTaxable]);

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);
    const fmtShort = (v) => {
        const abs = Math.abs(v || 0);
        const sign = v < 0 ? '-' : '';
        const sym = isHe ? '₪' : '$';
        if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
        if (abs >= 1_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
        return `${sign}${sym}${Math.round(abs)}`;
    };

    const activeCurveIndex = useMemo(() => {
        if (curvePoints.length === 0) return -1;
        const targetAmt = effectiveCustomValue === null ? autoCapped : effectiveCustomValue;
        let bestIdx = 0;
        let bestDist = Infinity;
        curvePoints.forEach((pt, idx) => {
            const dist = Math.abs(pt.amount - targetAmt);
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = idx;
            }
        });
        return bestIdx;
    }, [curvePoints, effectiveCustomValue, autoCapped]);

    const recIdx = recommendation?.recommendedIndex ?? -1;
    const isRecommendationApplied = recIdx >= 0 && recIdx === activeCurveIndex;
    const stressLabel = activeStressPreset ? (isHe ? activeStressPreset.he : activeStressPreset.en) : '';
    const activeStressDuration = useMemo(() => {
        if (!activeStressPreset) return 0;
        const src = activeStressPreset.customScenario || activeStressPreset;
        if (Array.isArray(src.historicalRates) && src.historicalRates.length > 0) return src.historicalRates.length;
        return (src.recoveryYears ?? src.recovery ?? 0) + 1;
    }, [activeStressPreset]);
    const stressChartLabel = activeStressPreset
        ? `${stressLabel} (${effectiveStressStartYear}–${effectiveStressStartYear + Math.max(0, activeStressDuration - 1)}, ${isHe ? `${activeStressDuration} ש׳` : `${activeStressDuration}y`})`
        : '';
    const crashYearDelta = effectiveStressStartYear - retirementStartYear;
    const retirementEndYear = Math.ceil(retirementStartYear + totalRetYears);

    // Delta comparison rows: Current Choice vs 0 / Recommended / Max
    const deltaComparisonRows = useMemo(() => {
        if (!isOpen || !baseInputs || curvePoints.length === 0) return [];
        const zeroPt = curvePoints[0];
        const maxPt = curvePoints[curvePoints.length - 1];
        const recPt = recIdx >= 0 ? curvePoints[recIdx] : null;

        // Exact evaluation of the user's current choice (normal + optional active stress)
        let curNormalEnd = zeroPt.normalEnd;
        let curNormalRanOut = zeroPt.normalRanOut;
        let curStressEnd = zeroPt.stressEnd;
        let curStressRanOut = zeroPt.stressRanOut;
        try {
            const normProj = calculateRetirementProjection({
                ...baseInputs,
                scenarioEnabled: false,
                bucketSafeAmount: debouncedCustomValue,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refillEnabled,
                bucketSafeRefillTaxable: refillTaxable,
            });
            curNormalEnd = normProj?.balanceAtEnd || 0;
            curNormalRanOut = normProj?.ranOutAtAge ?? null;

            if (activeStressPreset) {
                const stProj = calculateRetirementProjection({
                    ...baseInputs,
                    scenarioEnabled: true,
                    scenario: buildCrashScenario(activeStressPreset, effectiveStressStartYear),
                    bucketSafeAmount: debouncedCustomValue,
                    bucketSafeDrawMode: drawMode,
                    bucketSafeWeakOrder: weakOrder,
                    bucketSafeRefill: refillEnabled,
                    bucketSafeRefillTaxable: refillTaxable,
                });
                curStressEnd = stProj?.balanceAtEnd || 0;
                curStressRanOut = stProj?.ranOutAtAge ?? null;
            }
        } catch {
            // fallback to nearest curve point
            const near = curvePoints[activeCurveIndex] || zeroPt;
            curNormalEnd = near.normalEnd;
            curStressEnd = near.stressEnd;
        }

        const curYears = comparison?.approxYears ?? (curvePoints[activeCurveIndex]?.years || 0);
        const curAmt = debouncedCustomValue === null ? Math.round(autoCapped) : Math.round(debouncedCustomValue);

        const makeRow = (id, label, years, amount, normalEnd, normalRanOut, stressEnd, stressRanOut, isAuto = false, isCurrent = false, isRec = false) => {
            const dNorm = normalEnd - curNormalEnd;
            const dNormPct = curNormalEnd > 0 ? (dNorm / curNormalEnd) * 100 : 0;
            const dStress = stressEnd - curStressEnd;
            const dStressPct = curStressEnd > 0 ? (dStress / curStressEnd) * 100 : 0;
            return {
                id, label, years, amount, isAuto, isCurrent, isRec,
                normalEnd, normalRanOut, dNorm, dNormPct,
                stressEnd, stressRanOut, dStress, dStressPct,
            };
        };

        const rows = [
            makeRow('zero', isHe ? 'בלי דלי (0)' : 'No Safe (0)', 0, 0, zeroPt.normalEnd, zeroPt.normalRanOut, zeroPt.stressEnd, zeroPt.stressRanOut, false, false, recIdx === 0),
            makeRow('current', isHe ? `הבחירה שלך (~${curYears.toFixed(1)} ש׳)` : `Your Choice (~${curYears.toFixed(1)}y)`, curYears, curAmt, curNormalEnd, curNormalRanOut, curStressEnd, curStressRanOut, debouncedCustomValue === null, true, isRecommendationApplied),
        ];

        if (recPt && !isRecommendationApplied && recIdx !== 0 && recIdx !== curvePoints.length - 1) {
            const rYrs = Number.isInteger(recPt.years) ? recPt.years : recPt.years.toFixed(1);
            rows.push(
                makeRow('rec', isHe ? `★ מומלץ (${rYrs} ש׳)` : `★ Rec (${rYrs}y)`, recPt.years, recPt.amount, recPt.normalEnd, recPt.normalRanOut, recPt.stressEnd, recPt.stressRanOut, recPt.isMax, false, true)
            );
        }

        const maxYrs = Number.isInteger(maxPt.years) ? maxPt.years : maxPt.years.toFixed(1);
        rows.push(
            makeRow('max', isHe ? `מקסימום (${maxYrs} ש׳)` : `Max (${maxYrs}y)`, maxPt.years, maxPt.amount, maxPt.normalEnd, maxPt.normalRanOut, maxPt.stressEnd, maxPt.stressRanOut, true, false, recIdx === curvePoints.length - 1)
        );

        return rows;
    }, [isOpen, baseInputs, curvePoints, recIdx, debouncedCustomValue, drawMode, weakOrder, refillEnabled, refillTaxable, activeStressPreset, effectiveStressStartYear, activeCurveIndex, comparison?.approxYears, autoCapped, isHe, isRecommendationApplied]);

    const chartData = useMemo(() => {
        const getPointColor = (i, baseColor) => {
            if (i === activeCurveIndex) return '#f59e0b';
            if (i === recIdx) return '#818cf8';
            return baseColor;
        };
        const getPointBorder = (i, baseColor) => (i === activeCurveIndex || i === recIdx ? '#ffffff' : baseColor);
        const getPointRadius = (i) => (i === activeCurveIndex ? 6 : i === recIdx ? 5.5 : 2.5);
        const getPointBorderWidth = (i) => (i === activeCurveIndex || i === recIdx ? 2 : 1);

        const datasets = [
            {
                label: isHe ? 'מצב רגיל' : 'Normal Market',
                data: curvePoints.map((pt) => Math.round(pt.normalEnd)),
                borderColor: '#10b981',
                backgroundColor: isLight ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.12)',
                pointBackgroundColor: curvePoints.map((_, i) => getPointColor(i, '#10b981')),
                pointBorderColor: curvePoints.map((_, i) => getPointBorder(i, '#10b981')),
                pointBorderWidth: curvePoints.map((_, i) => getPointBorderWidth(i)),
                pointRadius: curvePoints.map((_, i) => getPointRadius(i)),
                pointHoverRadius: 6,
                tension: 0.25,
                fill: true,
            },
        ];

        if (activeStressPreset) {
            datasets.push({
                label: stressChartLabel,
                data: curvePoints.map((pt) => Math.round(pt.stressEnd)),
                borderColor: '#f43f5e',
                backgroundColor: isLight ? 'rgba(244, 63, 94, 0.06)' : 'rgba(244, 63, 94, 0.10)',
                borderDash: [5, 4],
                pointBackgroundColor: curvePoints.map((_, i) => getPointColor(i, '#f43f5e')),
                pointBorderColor: curvePoints.map((_, i) => getPointBorder(i, '#f43f5e')),
                pointBorderWidth: curvePoints.map((_, i) => getPointBorderWidth(i)),
                pointRadius: curvePoints.map((_, i) => getPointRadius(i)),
                pointHoverRadius: 6,
                tension: 0.25,
                fill: false,
            });
        }

        return {
            labels: curvePoints.map((pt) => `${Number.isInteger(pt.years) ? pt.years : pt.years.toFixed(1)}`),
            datasets,
        };
    }, [curvePoints, activeCurveIndex, recIdx, activeStressPreset, stressChartLabel, isHe, isLight]);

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
                    if (rounded >= 0 && rounded < curvePoints.length) idx = rounded;
                }
            }
            if (idx === undefined) return;
            const pt = curvePoints[idx];
            if (!pt) return;
            hasEditedRef.current = true;
            if (pt.isMax) {
                setMode('auto');
                setAmountStr(String(Math.round(autoCapped)));
            } else {
                setMode('custom');
                setAmountStr(String(Math.round(pt.amount)));
            }
        },
        plugins: {
            legend: {
                display: true,
                position: 'top',
                labels: {
                    boxWidth: 10,
                    boxHeight: 10,
                    usePointStyle: true,
                    padding: 10,
                    color: isLight ? '#475569' : '#cbd5e1',
                    font: { size: 10 },
                },
            },
            tooltip: {
                callbacks: {
                    title: (items) => {
                        const idx = items[0]?.dataIndex;
                        const pt = curvePoints[idx];
                        if (!pt) return '';
                        const yLabel = Number.isInteger(pt.years) ? pt.years : pt.years.toFixed(1);
                        const recTag = idx === recIdx ? (isHe ? ' ★ מומלץ' : ' ★ Recommended') : '';
                        return isHe
                            ? `${yLabel} שנים בדלי הבטוח (${fmt(pt.amount)})${recTag}`
                            : `${yLabel} yrs in Safe Bucket (${fmt(pt.amount)})${recTag}`;
                    },
                    label: (ctx) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y)}`,
                },
            },
        },
        scales: {
            x: {
                title: {
                    display: true,
                    text: isHe ? 'שנות דלי בטוח' : 'Safe Bucket Years',
                    color: isLight ? '#64748b' : '#94a3b8',
                    font: { size: 10 },
                },
                ticks: {
                    color: (ctx) => {
                        if (ctx.index === recIdx) return isLight ? '#4f46e5' : '#818cf8';
                        if (ctx.index === activeCurveIndex) return '#f59e0b';
                        return isLight ? '#475569' : '#94a3b8';
                    },
                    font: (ctx) => ({
                        size: 10,
                        weight: (ctx.index === recIdx || ctx.index === activeCurveIndex) ? 'bold' : 'normal',
                    }),
                },
                grid: { color: isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)' },
            },
            y: {
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 10 },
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
    }), [curvePoints, autoCapped, recIdx, activeCurveIndex, isHe, isLight]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!isOpen) return null;
    const maxSlider = Math.max(Math.round(balanceAtRetirement), Math.round(autoRequired), 100000);
    const sliderValue = Math.min(maxSlider, Math.max(0, Math.round(parseFloat(amountStr) || 0)));

    const selectAuto = () => {
        hasEditedRef.current = true;
        setMode('auto');
        setAmountStr(String(Math.round(autoCapped)));
    };

    const isAtDefault = mode === 'auto' && drawMode === 'weak' && weakOrder === 'chronological' && !refillEnabled && refillTaxable;

    const resetToDefaults = () => {
        hasEditedRef.current = true;
        setMode('auto');
        setAmountStr(String(Math.round(autoCapped)));
        setDrawMode('weak');
        setWeakOrder('chronological');
        setRefillEnabled(false);
        setRefillTaxable(true);
    };

    const selectCustom = (val) => {
        hasEditedRef.current = true;
        setMode('custom');
        setAmountStr(String(Math.max(0, Math.round(val))));
    };

    const applyRecommendation = () => {
        const pt = recommendation?.recommendedPoint;
        if (!pt) return;
        if (pt.isMax) {
            selectAuto();
        } else {
            selectCustom(pt.amount);
        }
    };

    const handleInputChange = (e) => {
        const raw = e.target.value.replace(/[^\d]/g, '');
        hasEditedRef.current = true;
        setMode('custom');
        setAmountStr(raw);
    };

    const handleSliderChange = (e) => {
        hasEditedRef.current = true;
        setMode('custom');
        setAmountStr(e.target.value);
    };

    const handleSave = () => {
        onSave?.({
            bucketSafeAmount: effectiveCustomValue,
            bucketSafeDrawMode: drawMode,
            bucketSafeWeakOrder: weakOrder,
            bucketSafeRefill: refillEnabled,
            bucketSafeRefillTaxable: refillTaxable,
        });
        onClose();
    };

    const handleCancel = () => {
        onCancel?.();
        onClose();
    };

    const presets = [
        { label: fmt(0), value: 0 },
        ...(totalRetYears >= 3 && autoCapped > 0 ? [
            { label: isHe ? '3 שנים' : '3 yrs', value: amountForYears(3) },
        ] : []),
        ...(totalRetYears >= 5 && autoCapped > 0 ? [
            { label: isHe ? '5 שנים' : '5 yrs', value: amountForYears(5) },
        ] : []),
        ...(autoCapped > 0 ? [
            { label: isHe ? '50% מהנדרש' : '50% req.', value: autoCapped * 0.5 },
            { label: isHe ? 'מקסימום נדרש' : 'Max req.', value: autoCapped, isAuto: true },
        ] : []),
    ];

    const renderRecommendationReason = () => {
        if (!recommendation) return null;
        const { recommendedPoint, costVsZero, costPctVsZero, gainVsZeroStress, savedFromDepletion } = recommendation;

        if (recommendedPoint.years === 0) {
            return isHe
                ? `פער התשואות גבוה — לפי פרופיל הסיכון עדיף להשאיר את ההון בדלי העודף.`
                : `High return spread — for this risk profile, keeping capital in Surplus wins.`;
        }
        if (savedFromDepletion) {
            return isHe
                ? `מונע התרוקנות התיק ב${stressLabel} ומציל ${fmtShort(gainVsZeroStress)}+ לעומת ₪0.`
                : `Prevents depletion in ${stressLabel} and saves +${fmtShort(gainVsZeroStress)} vs $0.`;
        }
        if (costVsZero <= 100) {
            return isHe
                ? `ללא עלות מהותית בתרחיש רגיל — מציל ${fmtShort(Math.max(0, gainVsZeroStress))}+ ב${stressLabel}.`
                : `Virtually free in normal markets — saves +${fmtShort(Math.max(0, gainVsZeroStress))} in ${stressLabel}.`;
        }
        return isHe
            ? `עולה ${fmtShort(costVsZero)} (${costPctVsZero.toFixed(1)}%) במצב רגיל, ומציל ${fmtShort(Math.max(0, gainVsZeroStress))}+ ב${stressLabel}.`
            : `Costs ${fmtShort(costVsZero)} (${costPctVsZero.toFixed(1)}%) normally, saves +${fmtShort(Math.max(0, gainVsZeroStress))} in ${stressLabel}.`;
    };

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-xl max-h-[92vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
            >
                {!isLight && (
                    <>
                        <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                        <div className="absolute inset-0 bg-white/10" />
                    </>
                )}

                {/* Header */}
                <div
                    className={`relative z-10 flex items-center justify-between px-4 py-3 border-b cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-200' : 'border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <div className={`p-1.5 rounded-lg shrink-0 ${isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}>
                            <ShieldCheck size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 className="font-bold text-sm truncate">
                                {isHe ? 'סכום הדלי הבטוח בפרישה' : 'Safe Bucket Amount at Retirement'}
                            </h3>
                            <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `מקסימום נדרש (אוטומטי): ${fmt(autoCapped)}`
                                    : `Auto max required: ${fmt(autoCapped)}`}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleCancel}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                    <div className="relative z-10 p-4 space-y-3.5 overflow-y-auto custom-scrollbar scrollbar-right [overflow-anchor:none]">
                        {/* Mode Switcher */}
                        <div className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl ${isLight ? 'bg-slate-100' : 'bg-black/25'}`}>
                            <button
                                type="button"
                                onClick={selectAuto}
                                className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors ${mode === 'auto'
                                    ? 'bg-emerald-600 text-white shadow-sm'
                                    : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                            >
                                {isHe ? 'מקסימום נדרש (אוטומטי)' : 'Max Required (Auto)'}
                            </button>
                            <button
                                type="button"
                                onClick={() => selectCustom(parseFloat(amountStr) || autoCapped)}
                                className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors ${mode === 'custom'
                                    ? 'bg-blue-600 text-white shadow-sm'
                                    : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                            >
                                {isHe ? 'סכום מותאם אישית' : 'Custom Amount'}
                            </button>
                        </div>

                        {/* Draw Mode Selector (When to draw from Safe Bucket) */}
                        <div className="space-y-1">
                            <div className={`text-[11px] font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                {isHe ? 'מתי למשוך מהדלי הבטוח?' : 'When to draw from Safe Bucket?'}
                            </div>
                            <div className={`grid grid-cols-4 gap-1 p-1 rounded-xl ${isLight ? 'bg-slate-100' : 'bg-black/25'}`}>
                                {[
                                    { id: 'weak', label: isHe ? 'בשנים חלשות' : 'Weak Years' },
                                    { id: 'negative', label: isHe ? 'רק בירידות' : 'Down Years' },
                                    { id: 'drawdown', label: isHe ? 'מתחת לשיא' : 'Below Peak' },
                                    { id: 'first', label: isHe ? 'תמיד קודם' : 'Always First' },
                                ].map((opt) => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => { hasEditedRef.current = true; setDrawMode(opt.id); }}
                                        className={`py-1.5 px-1 rounded-lg text-[10.5px] font-medium transition-colors ${drawMode === opt.id
                                            ? 'bg-indigo-600 text-white shadow-sm'
                                            : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                            <p className={`text-[10px] leading-snug ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {drawMode === 'weak'
                                    ? (isHe
                                        ? 'מושך מהדלי הבטוח כשדלי העודף נמוך מריבית הדלי הבטוח (או כשנותרו שנים שהדלי מכסה במלואן); בשנים טובות מושך מדלי העודף.'
                                        : 'Draws from Safe when Surplus return < Safe rate (or once Safe covers remaining years); draws from Surplus in good years.')
                                    : drawMode === 'negative'
                                        ? (isHe
                                            ? 'מושך מהדלי הבטוח רק בשנים שליליות (< 0%) או כשהדלי מכסה את יתרת הפרישה; בשאר השנים מושך מדלי העודף.'
                                            : 'Draws from Safe only in negative years (< 0%) or once Safe covers remaining years; draws from Surplus otherwise.')
                                        : drawMode === 'drawdown'
                                            ? (isHe
                                                ? 'מושך מהדלי הבטוח כל עוד מדד השוק של דלי העודף עדיין מתחת לשיא הקודם שלו (כולל שנות התאוששות חלקית); ברגע שחוזר לשיא — מושך מהעודף.'
                                                : 'Draws from Safe as long as the Surplus market index remains below its previous High-Water Mark (including partial recovery years).')
                                            : (isHe
                                                ? 'מושך תמיד קודם מהדלי הבטוח מהשנה הראשונה עד שמתרוקן, ורק אז עובר לדלי העודף.'
                                                : 'Always draws from Safe Bucket first from year 1 until depleted, then switches to Surplus.')}
                            </p>
                            {drawMode !== 'first' && (
                                <div className="flex items-center justify-between gap-2 pt-1">
                                    <span className={`text-[10px] font-medium shrink-0 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'אם יש יותר שנים חלשות מהדלי:' : 'If weak years exceed bucket:'}
                                    </span>
                                    <div className={`inline-flex gap-1 p-0.5 rounded-lg ${isLight ? 'bg-slate-100' : 'bg-black/25'}`}>
                                        {[
                                            { id: 'chronological', label: isHe ? 'לפי סדר (עד שנגמר)' : 'In order' },
                                            { id: 'weakest', label: isHe ? 'החלשות ביותר' : 'Weakest first' },
                                        ].map((opt) => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                onClick={() => { hasEditedRef.current = true; setWeakOrder(opt.id); }}
                                                className={`px-2 py-1 rounded-md text-[10px] font-medium transition-colors ${weakOrder === opt.id
                                                    ? 'bg-emerald-600 text-white shadow-sm'
                                                    : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {/* Annual Refill Toggle */}
                            <div className={`flex items-center justify-between gap-2 pt-1.5 mt-1 border-t flex-wrap ${isLight ? 'border-slate-200/70' : 'border-white/10'}`}>
                                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={refillEnabled}
                                        onChange={(e) => { hasEditedRef.current = true; setRefillEnabled(e.target.checked); }}
                                        className="rounded accent-emerald-500 cursor-pointer"
                                    />
                                    <span className={`text-[10.5px] font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                        {isHe ? 'מילוי מחדש שנתי בשנים טובות (Refill)' : 'Annual Refill in Good Years'}
                                    </span>
                                </label>
                                {refillEnabled && (
                                    <div className={`inline-flex gap-0.5 p-0.5 rounded-lg ${isLight ? 'bg-slate-100' : 'bg-black/25'}`}>
                                        {[
                                            { val: true, label: isHe ? 'עם אירוע מס' : 'Taxable' },
                                            { val: false, label: isHe ? 'ללא מס (שינוי מסלול)' : 'Tax-free' },
                                        ].map((opt) => (
                                            <button
                                                key={String(opt.val)}
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => { hasEditedRef.current = true; setRefillTaxable(opt.val); }}
                                                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${refillTaxable === opt.val
                                                    ? 'bg-emerald-600 text-white shadow-sm'
                                                    : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {refillEnabled && (
                                <p className={`text-[10px] leading-snug ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {refillTaxable
                                        ? (isHe
                                            ? 'בסוף כל שנה טובה שבה העודף בשיא חדש, משלים את הדלי הבטוח חזרה ליעד (כולל תשלום מס רווחי הון על חלק הרווח שהועבר).'
                                            : 'At year-end when Surplus is at a new high and outperforming Safe, refills Safe back to target (paying capital gains tax on profit sold).')
                                        : (isHe
                                            ? 'בסוף כל שנה טובה שבה העודף בשיא חדש, משלים את הדלי הבטוח חזרה ליעד ללא אירוע מס (כמו שינוי מסלול בקופת גמל).'
                                            : 'At year-end when Surplus is at a new high and outperforming Safe, refills Safe back to target tax-free (e.g. track switch).')}
                                </p>
                            )}
                        </div>

                        {/* Numeric input + presets + slider */}
                        <div className={`space-y-2.5 transition-opacity ${mode === 'auto' ? 'opacity-65' : ''}`}>
                            <div className="flex items-center gap-2">
                                <label className={`text-xs font-medium shrink-0 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                    {isHe ? 'סכום בדלי הבטוח:' : 'Safe Bucket:'}
                                </label>
                                <div className="relative flex-1">
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        value={mode === 'auto' ? String(Math.round(autoCapped)) : amountStr}
                                        onChange={handleInputChange}
                                        className={`w-full rounded-lg py-1.5 px-3 text-sm font-semibold outline-none ${isLight
                                            ? 'bg-white border border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500'
                                            : 'bg-black/30 border border-white/25 text-white focus:ring-2 focus:ring-blue-500'}`}
                                    />
                                    <span className={`absolute ${isHe ? 'left-2.5' : 'right-2.5'} top-1/2 -translate-y-1/2 text-xs opacity-60`}>
                                        {isHe ? '₪' : '$'}
                                    </span>
                                </div>
                            </div>

                            {/* Quick Presets */}
                            <div className="flex flex-wrap gap-1.5">
                                {presets.map((p, idx) => {
                                    const isPresetActive = p.isAuto
                                        ? mode === 'auto'
                                        : (mode === 'custom' && effectiveCustomValue !== null && Math.abs(effectiveCustomValue - Math.round(p.value)) <= 50);
                                    return (
                                        <button
                                            key={idx}
                                            type="button"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => p.isAuto ? selectAuto() : selectCustom(p.value)}
                                            className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors border ${isPresetActive
                                                ? 'bg-emerald-600 border-emerald-500 text-white shadow-sm'
                                                : (isLight
                                                    ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                                                    : 'bg-white/5 border-white/15 text-gray-200 hover:bg-white/15')}`}
                                        >
                                            {p.label}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Slider */}
                            <div>
                                <input
                                    type="range"
                                    min={0}
                                    max={maxSlider}
                                    step={10000}
                                    value={mode === 'auto' ? Math.round(autoCapped) : sliderValue}
                                    onChange={handleSliderChange}
                                    className="w-full accent-emerald-500 cursor-pointer"
                                />
                                <div className={`flex justify-between text-[10px] mt-0.5 ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                    <span>{fmt(0)}</span>
                                    <span>{isHe ? `יתרה בפרישה: ${fmt(maxSlider)}` : `At Retirement: ${fmt(maxSlider)}`}</span>
                                </div>
                            </div>
                        </div>

                        {/* Live Impact Strip */}
                        {comparison && (
                            <div className="grid grid-cols-3 gap-2">
                                <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-400/20'}`}>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'דלי בטוח' : 'Safe Bucket'}
                                    </div>
                                    <div className={`text-xs font-bold mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                        {fmt(comparison.safeBal)}
                                    </div>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                        {isHe ? `~${comparison.approxYears.toFixed(1)} שנים` : `~${comparison.approxYears.toFixed(1)} yrs`}
                                    </div>
                                </div>
                                <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-purple-50/70 border-purple-200' : 'bg-purple-500/10 border-purple-400/20'}`}>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'דלי עודף' : 'Surplus Bucket'}
                                    </div>
                                    <div className={`text-xs font-bold mt-0.5 ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>
                                        {fmt(comparison.surplusBal)}
                                    </div>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                        {comparison.retBal > 0 ? `${Math.round((comparison.surplusBal / comparison.retBal) * 100)}%` : '0%'}
                                    </div>
                                </div>
                                <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-blue-50/70 border-blue-200' : 'bg-blue-500/10 border-blue-400/20'}`}>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'יתרה בסיום' : 'End Balance'}
                                    </div>
                                    <div className={`text-xs font-bold mt-0.5 ${comparison.ranOutAtAge ? 'text-red-400' : (isLight ? 'text-blue-700' : 'text-blue-300')}`}>
                                        {fmt(comparison.endBalance)}
                                    </div>
                                    <div className={`text-[10px] font-medium ${Math.abs(comparison.deltaEnd) < 1 ? (isLight ? 'text-slate-400' : 'text-gray-400') : comparison.deltaEnd > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                        {Math.abs(comparison.deltaEnd) < 1
                                            ? (isHe ? 'בסיס' : 'Baseline')
                                            : `${comparison.deltaEnd > 0 ? '+' : '-'}${fmt(Math.abs(comparison.deltaEnd))}`}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Smart Recommendation Card (always mounted at stable height to prevent scroll jump) */}
                        {curvePoints.length > 0 && (
                            <div className={`rounded-xl p-3 border space-y-2 transition-opacity ${isLight ? 'bg-indigo-50/70 border-indigo-200' : 'bg-indigo-500/10 border-indigo-400/25'} ${!recommendation ? 'opacity-65' : ''}`}>
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-1.5">
                                        <Sparkles size={13} className={isLight ? 'text-indigo-600' : 'text-indigo-300'} />
                                        <span className={`text-[11px] font-bold ${isLight ? 'text-indigo-800' : 'text-indigo-200'}`}>
                                            {isHe ? 'המלצה חכמה (סיכון מול תשואה)' : 'Smart Recommendation (Risk vs Return)'}
                                        </span>
                                    </div>
                                    <div className={`inline-flex gap-0.5 p-0.5 rounded-lg ${isLight ? 'bg-white/80 border border-indigo-200' : 'bg-black/30'}`}>
                                        {[
                                            { id: 'conservative', label: isHe ? 'שמרני' : 'Conservative' },
                                            { id: 'balanced', label: isHe ? 'מאוזן' : 'Balanced' },
                                            { id: 'aggressive', label: isHe ? 'אגרסיבי' : 'Aggressive' },
                                        ].map((opt) => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => setRiskProfile(opt.id)}
                                                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${riskProfile === opt.id
                                                    ? 'bg-indigo-600 text-white shadow-sm'
                                                    : (isLight ? 'text-slate-600 hover:bg-indigo-50' : 'text-gray-300 hover:bg-white/10')}`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {recommendation ? (
                                    <div className="flex items-center justify-between gap-2 min-h-[46px]">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5 flex-wrap min-h-[20px]">
                                                <span className={`text-xs font-bold ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                                    {isHe
                                                        ? `מומלץ: ${Number.isInteger(recommendation.recommendedPoint.years) ? recommendation.recommendedPoint.years : recommendation.recommendedPoint.years.toFixed(1)} שנים`
                                                        : `Recommended: ${Number.isInteger(recommendation.recommendedPoint.years) ? recommendation.recommendedPoint.years : recommendation.recommendedPoint.years.toFixed(1)} yrs`}
                                                </span>
                                                <span className={`text-[11px] font-medium ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                                    ({fmt(recommendation.recommendedPoint.amount)})
                                                </span>
                                                {recommendation.protectionRatio !== null && recommendation.protectionRatio >= 1.2 && (
                                                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
                                                        {isHe ? `פי ${recommendation.protectionRatio.toFixed(1)} הגנה` : `${recommendation.protectionRatio.toFixed(1)}x shield`}
                                                    </span>
                                                )}
                                            </div>
                                            <p className={`text-[10.5px] mt-0.5 leading-snug min-h-[2.4em] ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                                {renderRecommendationReason()}
                                            </p>
                                        </div>

                                        <button
                                            type="button"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={applyRecommendation}
                                            disabled={isRecommendationApplied}
                                            className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${isRecommendationApplied
                                                ? (isLight ? 'bg-emerald-100 text-emerald-700 cursor-default' : 'bg-emerald-500/20 text-emerald-300 cursor-default')
                                                : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm'}`}
                                        >
                                            {isRecommendationApplied
                                                ? (isHe ? '✓ מוחל' : '✓ Applied')
                                                : (isHe ? 'החל המלצה' : 'Apply')}
                                        </button>
                                    </div>
                                ) : (
                                    <div className={`flex items-center min-h-[46px] text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-300'}`}>
                                        {isHe
                                            ? 'בחר אחד מהמשברים למטה כדי להציג עקומת משבר ולקבל המלצה מותאמת לפרופיל הסיכון.'
                                            : 'Select a crash below to plot the stress curve and get a risk-adjusted recommendation.'}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Dual-Curve Chart: Normal vs Stress Crash */}
                        {curvePoints.length > 1 && (
                            <div className={`rounded-xl p-3 border ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                                <div className="flex items-center justify-between mb-1">
                                    <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {activeStressPreset
                                            ? (isHe ? 'יתרה בסוף התקופה: מצב רגיל מול משבר' : 'End Balance: Normal vs Crash')
                                            : (isHe ? 'יתרה בסוף התקופה לפי שנות הדלי הבטוח' : 'End Balance by Safe Bucket Years')}
                                    </span>
                                    <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                        {isHe ? 'לחץ על נקודה לבחירה' : 'Click a point to select'}
                                    </span>
                                </div>
                                <div className="h-48 cursor-pointer">
                                    <Line data={chartData} options={chartOptions} />
                                </div>
                                <div className={`flex items-center justify-center gap-4 flex-wrap mt-2 pt-1.5 border-t text-[10px] ${isLight ? 'border-slate-200/80 text-slate-600' : 'border-white/10 text-gray-300'}`}>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 ring-1 ring-white inline-block" />
                                        {isHe
                                            ? `הבחירה שלך (${(comparison?.approxYears ?? 0).toFixed(1)} שנים)`
                                            : `Your choice (${(comparison?.approxYears ?? 0).toFixed(1)} yrs)`}
                                    </span>
                                    {recommendation && (
                                        <span className="inline-flex items-center gap-1.5">
                                            <span className="w-2.5 h-2.5 rounded-full bg-indigo-400 ring-1 ring-white inline-block" />
                                            {isHe
                                                ? `מומלץ (${Number.isInteger(recommendation.recommendedPoint.years) ? recommendation.recommendedPoint.years : recommendation.recommendedPoint.years.toFixed(1)} שנים)`
                                                : `Recommended (${Number.isInteger(recommendation.recommendedPoint.years) ? recommendation.recommendedPoint.years : recommendation.recommendedPoint.years.toFixed(1)} yrs)`}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Delta Comparison Table: Your Choice vs 0 / Recommended / Max */}
                        {deltaComparisonRows.length > 0 && (
                            <div className={`rounded-xl p-2.5 border space-y-1.5 ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                                <div className="flex items-center justify-between">
                                    <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {isHe ? 'השוואת הפרשים מול הבחירה שלך' : 'Delta Comparison vs Your Choice'}
                                    </span>
                                    <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                        {isHe ? 'לחץ על שורה לבחירה' : 'Click row to select'}
                                    </span>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-[10.5px] tabular-nums border-collapse">
                                        <thead>
                                            <tr className={`border-b ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-gray-400'}`}>
                                                <th className="py-1 px-1.5 text-start font-medium">{isHe ? 'חלופה' : 'Option'}</th>
                                                <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'יתרה רגילה' : 'Normal'}</th>
                                                <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'הפרש רגיל' : 'Normal Δ'}</th>
                                                {activeStressPreset && (
                                                    <>
                                                        <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'במשבר' : 'In Crash'}</th>
                                                        <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'הפרש במשבר' : 'Crash Δ'}</th>
                                                    </>
                                                )}
                                            </tr>
                                        </thead>
                                        <tbody className={`divide-y ${isLight ? 'divide-slate-200/70' : 'divide-white/5'}`}>
                                            {deltaComparisonRows.map((row) => {
                                                const formatDelta = (d, pct) => {
                                                    if (row.isCurrent) return isHe ? 'בסיס' : 'Base';
                                                    if (Math.abs(d) < 500) return '0';
                                                    const sign = d > 0 ? '+' : '';
                                                    const pctStr = Math.abs(pct) >= 0.05 ? ` (${sign}${pct.toFixed(1)}%)` : '';
                                                    return `${sign}${fmtShort(d)}${pctStr}`;
                                                };
                                                const deltaColor = (d) => {
                                                    if (row.isCurrent || Math.abs(d) < 500) return isLight ? 'text-slate-400' : 'text-gray-400';
                                                    return d > 0 ? 'text-emerald-500 font-semibold' : 'text-rose-400 font-semibold';
                                                };
                                                return (
                                                    <tr
                                                        key={row.id}
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={() => {
                                                            if (row.isCurrent) return;
                                                            if (row.isAuto) selectAuto();
                                                            else selectCustom(row.amount);
                                                        }}
                                                        className={`transition-colors ${row.isCurrent
                                                            ? (isLight ? 'bg-amber-50/90 font-semibold' : 'bg-amber-500/15 font-semibold')
                                                            : row.isRec
                                                                ? (isLight ? 'bg-indigo-50/80 hover:bg-indigo-100/70 cursor-pointer' : 'bg-indigo-500/15 hover:bg-indigo-500/25 cursor-pointer')
                                                                : (isLight ? 'hover:bg-slate-100 cursor-pointer' : 'hover:bg-white/5 cursor-pointer')}`}
                                                    >
                                                        <td className="py-1.5 px-1.5 text-start whitespace-nowrap">
                                                            <span className={row.isRec ? (isLight ? 'text-indigo-700 font-bold' : 'text-indigo-300 font-bold') : row.isCurrent ? (isLight ? 'text-amber-700' : 'text-amber-300') : ''}>
                                                                {row.label}
                                                            </span>
                                                            {row.isCurrent && row.isRec && (
                                                                <span className={`ms-1 text-[9px] px-1 py-0.5 rounded ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/30 text-indigo-200'}`}>
                                                                    ★ {isHe ? 'מומלץ' : 'Rec'}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="py-1.5 px-1.5 text-end whitespace-nowrap"><span dir="ltr" className="inline-block">{fmtShort(row.normalEnd)}</span></td>
                                                        <td className={`py-1.5 px-1.5 text-end whitespace-nowrap ${deltaColor(row.dNorm)}`}>
                                                            <span dir="ltr" className="inline-block">{formatDelta(row.dNorm, row.dNormPct)}</span>
                                                        </td>
                                                        {activeStressPreset && (
                                                            <>
                                                                <td className={`py-1.5 px-1.5 text-end whitespace-nowrap ${row.stressRanOut ? 'text-rose-400' : ''}`}>
                                                                    {row.stressRanOut
                                                                        ? (isHe ? `גיל ${Math.floor(row.stressRanOut)}` : `Age ${Math.floor(row.stressRanOut)}`)
                                                                        : <span dir="ltr" className="inline-block">{fmtShort(row.stressEnd)}</span>}
                                                                </td>
                                                                <td className={`py-1.5 px-1.5 text-end whitespace-nowrap ${deltaColor(row.dStress)}`}>
                                                                    <span dir="ltr" className="inline-block">{formatDelta(row.dStress, row.dStressPct)}</span>
                                                                </td>
                                                            </>
                                                        )}
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                        {/* 4 Historical Crashes Resilience Strip */}
                        {resilienceMatrix.length > 0 && (
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {isHe ? 'עמידות ב-4 משברים היסטוריים' : 'Resilience in 4 Historical Crashes'}
                                    </span>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        <label className="inline-flex items-center gap-1">
                                            <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                {isHe ? 'שנת משבר:' : 'Crash year:'}
                                            </span>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                value={stressStartYearStr}
                                                onChange={(e) => setStressStartYearStr(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                                                onBlur={() => setStressStartYearStr(String(effectiveStressStartYear))}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                                                        e.preventDefault();
                                                        const minY = new Date().getFullYear();
                                                        const maxY = minY + 80;
                                                        const next = effectiveStressStartYear + (e.key === 'ArrowUp' ? 1 : -1);
                                                        setStressStartYearStr(String(Math.min(maxY, Math.max(minY, next))));
                                                    }
                                                }}
                                                className={`w-14 text-center text-[11px] font-semibold tabular-nums rounded-md py-0.5 px-1 border outline-none ${isLight
                                                    ? 'bg-white border-slate-300 text-slate-800 focus:ring-1 focus:ring-blue-500'
                                                    : 'bg-black/30 border-white/25 text-white focus:ring-1 focus:ring-blue-400'}`}
                                            />
                                        </label>
                                        {crashYearDelta === 0 ? (
                                            <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                                ({isHe ? 'שנת פרישה' : 'ret. yr'})
                                            </span>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setStressStartYearStr(String(retirementStartYear))}
                                                title={isHe ? 'איפוס לשנת הפרישה' : 'Reset to retirement year'}
                                                className={`text-[10px] px-1.5 py-0.5 rounded-md transition-colors ${isLight
                                                    ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                                                    : 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'}`}
                                            >
                                                {crashYearDelta > 0
                                                    ? (isHe ? `פרישה +${crashYearDelta}` : `ret +${crashYearDelta}`)
                                                    : (isHe ? `פרישה ${crashYearDelta}` : `ret ${crashYearDelta}`)}
                                            </button>
                                        )}
                                        {stressCrashId && activeStressPreset && onApplyScenario && (() => {
                                            const curKey = `${stressCrashId}-${effectiveStressStartYear}`;
                                            const isApplied = appliedScenarioKey === curKey;
                                            return (
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => {
                                                        onApplyScenario({
                                                            scenarioEnabled: true,
                                                            scenario: buildCrashScenario(activeStressPreset, effectiveStressStartYear),
                                                        });
                                                        setAppliedScenarioKey(curKey);
                                                    }}
                                                    title={isHe ? 'החל משבר זה על התרחיש הראשי במחשבון' : 'Apply this crash to the main calculator'}
                                                    className={`inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md transition-colors whitespace-nowrap ${isApplied
                                                        ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                                        : (isLight ? 'bg-rose-100 text-rose-700 hover:bg-rose-200' : 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30')}`}
                                                >
                                                    <Check size={10} />
                                                    {isApplied
                                                        ? (isHe ? 'הוחל במחשבון' : 'Applied')
                                                        : (isHe ? 'החל על המחשבון' : 'Apply to Calc')}
                                                </button>
                                            );
                                        })()}
                                        {stressCrashId && (
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => setStressCrashId(null)}
                                                className={`inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded-md transition-colors whitespace-nowrap ${isLight
                                                    ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                                    : 'bg-white/10 text-gray-300 hover:bg-white/20'}`}
                                            >
                                                <X size={10} />
                                                {isHe ? 'הסר' : 'Clear'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                    {resilienceMatrix.map((item) => {
                                        const isActive = item.id === stressCrashId;
                                        const crashEndYr = effectiveStressStartYear + Math.max(0, (item.durationYears || 1) - 1);
                                        const extendsPastEnd = crashEndYr > retirementEndYear;
                                        return (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => setStressCrashId((prev) => (prev === item.id ? null : item.id))}
                                                className={`text-start rounded-xl p-2 border transition-all ${isActive
                                                    ? (isLight
                                                        ? 'bg-rose-50/80 border-rose-400 ring-1 ring-rose-300'
                                                        : 'bg-rose-500/15 border-rose-400/70 ring-1 ring-rose-400/40')
                                                    : (isLight
                                                        ? 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                                                        : 'bg-white/5 border-white/10 hover:bg-white/10')}`}
                                            >
                                                <div className="flex items-center justify-between gap-1">
                                                    <span className={`text-[10.5px] font-bold truncate ${isLight ? 'text-slate-700' : 'text-gray-100'}`}>
                                                        {isHe ? item.he : item.en}
                                                    </span>
                                                    {item.survived ? (
                                                        <CheckCircle2 size={12} className="text-emerald-500 shrink-0" />
                                                    ) : (
                                                        <AlertTriangle size={12} className="text-rose-500 shrink-0" />
                                                    )}
                                                </div>
                                                <div
                                                    className={`text-[9.5px] tabular-nums mt-0.5 ${extendsPastEnd
                                                        ? (isLight ? 'text-amber-600 font-medium' : 'text-amber-300 font-medium')
                                                        : (isLight ? 'text-slate-400' : 'text-gray-400')}`}
                                                    title={extendsPastEnd
                                                        ? (isHe ? `ההתאוששות נמשכת עד ${crashEndYr}, מעבר לסוף הפרישה (${retirementEndYear})` : `Recovery runs to ${crashEndYr}, past retirement end (${retirementEndYear})`)
                                                        : undefined}
                                                >
                                                    <span dir="ltr" className="inline-block">{effectiveStressStartYear}–{crashEndYr}</span>
                                                    {' · '}
                                                    {isHe ? `${item.durationYears} ש׳` : `${item.durationYears}y`}
                                                </div>
                                                <div className={`text-[11px] font-bold mt-1 tabular-nums ${item.survived ? (isLight ? 'text-slate-800' : 'text-white') : 'text-rose-400'}`}>
                                                    {item.survived
                                                        ? <span dir="ltr" className="inline-block">{fmtShort(item.endBalance)}</span>
                                                        : (isHe ? `נגמר בגיל ${Math.floor(item.ranOutAtAge)}` : `Out @ ${Math.floor(item.ranOutAtAge)}`)}
                                                </div>
                                                <div className={`text-[9.5px] mt-0.5 tabular-nums ${item.savedVsZero > 500
                                                    ? (isLight ? 'text-emerald-600 font-semibold' : 'text-emerald-400 font-semibold')
                                                    : item.savedVsZero < -500
                                                        ? 'text-rose-400'
                                                        : (isLight ? 'text-slate-400' : 'text-gray-400')}`}
                                                >
                                                    {item.savedFromDepletion
                                                        ? (isHe ? 'הציל מהתרוקנות!' : 'Saved depletion!')
                                                        : Math.abs(item.savedVsZero) > 500
                                                            ? <><span dir="ltr" className="inline-block">{item.savedVsZero > 0 ? '+' : ''}{fmtShort(item.savedVsZero)}</span> {isHe ? 'מול 0' : 'vs 0'}</>
                                                            : (isHe ? 'ללא שינוי מול 0' : 'Same as 0')}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Risk, Forced Sales & Tax Strip (Your Choice vs 0 Safe Bucket) */}
                        {activeRiskMetrics && (
                            <div className="grid grid-cols-3 gap-2">
                                {/* Max Portfolio Drawdown */}
                                <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-rose-50/60 border-rose-200/80' : 'bg-rose-500/10 border-rose-400/20'}`}>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'ירידה מקסימלית בתיק' : 'Max Drawdown'}
                                    </div>
                                    <div className={`text-xs font-bold mt-0.5 tabular-nums ${activeRiskMetrics.maxDrawdownPct > 0.1 ? (isLight ? 'text-rose-700' : 'text-rose-300') : (isLight ? 'text-emerald-700' : 'text-emerald-300')}`}>
                                        <span dir="ltr" className="inline-block">
                                            {activeRiskMetrics.maxDrawdownPct > 0.1 ? `-${activeRiskMetrics.maxDrawdownPct.toFixed(1)}%` : '0%'}
                                        </span>
                                    </div>
                                    <div className={`text-[9.5px] mt-0.5 tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {activeRiskMetrics.zeroMaxDrawdownPct - activeRiskMetrics.maxDrawdownPct > 0.2 ? (
                                            <span className="text-emerald-500 font-medium">
                                                {isHe
                                                    ? `מול -${activeRiskMetrics.zeroMaxDrawdownPct.toFixed(1)}% בלי דלי`
                                                    : `vs -${activeRiskMetrics.zeroMaxDrawdownPct.toFixed(1)}% at 0`}
                                            </span>
                                        ) : (
                                            <span>{isHe ? 'ללא ירידות שוק' : 'No market drop'}</span>
                                        )}
                                    </div>
                                </div>

                                {/* Forced Sales at a Loss */}
                                <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-amber-50/60 border-amber-200/80' : 'bg-amber-500/10 border-amber-400/20'}`}>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'מכירות בהפסד (מתחת לשיא)' : 'Forced Loss Sales'}
                                    </div>
                                    <div className={`text-xs font-bold mt-0.5 tabular-nums ${activeRiskMetrics.forcedLossSales < 500 ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : (isLight ? 'text-amber-700' : 'text-amber-300')}`}>
                                        <span dir="ltr" className="inline-block">{fmtShort(activeRiskMetrics.forcedLossSales)}</span>
                                    </div>
                                    <div className={`text-[9.5px] mt-0.5 tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {activeRiskMetrics.zeroForcedLossSales - activeRiskMetrics.forcedLossSales > 500 ? (
                                            <span className="text-emerald-500 font-medium">
                                                {isHe ? 'נחסכו ' : 'Saved '}
                                                <span dir="ltr" className="inline-block">
                                                    {fmtShort(activeRiskMetrics.zeroForcedLossSales - activeRiskMetrics.forcedLossSales)}
                                                </span>
                                            </span>
                                        ) : (
                                            <span>{isHe ? 'ללא מכירה בהפסד' : 'No loss sales'}</span>
                                        )}
                                    </div>
                                </div>

                                {/* Total Capital Gains Tax Paid */}
                                <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-white/5 border-white/15'}`}>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'סה״כ מס בפרישה' : 'Total Tax Paid'}
                                    </div>
                                    <div className={`text-xs font-bold mt-0.5 tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                        <span dir="ltr" className="inline-block">{fmtShort(activeRiskMetrics.totalTaxPaid)}</span>
                                    </div>
                                    <div className={`text-[9.5px] mt-0.5 tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {activeRiskMetrics.totalRefillTaxPaid > 500 ? (
                                            <span className="text-sky-400 font-medium">
                                                {isHe ? 'מזה Refill: ' : 'Refill: '}
                                                <span dir="ltr" className="inline-block">{fmtShort(activeRiskMetrics.totalRefillTaxPaid)}</span>
                                            </span>
                                        ) : Math.abs(activeRiskMetrics.totalTaxPaid - activeRiskMetrics.zeroTotalTaxPaid) > 500 ? (
                                            <span>
                                                <span dir="ltr" className="inline-block">
                                                    {activeRiskMetrics.totalTaxPaid - activeRiskMetrics.zeroTotalTaxPaid > 0 ? '+' : ''}
                                                    {fmtShort(activeRiskMetrics.totalTaxPaid - activeRiskMetrics.zeroTotalTaxPaid)}
                                                </span>
                                                {' '}{isHe ? 'מול 0' : 'vs 0'}
                                            </span>
                                        ) : (
                                            <span>{isHe ? 'דומה ל-0' : 'Same as 0'}</span>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Annual Buckets & Withdrawals Visualization */}
                        {activeWithdrawalHistory.length > 0 && (
                            <BucketWithdrawalsChart
                                history={activeWithdrawalHistory}
                                scenarioLabel={activeStressPreset ? stressChartLabel : (isHe ? 'מצב רגיל' : 'Normal')}
                                onSelectCrashYear={activeStressPreset ? (yr) => setStressStartYearStr(String(yr)) : undefined}
                                isHe={isHe}
                                isLight={isLight}
                                language={language}
                            />
                        )}

                        {/* Crash Timing Sensitivity Sweep (Danger Zone by Crash Start Year) */}
                        {activeStressPreset && crashTimingSweep && (
                            <CrashTimingChart
                                sweep={crashTimingSweep}
                                crashLabel={stressLabel}
                                activeCrashYear={effectiveStressStartYear}
                                onSelectYear={(yr) => setStressStartYearStr(String(yr))}
                                isHe={isHe}
                                isLight={isLight}
                                language={language}
                            />
                        )}

                        {/* On-Demand Monte Carlo Stress Comparison (200 Common Random Paths) */}
                        {deltaComparisonRows.length > 0 && (
                            <SafeBucketMonteCarloCard
                                inputs={inputs}
                                options={deltaComparisonRows}
                                retirementStartYear={retirementStartYear}
                                totalRetYears={totalRetYears}
                                drawMode={drawMode}
                                weakOrder={weakOrder}
                                refill={refillEnabled}
                                refillTaxable={refillTaxable}
                                onSelectOption={(opt) => (opt.isAuto ? selectAuto() : selectCustom(opt.amount))}
                                isHe={isHe}
                                isLight={isLight}
                            />
                        )}

                        {/* Rate Spread Diagnostic + Actionable Retirement Playbook */}
                        {comparison && curvePoints.length > 1 && (() => {
                            const safeR = parseFloat(inputs?.bucketSafeRate) || 0;
                            const surplusR = parseFloat(inputs?.bucketSurplusRate) || 0;
                            const spread = surplusR - safeR;
                            const zeroNorm = curvePoints[0]?.normalEnd || 0;
                            const maxNorm = curvePoints[curvePoints.length - 1]?.normalEnd || 0;
                            const avgCostPerYr = totalRetYears > 0 ? Math.max(0, (zeroNorm - maxNorm) / totalRetYears) : 0;
                            const avgCostPctPerYr = zeroNorm > 0 ? (avgCostPerYr / zeroNorm) * 100 : 0;
                            const verdict = spread <= 2.5 || avgCostPctPerYr < 0.35
                                ? {
                                    label: isHe ? 'ביטוח זול — כדאי דלי נדיב' : 'Cheap insurance — generous bucket pays off',
                                    cls: isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300',
                                }
                                : spread <= 4.5
                                    ? {
                                        label: isHe ? 'ביטוח מאוזן — דלי ממוקד (3–5 ש׳)' : 'Balanced spread — focused 3–5 yr bucket',
                                        cls: isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300',
                                    }
                                    : {
                                        label: isHe ? 'ביטוח יקר — דלי קצר + Refill' : 'Costly spread — short bucket + Refill',
                                        cls: isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300',
                                    };

                            const drawRuleText = drawMode === 'drawdown'
                                ? (isHe ? 'בכל חודש משוך מהעודף כל עוד השוק בשיא; אם השוק מתחת לשיא — משוך מהדלי הבטוח.' : 'Draw from Surplus while at highs; switch to Safe whenever the market is below its peak.')
                                : drawMode === 'weak'
                                    ? (isHe ? `בכל שנה משוך מהעודף כשהוא עולה מעל ${safeR}%; בשנים חלשות מ-${safeR}% — משוך מהדלי הבטוח.` : `Draw from Surplus when returns exceed ${safeR}%; switch to Safe in weaker years.`)
                                    : drawMode === 'negative'
                                        ? (isHe ? 'משוך מהעודף בכל שנה חיובית, ועבור לדלי הבטוח רק בשנים שליליות (< 0%).' : 'Draw from Surplus in positive years, switching to Safe only in down (< 0%) years.')
                                        : (isHe ? 'משוך תמיד מהדלי הבטוח תחילה (הכנסה יציבה 100%), ועבור לעודף רק לאחר שמתרוקן.' : 'Always draw from Safe first for maximum income stability, then Surplus.');

                            const refillRuleText = refillEnabled
                                ? (refillTaxable
                                    ? (isHe ? `בסוף כל שנה שהעודף בשיא חדש — השלם את הדלי הבטוח חזרה ל-${fmtShort(comparison.safeBal)} (כולל מס רווחי הון על הרווח שנמכר).` : `At year-end when Surplus hits a new high, refill Safe back to ${fmtShort(comparison.safeBal)} (paying capital gains tax on profit sold).`)
                                    : (isHe ? `בסוף כל שנה שהעודף בשיא חדש — השלם את הדלי הבטוח חזרה ל-${fmtShort(comparison.safeBal)} ללא אירוע מס (שינוי מסלול).` : `At year-end when Surplus hits a new high, refill Safe back to ${fmtShort(comparison.safeBal)} tax-free.`))
                                : (isHe ? 'ללא מילוי מחדש שנתי — הדלי הבטוח משמש ככרית הגנה חד-פעמית לאורך הפרישה.' : 'No annual refill — Safe Bucket acts as a one-time cushion over retirement.');

                            return (
                                <div className={`rounded-xl p-3 border space-y-2 ${isLight ? 'bg-emerald-50/40 border-emerald-200/80' : 'bg-emerald-500/5 border-emerald-400/20'}`}>
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <div className="flex items-center gap-1.5">
                                            <BookOpen size={13} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                                            <span className={`text-[11px] font-bold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                {isHe ? 'אבחון פער ריביות וכללי פעולה לפרישה' : 'Rate Spread & Retirement Playbook'}
                                            </span>
                                        </div>
                                        <span className={`text-[9.5px] font-semibold px-2 py-0.5 rounded-full ${verdict.cls}`}>
                                            {verdict.label}
                                        </span>
                                    </div>

                                    <div className={`text-[10.5px] tabular-nums flex items-center gap-2 flex-wrap ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        <span>
                                            {isHe ? `פער תשואות: ` : `Spread: `}
                                            <strong>{spread.toFixed(1)}%</strong> ({safeR}% {isHe ? 'מול' : 'vs'} {surplusR}%)
                                        </span>
                                        <span>•</span>
                                        <span>
                                            {isHe ? 'עלות ממוצעת לשנת הגנה: ' : 'Avg cost / yr: '}
                                            <strong><span dir="ltr" className="inline-block">{fmtShort(avgCostPerYr)}</span></strong>
                                            {avgCostPctPerYr >= 0.05 && ` (${avgCostPctPerYr.toFixed(2)}%)`}
                                        </span>
                                    </div>

                                    <ul className={`text-[10.5px] space-y-1 leading-snug list-disc ps-4 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        <li>
                                            {isHe
                                                ? `בפרישה (${retirementStartYear}): הקצה ${fmtShort(comparison.safeBal)} (~${comparison.approxYears.toFixed(1)} שנים) לדלי בטוח (${safeR}%) ו-${fmtShort(comparison.surplusBal)} לדלי עודף (${surplusR}%).`
                                                : `At retirement (${retirementStartYear}): allocate ${fmtShort(comparison.safeBal)} (~${comparison.approxYears.toFixed(1)}y) to Safe (${safeR}%) and ${fmtShort(comparison.surplusBal)} to Surplus (${surplusR}%).`}
                                        </li>
                                        <li>{drawRuleText}</li>
                                        <li>{refillRuleText}</li>
                                    </ul>
                                </div>
                            );
                        })()}
                    </div>

                    {/* Footer */}
                    <div className={`relative z-10 flex items-center justify-between gap-2 px-4 py-3 border-t ${isLight ? 'border-slate-200 bg-slate-50/60' : 'border-white/10 bg-black/15'}`}>
                        <button
                            type="button"
                            onClick={resetToDefaults}
                            disabled={isAtDefault}
                            className={`inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg transition-colors ${isAtDefault
                                ? 'opacity-40 cursor-not-allowed'
                                : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                        >
                            <RotateCcw size={13} />
                            {isHe ? 'איפוס לברירת מחדל' : 'Reset to Defaults'}
                        </button>
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                onClick={handleCancel}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${isLight ? 'bg-slate-200 text-slate-700 hover:bg-slate-300' : 'bg-white/10 text-gray-200 hover:bg-white/20'}`}
                            >
                                {isHe ? 'ביטול' : 'Cancel'}
                            </button>
                            <button
                                type="button"
                                onClick={handleSave}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                            >
                                <Check size={13} />
                                {isHe ? 'שמור' : 'Save'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>,
            document.body
            );
}
