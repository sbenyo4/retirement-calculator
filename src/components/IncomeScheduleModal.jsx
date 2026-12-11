import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Check, Loader2, RotateCcw, Save, Wallet, X } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { getProjectedAgeDate } from '../utils/dateUtils';
import { getBudgetItems } from '../utils/db';
import { buildBudgetIncomeByYear, comparePlanWithBudget } from '../utils/retirementSummary';

const BUDGET_BUFFER_PRESETS = [0, 5, 10, 15];

export function IncomeScheduleModal({ isOpen, onClose, inputs, setInputs, language, currency, startYear, endYear }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const { currentUser } = useAuth();
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(isOpen, { constrainToViewport: true, viewportMargin: 16, onEscape: onClose });
    useBodyScrollLock(isOpen);
    const isHe = language === 'he';
    const baseIncome = parseFloat(inputs.monthlyNetIncomeDesired) || 0;
    const sourceOverrides = useMemo(() => (
        inputs.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object'
            ? inputs.yearlyIncomeOverrides
            : {}
    ), [inputs.yearlyIncomeOverrides]);
    const [draft, setDraft] = useState({});
    const [budgetData, setBudgetData] = useState(null);
    const [loadingBudget, setLoadingBudget] = useState(false);
    const [bufferPctInput, setBufferPctInput] = useState('0');
    const [justAppliedBudget, setJustAppliedBudget] = useState(false);

    const years = useMemo(() => {
        const fallbackStart = new Date().getFullYear();
        const from = Number.isFinite(startYear) ? startYear : fallbackStart;
        const to = Number.isFinite(endYear) && endYear >= from ? endYear : from + 30;
        return Array.from({ length: to - from + 1 }, (_, idx) => from + idx);
    }, [startYear, endYear]);

    const retirementMonthLabels = useMemo(() => {
        const formatter = new Intl.DateTimeFormat(isHe ? 'he-IL' : 'en-US', { month: 'short' });
        const markers = {};
        const addMarker = (date, label) => {
            if (!date) return;
            const year = date.getFullYear();
            const month = formatter.format(date);
            markers[year] = markers[year] ? `${markers[year]}, ${label} ${month}` : `${label} ${month}`;
        };

        const startDate = getProjectedAgeDate(
            inputs.retirementStartAge,
            inputs.currentAge,
            inputs.birthdate,
            inputs.manualAge
        );
        const endDate = getProjectedAgeDate(
            inputs.retirementEndAge,
            inputs.currentAge,
            inputs.birthdate,
            inputs.manualAge
        );

        addMarker(startDate, isHe ? 'התחלה' : 'start');
        addMarker(endDate, isHe ? 'סיום' : 'end');
        return markers;
    }, [
        inputs.birthdate,
        inputs.currentAge,
        inputs.manualAge,
        inputs.retirementEndAge,
        inputs.retirementStartAge,
        isHe
    ]);

    useEffect(() => {
        if (!isOpen) return;
        const next = {};
        years.forEach(year => {
            const override = parseFloat(sourceOverrides[year]);
            next[year] = !isNaN(override) && override > 0 ? String(Math.round(override)) : String(Math.round(baseIncome));
        });
        setDraft(next);
        setJustAppliedBudget(false);
    }, [isOpen, years, sourceOverrides, baseIncome]);

    useEffect(() => {
        if (!isOpen) return;
        if (!currentUser?.uid) {
            setBudgetData(null);
            setLoadingBudget(false);
            return;
        }
        let cancelled = false;
        setLoadingBudget(true);
        getBudgetItems(currentUser.uid)
            .then(data => {
                if (!cancelled) setBudgetData(data);
            })
            .catch(() => {
                if (!cancelled) setBudgetData(null);
            })
            .finally(() => {
                if (!cancelled) setLoadingBudget(false);
            });
        return () => { cancelled = true; };
    }, [isOpen, currentUser?.uid]);

    const parsedBufferPct = useMemo(() => {
        const val = parseFloat(bufferPctInput);
        return Number.isFinite(val) ? Math.max(-50, Math.min(200, val)) : 0;
    }, [bufferPctInput]);

    const budgetPlan = useMemo(
        () => buildBudgetIncomeByYear(budgetData, years, { bufferPct: parsedBufferPct }),
        [budgetData, years, parsedBufferPct]
    );

    const budgetComparison = useMemo(
        () => (isOpen && budgetPlan.hasBudget ? comparePlanWithBudget(inputs, budgetPlan) : null),
        [isOpen, inputs, budgetPlan]
    );

    useEffect(() => {
        if (!justAppliedBudget) return;
        const timer = setTimeout(() => setJustAppliedBudget(false), 2000);
        return () => clearTimeout(timer);
    }, [justAppliedBudget]);

    if (!isOpen) return null;

    const format = (value) => `${currency}${Math.round(value || 0).toLocaleString()}`;
    const formatSigned = (value) => {
        const rounded = Math.round(value || 0);
        if (rounded === 0) return `${currency}0`;
        const sign = rounded > 0 ? '+' : '-';
        return `${sign}${currency}${Math.abs(rounded).toLocaleString()}`;
    };
    const changedCount = years.filter(year => Math.abs((parseFloat(draft[year]) || 0) - baseIncome) > 0.001).length;
    const averageIncome = years.length
        ? years.reduce((sum, year) => sum + (parseFloat(draft[year]) || baseIncome), 0) / years.length
        : baseIncome;

    const handleBufferInputChange = (value) => {
        if (value === '' || value === '-' || /^-?\d*\.?\d*$/.test(value)) {
            setBufferPctInput(value);
        }
    };

    const applyFromBudget = () => {
        if (!budgetPlan.hasBudget) return;
        setDraft(prev => {
            const next = { ...prev };
            years.forEach(year => {
                if (budgetPlan.byYear[year] > 0) {
                    next[year] = String(budgetPlan.byYear[year]);
                }
            });
            return next;
        });
        setJustAppliedBudget(true);
    };

    const updateYear = (year, value) => {
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            setDraft(prev => ({ ...prev, [year]: value }));
        }
    };

    const resetYear = (year) => {
        setDraft(prev => ({ ...prev, [year]: String(Math.round(baseIncome)) }));
    };

    const resetAll = () => {
        const next = {};
        years.forEach(year => { next[year] = String(Math.round(baseIncome)); });
        setDraft(next);
    };

    const save = () => {
        const overrides = {};
        years.forEach(year => {
            const amount = parseFloat(draft[year]);
            if (!isNaN(amount) && amount > 0 && Math.abs(amount - baseIncome) > 0.001) {
                overrides[year] = amount;
            }
        });
        setInputs(prev => ({
            ...prev,
            yearlyIncomeOverrides: overrides,
            yearlyIncomeOverridesParked: {},
            ...(Object.keys(overrides).length > 0 ? { targetEndBalance: '' } : {}),
        }));
        onClose();
    };

    return createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4 animate-in fade-in duration-150"
            style={overlayStyle}
            dir={isHe ? 'rtl' : 'ltr'}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                role="dialog"
                aria-modal="true"
                className={`relative w-full ${budgetPlan.hasBudget ? 'max-w-3xl' : 'max-w-2xl'} h-[min(calc(100vh-2rem),760px)] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${isLight ? 'bg-white ring-1 ring-slate-200 text-slate-900' : 'bg-slate-900 ring-1 ring-white/15 text-white'
                    }`}
                style={dragStyle}
                onClick={(e) => e.stopPropagation()}
            >
                <div
                    className={`flex items-center justify-between gap-3 px-5 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'
                        }`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-lg ${isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}>
                            <Calendar size={20} />
                        </div>
                        <div>
                            <h2 className={`text-lg font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                {isHe
                                    ? `הכנסה לפי שנים · ממוצע ${format(averageIncome)}`
                                    : `Income by Year · Avg ${format(averageIncome)}`}
                            </h2>
                            <div className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `מקור: ${format(baseIncome)} לחודש · ${changedCount} שנים שונו`
                                    : `Source: ${format(baseIncome)}/mo · ${changedCount} changed years`}
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={onClose}
                        className={`p-1.5 rounded-lg transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200' : 'text-gray-400 hover:text-white hover:bg-white/10'
                            }`}
                        aria-label={isHe ? 'סגור' : 'Close'}
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Initialize from Budget toolbar */}
                <div className={`relative z-10 px-4 py-2.5 border-b flex flex-col gap-2 ${isLight ? 'border-slate-200 bg-emerald-50/60' : 'border-white/10 bg-emerald-500/10'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <Wallet size={15} className={isLight ? 'text-emerald-600 shrink-0' : 'text-emerald-400 shrink-0'} />
                            <span className={`text-xs font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                {isHe ? 'אתחול לפי הוצאות התקציב' : 'Initialize from budget expenses'}
                            </span>
                            {loadingBudget && (
                                <Loader2 size={13} className="animate-spin text-emerald-500" />
                            )}
                            {!loadingBudget && !budgetPlan.hasBudget && (
                                <span className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? '(לא נמצאו נתוני תקציב שמורים)' : '(No saved budget data)'}
                                </span>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                {isHe ? 'מרווח ביטחון:' : 'Buffer:'}
                            </span>
                            {BUDGET_BUFFER_PRESETS.map(preset => {
                                const isActive = Math.abs(parsedBufferPct - preset) < 0.001 && bufferPctInput !== '';
                                return (
                                    <button
                                        key={preset}
                                        type="button"
                                        disabled={!budgetPlan.hasBudget}
                                        onClick={() => setBufferPctInput(String(preset))}
                                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors border ${isActive
                                            ? (isLight ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-emerald-500 text-white border-emerald-400')
                                            : (isLight ? 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100' : 'bg-white/10 text-gray-200 border-white/20 hover:bg-white/20')
                                            } ${!budgetPlan.hasBudget ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        {preset === 0 ? '0%' : `+${preset}%`}
                                    </button>
                                );
                            })}
                            <div className="relative w-16">
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={!budgetPlan.hasBudget}
                                    value={bufferPctInput}
                                    onChange={e => handleBufferInputChange(e.target.value)}
                                    aria-label={isHe ? 'אחוז תוספת מעל התקציב' : 'Percentage above budget'}
                                    className={`w-full rounded-md border py-0.5 ps-2 pe-5 text-[11px] text-center focus:outline-none focus:ring-2 focus:ring-emerald-500 ${isLight
                                        ? 'bg-white border-slate-300 text-slate-900'
                                        : 'bg-black/25 border-white/25 text-white'
                                        } ${!budgetPlan.hasBudget ? 'opacity-50 cursor-not-allowed' : ''}`}
                                />
                                <span className={`pointer-events-none absolute end-1.5 top-1/2 -translate-y-1/2 text-[11px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>%</span>
                            </div>
                            <button
                                type="button"
                                onClick={applyFromBudget}
                                disabled={!budgetPlan.hasBudget}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${budgetPlan.hasBudget
                                    ? (justAppliedBudget
                                        ? 'bg-emerald-600 text-white'
                                        : (isLight ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-emerald-500 text-white hover:bg-emerald-400'))
                                    : (isLight ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-white/10 text-gray-500 cursor-not-allowed')
                                    }`}
                            >
                                {justAppliedBudget ? <Check size={13} /> : <Wallet size={13} />}
                                {justAppliedBudget
                                    ? (isHe ? 'הוחל' : 'Applied')
                                    : (isHe ? 'החל מהתקציב' : 'Apply budget')}
                            </button>
                        </div>
                    </div>

                    {budgetPlan.hasBudget && (
                        <div className={`text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                            <span>
                                {isHe ? 'ממוצע תקציב לשנים אלו:' : 'Budget avg for these years:'}{' '}
                                <strong className={isLight ? 'text-slate-900' : 'text-white'}>{format(budgetPlan.avgRaw)}</strong>
                            </span>
                            {Math.abs(parsedBufferPct) > 0.001 && (
                                <span>
                                    → <strong className={isLight ? 'text-emerald-700' : 'text-emerald-300'}>{format(budgetPlan.avgWithBuffer)}</strong>{' '}
                                    ({parsedBufferPct > 0 ? `+${parsedBufferPct}%` : `${parsedBufferPct}%`})
                                </span>
                            )}
                            {budgetPlan.usesSavedRetirementTotals && (
                                <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>
                                    · {isHe ? 'כולל התאמות פרישה מהתקציב' : 'includes retirement budget adjustments'}
                                </span>
                            )}
                        </div>
                    )}

                    {budgetComparison && (() => {
                        const { baseline, budget, delta } = budgetComparison;
                        const deltaColor = (val, lowerIsBetter = false) => {
                            const rounded = Math.round(val || 0);
                            if (rounded === 0) return isLight ? 'text-slate-500' : 'text-gray-400';
                            const isGood = lowerIsBetter ? rounded < 0 : rounded > 0;
                            return isGood
                                ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                : (isLight ? 'text-rose-600' : 'text-rose-400');
                        };
                        const cardClass = `rounded-lg border px-2.5 py-1.5 ${isLight ? 'bg-white/90 border-slate-200' : 'bg-black/25 border-white/10'}`;
                        const subLabelClass = `text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`;
                        const budgetTag = Math.abs(parsedBufferPct) > 0.001
                            ? (isHe ? `תקציב (${parsedBufferPct > 0 ? `+${parsedBufferPct}%` : `${parsedBufferPct}%`})` : `Budget (${parsedBufferPct > 0 ? `+${parsedBufferPct}%` : `${parsedBufferPct}%`})`)
                            : (isHe ? 'לפי התקציב' : 'Budget');

                        return (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
                                <div className={cardClass}>
                                    <div className="flex items-center justify-between gap-1">
                                        <span className={`text-[10px] font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                            {isHe ? 'יתרה בסוף התקופה' : 'End Balance'}
                                        </span>
                                        <span className={`text-[11px] font-bold ${deltaColor(delta.balanceAtEnd)}`} dir="ltr">
                                            {formatSigned(delta.balanceAtEnd)}
                                        </span>
                                    </div>
                                    <div className={`mt-0.5 flex items-center justify-between text-[11px] ${subLabelClass}`}>
                                        <span>{isHe ? 'תוכנית:' : 'Plan:'} <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{format(baseline.balanceAtEnd)}</strong></span>
                                        <span>{budgetTag}: <strong className={isLight ? 'text-slate-900' : 'text-white'}>{format(budget.balanceAtEnd)}</strong></span>
                                    </div>
                                    {(baseline.ranOutAtAge !== null || budget.ranOutAtAge !== null) && (
                                        <div className={`mt-0.5 text-[10px] font-medium ${budget.ranOutAtAge !== null ? (isLight ? 'text-rose-600' : 'text-rose-400') : (isLight ? 'text-emerald-700' : 'text-emerald-400')}`}>
                                            {budget.ranOutAtAge !== null
                                                ? (isHe ? `⚠ לפי התקציב נגמר בגיל ${budget.ranOutAtAge.toFixed(1)}` : `⚠ Budget depletes at age ${budget.ranOutAtAge.toFixed(1)}`)
                                                : (isHe ? `✓ שורד עד הסוף (במקום גיל ${baseline.ranOutAtAge.toFixed(1)})` : `✓ Survives (vs age ${baseline.ranOutAtAge.toFixed(1)})`)}
                                        </div>
                                    )}
                                </div>

                                <div className={cardClass}>
                                    <div className="flex items-center justify-between gap-1">
                                        <span className={`text-[10px] font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                            {isHe ? 'הון נדרש לפרישה' : 'Required Capital'}
                                        </span>
                                        <span className={`text-[11px] font-bold ${deltaColor(delta.requiredCapitalAtRetirement, true)}`} dir="ltr">
                                            {formatSigned(delta.requiredCapitalAtRetirement)}
                                        </span>
                                    </div>
                                    <div className={`mt-0.5 flex items-center justify-between text-[11px] ${subLabelClass}`}>
                                        <span>{isHe ? 'תוכנית:' : 'Plan:'} <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{format(baseline.requiredCapitalAtRetirement)}</strong></span>
                                        <span>{budgetTag}: <strong className={isLight ? 'text-slate-900' : 'text-white'}>{format(budget.requiredCapitalAtRetirement)}</strong></span>
                                    </div>
                                </div>

                                <div className={cardClass}>
                                    <div className="flex items-center justify-between gap-1">
                                        <span className={`text-[10px] font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                            {isHe ? 'עודף / גירעון בפרישה' : 'Retirement Surplus'}
                                        </span>
                                        <span className={`text-[11px] font-bold ${deltaColor(delta.surplus)}`} dir="ltr">
                                            {formatSigned(delta.surplus)}
                                        </span>
                                    </div>
                                    <div className={`mt-0.5 flex items-center justify-between text-[11px] ${subLabelClass}`}>
                                        <span>{isHe ? 'תוכנית:' : 'Plan:'} <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{format(baseline.surplus)}</strong></span>
                                        <span>{budgetTag}: <strong className={isLight ? 'text-slate-900' : 'text-white'}>{format(budget.surplus)}</strong></span>
                                    </div>
                                </div>
                            </div>
                        );
                    })()}
                </div>

                <div className={`relative z-10 grid ${budgetPlan.hasBudget ? 'grid-cols-[0.95fr_0.6fr_0.6fr_0.8fr_1fr_auto]' : 'grid-cols-[0.7fr_1fr_1fr_auto]'} gap-2 px-4 py-2 text-[11px] font-medium border-b ${isLight ? 'text-slate-500 border-slate-200 bg-slate-50' : 'text-gray-400 border-white/10 bg-white/5'
                    }`}>
                    <span>{isHe ? 'שנה' : 'Year'}</span>
                    <span>{isHe ? 'מקור' : 'Source'}</span>
                    {budgetPlan.hasBudget && (
                        <span>{isHe ? 'תקציב' : 'Budget'}</span>
                    )}
                    <span>{isHe ? 'הכנסה' : 'Income'}</span>
                    {budgetPlan.hasBudget && (
                        <span>{isHe ? 'מול תקציב' : 'Vs. Budget'}</span>
                    )}
                    <span className="sr-only">{isHe ? 'איפוס' : 'Reset'}</span>
                </div>

                    <div className="relative z-10 flex-1 overflow-y-auto custom-scrollbar scrollbar-right px-4 py-2 space-y-1">
                        {years.map(year => {
                            const value = parseFloat(draft[year]) || 0;
                            const changed = Math.abs(value - baseIncome) > 0.001;
                            const yearBudgetRaw = budgetPlan.rawByYear[year];
                            const budgetDiff = yearBudgetRaw > 0 ? Math.round(value - yearBudgetRaw) : null;
                            const budgetDiffPct = yearBudgetRaw > 0 ? Math.round(((value - yearBudgetRaw) / yearBudgetRaw) * 1000) / 10 : null;
                            const budgetDiffColor = budgetDiff === null || budgetDiff === 0
                                ? (isLight ? 'text-slate-500' : 'text-gray-400')
                                : budgetDiff > 0
                                    ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                    : (isLight ? 'text-rose-600' : 'text-rose-400');
                            return (
                                <div
                                    key={year}
                                    className={`grid ${budgetPlan.hasBudget ? 'grid-cols-[0.95fr_0.6fr_0.6fr_0.8fr_1fr_auto]' : 'grid-cols-[0.7fr_1fr_1fr_auto]'} gap-2 items-center rounded-lg px-2 py-1.5 border ${changed
                                            ? (isLight ? 'bg-emerald-50 border-emerald-200' : 'bg-emerald-500/10 border-emerald-500/25')
                                            : (isLight ? 'bg-slate-50 border-transparent' : 'bg-white/5 border-transparent')
                                        }`}
                                >
                                    <span className="text-xs font-medium whitespace-nowrap">
                                        {year}
                                        {retirementMonthLabels[year] && (
                                            <span className={`ms-1 font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                ({retirementMonthLabels[year]})
                                            </span>
                                        )}
                                    </span>
                                    <span className={`text-xs whitespace-nowrap tabular-nums ${isLight ? 'text-gray-500' : 'text-gray-400'}`}>{format(baseIncome)}</span>
                                    {budgetPlan.hasBudget && (
                                        <span className={`text-xs whitespace-nowrap tabular-nums ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>
                                            {yearBudgetRaw > 0 ? format(yearBudgetRaw) : '—'}
                                        </span>
                                    )}
                                    <div className="relative">
                                        <span className={`absolute left-2 top-1/2 -translate-y-1/2 text-xs ${isLight ? 'text-gray-400' : 'text-gray-400'}`}>{currency}</span>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={draft[year] ?? ''}
                                            onChange={e => updateYear(year, e.target.value)}
                                            className={`w-full rounded-lg border py-1 pl-5 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${isLight
                                                    ? 'bg-white border-gray-300 text-gray-900'
                                                    : 'bg-black/20 border-white/30 text-white'
                                                }`}
                                        />
                                    </div>
                                    {budgetPlan.hasBudget && (
                                        <span
                                            className={`text-[11px] font-medium whitespace-nowrap tabular-nums ${budgetDiffColor}`}
                                            title={yearBudgetRaw > 0
                                                ? (isHe ? `תקציב לשנה זו: ${format(yearBudgetRaw)}` : `Budget for this year: ${format(yearBudgetRaw)}`)
                                                : undefined}
                                        >
                                            {budgetDiff !== null ? (
                                                <>
                                                    <bdi dir="ltr">{formatSigned(budgetDiff)}</bdi>{' '}
                                                    <bdi dir="ltr">({budgetDiffPct > 0 ? `+${budgetDiffPct}%` : `${budgetDiffPct}%`})</bdi>
                                                </>
                                            ) : '—'}
                                        </span>
                                    )}
                                    <button
                                        onClick={() => resetYear(year)}
                                        disabled={!changed}
                                        className={`p-1.5 rounded-lg transition-colors ${changed
                                                ? (isLight ? 'text-emerald-700 hover:bg-emerald-100' : 'text-emerald-300 hover:bg-white/10')
                                                : 'text-gray-400 opacity-50 cursor-not-allowed'
                                            }`}
                                        title={isHe ? 'החזר למקור' : 'Reset to source'}
                                    >
                                        <RotateCcw size={14} />
                                    </button>
                                </div>
                            );
                        })}
                    </div>

                    <div className={`relative z-10 flex items-center justify-between gap-2 p-4 border-t ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/5'}`}>
                        <button
                            onClick={resetAll}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${isLight ? 'text-gray-600 hover:bg-gray-200' : 'text-gray-300 hover:bg-white/10'
                                }`}
                        >
                            <RotateCcw size={14} />
                            {isHe ? 'החזר הכל למקור' : 'Reset all'}
                        </button>
                        <button
                            onClick={save}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
                        >
                            <Save size={14} />
                            {isHe ? 'שמור' : 'Save'}
                        </button>
                    </div>
                </div>
            </div>,
            document.body
            );
}
