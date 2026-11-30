import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, ShieldCheck, Check, RotateCcw } from 'lucide-react';
import { Line } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale, LinearScale,
    LineElement, PointElement, Title, Tooltip, Legend, Filler
} from 'chart.js';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { calculateRetirementProjection } from '../utils/calculator';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Title, Tooltip, Legend, Filler);

export default function SafeBucketAmountModal({
    isOpen,
    onClose,
    onCancel,
    onPreview,
    onSave,
    inputs,
    results,
    language
}) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen);
    useBodyScrollLock(isOpen);

    const hasEditedRef = useRef(false);
    const [mode, setMode] = useState('auto'); // 'auto' | 'custom'
    const [amountStr, setAmountStr] = useState('');
    const [drawMode, setDrawMode] = useState('weak'); // 'weak' | 'negative' | 'first'
    const [weakOrder, setWeakOrder] = useState('chronological'); // 'chronological' | 'weakest'

    const balanceAtRetirement = results?.balanceAtRetirement || 0;
    const autoRequired = useMemo(() => {
        if (results?.safeBucketAutoRequired > 0) return results.safeBucketAutoRequired;
        if (!inputs) return 0;
        try {
            return calculateRetirementProjection({ ...inputs, bucketSafeAmount: null })?.safeBucketAutoRequired || 0;
        } catch {
            return 0;
        }
    }, [inputs, results?.safeBucketAutoRequired]);

    const autoCapped = Math.min(balanceAtRetirement, autoRequired);
    const totalRetYears = Math.max(0, (parseFloat(inputs?.retirementEndAge) || 0) - (parseFloat(inputs?.retirementStartAge) || 0));

    // Exact PV-consistent mapping between Safe Bucket years and Safe Bucket amount
    // (normalized to autoCapped at totalRetYears so presets, chart X-axis, and "~X yrs" match 100%).
    const { amountForYears, yearsForAmount } = useMemo(() => {
        const safeAnnualPct = parseFloat(inputs?.bucketSafeRate) || 0;
        const safeM = Math.pow(1 + safeAnnualPct / 100, 1 / 12) - 1;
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
    }, [inputs?.bucketSafeRate, totalRetYears, autoCapped]);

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
        setDrawMode(['weak', 'negative', 'first'].includes(savedDrawMode) ? savedDrawMode : 'weak');
        const savedWeakOrder = inputs?.bucketSafeWeakOrder;
        setWeakOrder(['chronological', 'weakest'].includes(savedWeakOrder) ? savedWeakOrder : 'chronological');
    }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

    const effectiveCustomValue = useMemo(() => {
        if (mode === 'auto') return null;
        const parsed = parseFloat(amountStr);
        return isNaN(parsed) ? 0 : Math.max(0, parsed);
    }, [mode, amountStr]);

    // Push live preview only after user edits
    useEffect(() => {
        if (!isOpen || !onPreview || !hasEditedRef.current) return;
        onPreview({ bucketSafeAmount: effectiveCustomValue, bucketSafeDrawMode: drawMode, bucketSafeWeakOrder: weakOrder });
    }, [effectiveCustomValue, drawMode, weakOrder, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

    const comparison = useMemo(() => {
        if (!isOpen || !inputs) return null;
        try {
            const autoProj = calculateRetirementProjection({ ...inputs, bucketSafeAmount: null, bucketSafeDrawMode: drawMode, bucketSafeWeakOrder: weakOrder });
            const curProj = effectiveCustomValue === null
                ? autoProj
                : calculateRetirementProjection({ ...inputs, bucketSafeAmount: effectiveCustomValue, bucketSafeDrawMode: drawMode, bucketSafeWeakOrder: weakOrder });

            const retBal = curProj?.balanceAtRetirement || 0;
            const autoReq = autoProj?.safeBucketAutoRequired || 0;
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
                endBalance: curProj?.balanceAtEnd || 0,
                autoEndBalance: autoProj?.balanceAtEnd || 0,
                deltaEnd: (curProj?.balanceAtEnd || 0) - (autoProj?.balanceAtEnd || 0),
                ranOutAtAge: curProj?.ranOutAtAge ?? null,
            };
        } catch {
            return null;
        }
    }, [isOpen, inputs, effectiveCustomValue, drawMode, weakOrder, yearsForAmount]);

    // Curve data: End Balance as a function of Safe Bucket years (0 → full retirement span)
    const curvePoints = useMemo(() => {
        if (!isOpen || !inputs) return [];
        if (totalRetYears <= 0 || autoCapped <= 0) return [];

        const step = totalRetYears > 25 ? 2 : 1;
        const yearStops = [];
        for (let y = 0; y < totalRetYears; y += step) {
            yearStops.push(y);
        }
        const roundedMax = Math.round(totalRetYears * 10) / 10;
        if (yearStops.length === 0 || Math.abs(yearStops[yearStops.length - 1] - roundedMax) > 0.05) {
            yearStops.push(roundedMax);
        }

        const points = [];
        for (const yrs of yearStops) {
            const isMax = Math.abs(yrs - roundedMax) <= 0.05;
            const amt = isMax ? null : amountForYears(yrs);
            try {
                const proj = calculateRetirementProjection({ ...inputs, bucketSafeAmount: amt, bucketSafeDrawMode: drawMode, bucketSafeWeakOrder: weakOrder });
                points.push({
                    years: yrs,
                    amount: isMax ? Math.round(autoCapped) : amt,
                    isMax,
                    endBalance: proj?.balanceAtEnd || 0,
                });
            } catch {
                // skip failed point
            }
        }
        return points;
    }, [isOpen, inputs, autoCapped, totalRetYears, amountForYears, drawMode, weakOrder]);

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);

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

    const chartData = useMemo(() => ({
        labels: curvePoints.map((pt) => `${Number.isInteger(pt.years) ? pt.years : pt.years.toFixed(1)}`),
        datasets: [
            {
                label: isHe ? 'יתרה בסוף התקופה' : 'End Balance',
                data: curvePoints.map((pt) => Math.round(pt.endBalance)),
                borderColor: '#10b981',
                backgroundColor: isLight ? 'rgba(16, 185, 129, 0.12)' : 'rgba(16, 185, 129, 0.18)',
                pointBackgroundColor: curvePoints.map((_, i) => i === activeCurveIndex ? '#f59e0b' : '#10b981'),
                pointBorderColor: curvePoints.map((_, i) => i === activeCurveIndex ? '#ffffff' : '#10b981'),
                pointBorderWidth: curvePoints.map((_, i) => i === activeCurveIndex ? 2 : 1),
                pointRadius: curvePoints.map((_, i) => i === activeCurveIndex ? 6 : 3),
                pointHoverRadius: 6,
                tension: 0.25,
                fill: true,
            },
        ],
    }), [curvePoints, activeCurveIndex, isHe, isLight]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_evt, elements) => {
            if (!elements || elements.length === 0) return;
            const idx = elements[0].index;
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
            legend: { display: false },
            tooltip: {
                callbacks: {
                    title: (items) => {
                        const idx = items[0]?.dataIndex;
                        const pt = curvePoints[idx];
                        if (!pt) return '';
                        const yLabel = Number.isInteger(pt.years) ? pt.years : pt.years.toFixed(1);
                        return isHe
                            ? `${yLabel} שנים בדלי הבטוח (${fmt(pt.amount)})`
                            : `${yLabel} yrs in Safe Bucket (${fmt(pt.amount)})`;
                    },
                    label: (ctx) => `${isHe ? 'יתרה בסיום' : 'End Balance'}: ${fmt(ctx.parsed.y)}`,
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
                ticks: { color: isLight ? '#475569' : '#94a3b8', font: { size: 10 } },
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
    }), [curvePoints, autoCapped, isHe, isLight]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!isOpen) return null;
    const maxSlider = Math.max(Math.round(balanceAtRetirement), Math.round(autoRequired), 100000);
    const sliderValue = Math.min(maxSlider, Math.max(0, Math.round(parseFloat(amountStr) || 0)));

    const selectAuto = () => {
        hasEditedRef.current = true;
        setMode('auto');
        setAmountStr(String(Math.round(autoCapped)));
    };

    const selectCustom = (val) => {
        hasEditedRef.current = true;
        setMode('custom');
        setAmountStr(String(Math.max(0, Math.round(val))));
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
        onSave?.({ bucketSafeAmount: effectiveCustomValue, bucketSafeDrawMode: drawMode, bucketSafeWeakOrder: weakOrder });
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

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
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
                <div className="relative z-10 p-4 space-y-4 overflow-y-auto custom-scrollbar">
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
                        <div className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${isLight ? 'bg-slate-100' : 'bg-black/25'}`}>
                            {[
                                { id: 'weak', label: isHe ? 'בשנים חלשות' : 'Weak Years' },
                                { id: 'negative', label: isHe ? 'רק בירידות' : 'Down Years' },
                                { id: 'first', label: isHe ? 'תמיד קודם' : 'Always First' },
                            ].map((opt) => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => { hasEditedRef.current = true; setDrawMode(opt.id); }}
                                    className={`py-1.5 px-1.5 rounded-lg text-[11px] font-medium transition-colors ${drawMode === opt.id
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
                    </div>

                    {/* Numeric input + presets + slider */}
                    <div className={`space-y-3 transition-opacity ${mode === 'auto' ? 'opacity-65' : ''}`}>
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
                            {presets.map((p, idx) => (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={() => p.isAuto ? selectAuto() : selectCustom(p.value)}
                                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors border ${isLight
                                        ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                                        : 'bg-white/5 border-white/15 text-gray-200 hover:bg-white/15'}`}
                                >
                                    {p.label}
                                </button>
                            ))}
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
                        <div className="grid grid-cols-3 gap-2 pt-1">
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

                    {/* End Balance vs Safe Bucket Years Chart */}
                    {curvePoints.length > 1 && (
                        <div className={`rounded-xl p-3 border ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                            <div className="flex items-center justify-between mb-1.5">
                                <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                    {isHe ? 'יתרה בסוף התקופה לפי שנות הדלי הבטוח' : 'End Balance by Safe Bucket Years'}
                                </span>
                                <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                    {isHe ? 'לחץ על נקודה לבחירה' : 'Click a point to select'}
                                </span>
                            </div>
                            <div className="h-44 cursor-pointer">
                                <Line data={chartData} options={chartOptions} />
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className={`relative z-10 flex items-center justify-between gap-2 px-4 py-3 border-t ${isLight ? 'border-slate-200 bg-slate-50/60' : 'border-white/10 bg-black/15'}`}>
                    <button
                        type="button"
                        onClick={selectAuto}
                        disabled={mode === 'auto'}
                        className={`inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg transition-colors ${mode === 'auto'
                            ? 'opacity-40 cursor-not-allowed'
                            : (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10')}`}
                    >
                        <RotateCcw size={13} />
                        {isHe ? 'איפוס לאוטומטי' : 'Reset to Auto'}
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
