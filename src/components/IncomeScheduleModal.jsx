import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Check, Loader2, RotateCcw, Save, Wallet, X } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { getProjectedAgeDate } from '../utils/dateUtils';
import { getBudgetItems } from '../utils/db';
import { useBudgetTargetPct } from '../utils/budgetTargetSetting';
import { useDisplayPref } from '../utils/displayPrefs';
import { budgetInflationRate, buildBudgetIncomeByYear, comparePlanWithBudget } from '../utils/retirementSummary';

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
    const [budgetTargetPct] = useBudgetTargetPct();
    const [budgetInflationOn] = useDisplayPref('budgetInflation');
    const paramInflationRate = budgetInflationRate(inputs);
    const paramInflationPct = Math.round(paramInflationRate * 1000) / 10;
    const [includeInflation, setIncludeInflation] = useState(() => Boolean(budgetInflationOn && paramInflationRate > 0));
    const budgetTargetRatio = budgetTargetPct > 0 ? budgetTargetPct / 100 : 0.75;
    const ratioBufferPct = Math.round(((1 / budgetTargetRatio) - 1) * 1000) / 10;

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
        setIncludeInflation(Boolean(budgetInflationOn && paramInflationRate > 0));
    }, [isOpen, years, sourceOverrides, baseIncome, budgetInflationOn, paramInflationRate]);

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

    const effectiveInflationRate = includeInflation && paramInflationRate > 0 ? paramInflationRate : 0;

    const budgetPlan = useMemo(
        () => buildBudgetIncomeByYear(budgetData, years, { bufferPct: parsedBufferPct, inflationRate: effectiveInflationRate }),
        [budgetData, years, parsedBufferPct, effectiveInflationRate]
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
    const hasUnsavedChanges = years.some(year => {
        const override = parseFloat(sourceOverrides[year]);
        const initial = !isNaN(override) && override > 0 ? Math.round(override) : Math.round(baseIncome);
        const current = Math.round(parseFloat(draft[year]) || 0);
        return Math.abs(current - initial) > 0;
    });
    const overRatioCount = budgetPlan.hasBudget
        ? years.filter(year => {
            const val = parseFloat(draft[year]) || 0;
            const raw = budgetPlan.rawByYear[year];
            return raw > 0 && val > 0 && raw > val * budgetTargetRatio;
        }).length
        : 0;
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
        const isRatioPreset = Math.abs(parsedBufferPct - ratioBufferPct) < 0.05;
        setDraft(prev => {
            const next = { ...prev };
            years.forEach(year => {
                const raw = budgetPlan.rawByYear[year];
                if (isRatioPreset && raw > 0) {
                    next[year] = String(Math.ceil(raw / budgetTargetRatio));
                } else if (budgetPlan.byYear[year] > 0) {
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
                className={`relative w-full ${budgetPlan.hasBudget ? 'max-w-5xl' : 'max-w-2xl'} h-[min(calc(100vh-2rem),760px)] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${isLight ? 'bg-white ring-1 ring-slate-200 text-slate-900' : 'bg-slate-900 ring-1 ring-white/15 text-white'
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
                            {paramInflationRate > 0 && budgetPlan.hasBudget && (
                                <button
                                    type="button"
                                    onClick={() => setIncludeInflation(v => !v)}
                                    title={isHe
                                        ? `הצמדת סכומי התקציב לאינפלציה של ${paramInflationPct}% לשנה (זהה למסך התקציב והסיכום)`
                                        : `Grow budget amounts by ${paramInflationPct}%/yr inflation (matches Budget & Summary screens)`}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${includeInflation
                                        ? (isLight ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-amber-500/20 text-amber-300 border-amber-400/40')
                                        : (isLight ? 'bg-white text-slate-500 border-slate-300 hover:bg-slate-100' : 'bg-white/5 text-gray-400 border-white/15 hover:bg-white/10')
                                        }`}
                                >
                                    {includeInflation
                                        ? (isHe ? `כולל אינפלציה (${paramInflationPct}%)` : `Incl. inflation (${paramInflationPct}%)`)
                                        : (isHe ? `ללא אינפלציה (מחירי היום)` : `No inflation (today’s prices)`)}
                                </button>
                            )}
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
                            {(() => {
                                const isRatioActive = Math.abs(parsedBufferPct - ratioBufferPct) < 0.05 && bufferPctInput !== '';
                                return (
                                    <button
                                        type="button"
                                        disabled={!budgetPlan.hasBudget}
                                        onClick={() => {
                                            setBufferPctInput(String(ratioBufferPct));
                                            setDraft(prev => {
                                                const next = { ...prev };
                                                years.forEach(year => {
                                                    const raw = budgetPlan.rawByYear[year];
                                                    if (raw > 0) {
                                                        next[year] = String(Math.ceil(raw / budgetTargetRatio));
                                                    }
                                                });
                                                return next;
                                            });
                                            setJustAppliedBudget(true);
                                        }}
                                        title={isHe
                                            ? `ממלא מיד את כל השנים לפי יעד ${budgetTargetPct}% (+${ratioBufferPct}% מעל התקציב)`
                                            : `Immediately fills all years for the ${budgetTargetPct}% goal (+${ratioBufferPct}% above budget)`}
                                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors border ${isRatioActive
                                            ? (isLight ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-500 text-white border-indigo-400')
                                            : (isLight ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100' : 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30 hover:bg-indigo-500/25')
                                            } ${!budgetPlan.hasBudget ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        {isHe ? `החל יעד ${budgetTargetPct}%` : `Apply ${budgetTargetPct}%`}
                                    </button>
                                );
                            })()}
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
                                className={`inline-flex items-center justify-center gap-1 min-w-[108px] rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${budgetPlan.hasBudget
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
                            {overRatioCount > 0 && (
                                <span className={`font-semibold ${isLight ? 'text-amber-700' : 'text-amber-400'}`}>
                                    · {isHe ? `${overRatioCount} שנים מעל ${budgetTargetPct}%` : `${overRatioCount} yrs above ${budgetTargetPct}%`}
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

                <div className={`relative z-10 grid ${budgetPlan.hasBudget ? 'grid-cols-[0.9fr_0.55fr_0.55fr_0.6fr_0.75fr_0.95fr_auto]' : 'grid-cols-[0.7fr_1fr_1fr_auto]'} gap-2 px-4 py-2 text-[11px] font-medium border-b ${isLight ? 'text-slate-500 border-slate-200 bg-slate-50' : 'text-gray-400 border-white/10 bg-white/5'
                    }`}>
                    <span>{isHe ? 'שנה' : 'Year'}</span>
                    <span>{isHe ? 'מקור' : 'Source'}</span>
                    {budgetPlan.hasBudget && (
                        <span>{isHe ? 'תקציב' : 'Budget'}</span>
                    )}
                    {budgetPlan.hasBudget && (
                        <span>{isHe ? `ל-${budgetTargetPct}%` : `For ${budgetTargetPct}%`}</span>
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
                            const yearTargetForRatio = yearBudgetRaw > 0 ? Math.ceil(yearBudgetRaw / budgetTargetRatio) : null;
                            const matchesRatio = yearTargetForRatio !== null && Math.abs(value - yearTargetForRatio) <= 1;
                            const isDeficit = yearBudgetRaw > 0 && value > 0 && value < yearBudgetRaw;
                            const isOverRatio = yearBudgetRaw > 0 && value > 0 && !isDeficit && yearBudgetRaw > value * budgetTargetRatio;
                            const budgetSharePct = yearBudgetRaw > 0 && value > 0 ? Math.round((yearBudgetRaw / value) * 100) : null;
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
                                    className={`grid ${budgetPlan.hasBudget ? 'grid-cols-[0.9fr_0.55fr_0.55fr_0.6fr_0.75fr_0.95fr_auto]' : 'grid-cols-[0.7fr_1fr_1fr_auto]'} gap-2 items-center rounded-lg px-2 py-1.5 border ${changed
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
                                    {budgetPlan.hasBudget && (
                                        yearTargetForRatio !== null ? (
                                            <button
                                                type="button"
                                                onClick={() => updateYear(year, String(yearTargetForRatio))}
                                                title={isHe
                                                    ? `לחץ כדי לבחור ${format(yearTargetForRatio)} לשנת ${year} (התקציב יהיה ${budgetTargetPct}% מההכנסה)`
                                                    : `Click to set ${format(yearTargetForRatio)} for ${year} (budget will be ${budgetTargetPct}% of income)`}
                                                className={`text-start text-xs whitespace-nowrap tabular-nums px-1.5 py-0.5 rounded-md border transition-colors ${matchesRatio
                                                    ? (isLight ? 'bg-indigo-100 border-indigo-300 text-indigo-800 font-semibold' : 'bg-indigo-500/25 border-indigo-400/50 text-indigo-200 font-semibold')
                                                    : (isLight ? 'bg-white/80 border-slate-200 text-indigo-700 hover:bg-indigo-50 hover:border-indigo-300' : 'bg-white/5 border-white/10 text-indigo-300 hover:bg-indigo-500/20 hover:border-indigo-400/40')
                                                    }`}
                                            >
                                                {format(yearTargetForRatio)}
                                            </button>
                                        ) : (
                                            <span className={`text-xs ${isLight ? 'text-gray-400' : 'text-gray-500'}`}>—</span>
                                        )
                                    )}
                                    <div className="relative">
                                        <span className={`absolute left-2 top-1/2 -translate-y-1/2 text-xs ${isDeficit
                                            ? (isLight ? 'text-rose-500' : 'text-rose-400')
                                            : isOverRatio
                                                ? (isLight ? 'text-amber-600' : 'text-amber-400')
                                                : 'text-gray-400'
                                            }`}>{currency}</span>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={draft[year] ?? ''}
                                            onChange={e => updateYear(year, e.target.value)}
                                            title={isDeficit
                                                ? (isHe ? `מתחת לתקציב (${budgetSharePct}% מההכנסה · נדרש ${format(yearTargetForRatio)} ל-${budgetTargetPct}%)` : `Below budget (${budgetSharePct}% of income · needs ${format(yearTargetForRatio)} for ${budgetTargetPct}%)`)
                                                : isOverRatio
                                                    ? (isHe ? `התקציב הוא ${budgetSharePct}% מההכנסה — מעל יעד ${budgetTargetPct}% (נדרש ${format(yearTargetForRatio)})` : `Budget is ${budgetSharePct}% of income — above ${budgetTargetPct}% goal (needs ${format(yearTargetForRatio)})`)
                                                    : undefined}
                                            className={`w-full rounded-lg border py-1 pl-5 pr-2 text-xs focus:outline-none focus:ring-2 ${isDeficit
                                                ? (isLight
                                                    ? 'bg-rose-50 border-rose-400 text-rose-800 font-semibold focus:ring-rose-500'
                                                    : 'bg-rose-500/15 border-rose-400/60 text-rose-200 font-semibold focus:ring-rose-500')
                                                : isOverRatio
                                                    ? (isLight
                                                        ? 'bg-amber-50 border-amber-400 text-amber-800 font-semibold focus:ring-amber-500'
                                                        : 'bg-amber-500/15 border-amber-400/60 text-amber-200 font-semibold focus:ring-amber-500')
                                                    : (isLight
                                                        ? 'bg-white border-gray-300 text-gray-900 focus:ring-emerald-500'
                                                        : 'bg-black/20 border-white/30 text-white focus:ring-emerald-500')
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
                            type="button"
                            onClick={save}
                            className="relative inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
                        >
                            {hasUnsavedChanges && (
                                <span
                                    data-testid="income-schedule-unsaved-dot"
                                    className="absolute -top-1 -end-1 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-slate-900"
                                    title={isHe ? 'יש שינויים לא שמורים' : 'Unsaved changes'}
                                />
                            )}
                            <Save size={14} />
                            {isHe ? 'שמור' : 'Save'}
                        </button>
                    </div>
                </div>
            </div>,
            document.body
            );
}
