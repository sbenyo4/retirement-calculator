import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useDraggable } from '../hooks/useDraggable';
import { useTheme } from '../contexts/ThemeContext';
import { useThemeClasses } from '../hooks/useThemeClasses';
import { EVENT_TYPES } from '../constants';
import { X, DollarSign, Calendar, TrendingUp, TrendingDown, ChevronUp, ChevronDown, Trash2, Lock, LockOpen, Copy, RefreshCw } from 'lucide-react';
import { CustomSelect } from './common/CustomSelect';
import { getProjectedAgeDate } from '../utils/dateUtils';

const MONTHS = [
    { value: 1, labelEn: 'January', labelHe: 'ינואר' },
    { value: 2, labelEn: 'February', labelHe: 'פברואר' },
    { value: 3, labelEn: 'March', labelHe: 'מרץ' },
    { value: 4, labelEn: 'April', labelHe: 'אפריל' },
    { value: 5, labelEn: 'May', labelHe: 'מאי' },
    { value: 6, labelEn: 'June', labelHe: 'יוני' },
    { value: 7, labelEn: 'July', labelHe: 'יולי' },
    { value: 8, labelEn: 'August', labelHe: 'אוגוסט' },
    { value: 9, labelEn: 'September', labelHe: 'ספטמבר' },
    { value: 10, labelEn: 'October', labelHe: 'אוקטובר' },
    { value: 11, labelEn: 'November', labelHe: 'נובמבר' },
    { value: 12, labelEn: 'December', labelHe: 'דצמבר' }
];

/**
 * AddEventModal - Modal for adding/editing life events
 */
export default function AddEventModal({
    event = null, // If editing, pass existing event
    events = [],  // Array of all current events for duplicate validation
    onSave,
    onSaveAll, // Optional: save and apply to all profiles
    onCancel,
    t,
    language,
    currentAge,
    retirementAge,
    retirementEndAge,
    birthDate,
    onDelete // Optional callback for delete
}) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const classes = useThemeClasses();
    const { dragStyle, onDragMouseDown } = useDraggable(true, { onEscape: onCancel });
    const currency = language === 'he' ? '₪' : '$';
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;
    const toReminderDate = (year, month) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;

    // Helper to calculate age based on selected year
    const getAgeAtYear = (year) => {
        if (!currentAge || !year) return null;
        const birthYear = Math.floor(new Date().getFullYear() - currentAge);
        return parseInt(year) - birthYear;
    };

    // Returns { year, month } for a given target age, using birthDate if available
    const getDateAtAge = (targetAge) => {
        const d = getProjectedAgeDate(targetAge, currentAge, birthDate);
        if (!d) return { year: currentYear, month: currentMonth };
        return { year: d.getFullYear(), month: d.getMonth() + 1 };
    };

    // Form state - using standard initializers
    const [eventType, setEventType] = useState(event?.type || EVENT_TYPES.ONE_TIME_INCOME);
    const [startYear, setStartYear] = useState(event?.startDate?.year || currentYear);
    const [startMonth, setStartMonth] = useState(event?.startDate?.month || currentMonth);
    const [hasEndDate, setHasEndDate] = useState(!!(event?.endDate && event.endDate.year));
    const [endYear, setEndYear] = useState(event?.endDate?.year || currentYear + 1);
    const [endMonth, setEndMonth] = useState(event?.endDate?.month || currentMonth);
    const [amount, setAmount] = useState(event?.amount || '');
    // One-time expense: sold from the portfolio with capital gains tax (default) or paid from untaxed money
    const [taxable, setTaxable] = useState(event?.taxable !== false);
    const [monthlyChange, setMonthlyChange] = useState(event?.monthlyChange || '');
    const [description, setDescription] = useState(event?.description || '');
    const [linkedTo, setLinkedTo] = useState(event?.linkedTo || null);
    const [hasReminder, setHasReminder] = useState(!!event?.reminder?.date);
    const [reminderRecurringType, setReminderRecurringType] = useState(() => event?.reminder?.recurring ? (event?.reminder?.recurringType || 'monthly') : 'none');
    const [reminderDay, setReminderDay] = useState(event?.reminder?.recurringDay || 10);
    const [reminderInterval, setReminderInterval] = useState(event?.reminder?.recurringInterval || 7);

    // Derived validation state
    const isRecurring = eventType === EVENT_TYPES.INCOME_CHANGE || eventType === EVENT_TYPES.EXPENSE_CHANGE;
    const isOneTime = eventType === EVENT_TYPES.ONE_TIME_INCOME || eventType === EVENT_TYPES.ONE_TIME_EXPENSE;

    const isTitleEmpty = !description.trim();
    const isAmountInvalid = isOneTime && (!amount || parseFloat(amount) <= 0);
    const isMonthlyChangeInvalid = isRecurring && (!monthlyChange || parseFloat(monthlyChange) === 0);
    const isStartDateInvalid = !startYear || !startMonth;
    const isEndDateInvalid = isRecurring && hasEndDate && (!endYear || !endMonth);
    const isDuplicate = description.trim() && events.some(e => 
        e.description === description.trim() && 
        e.type === eventType && 
        e.id !== event?.id
    );

    const isValid = !isTitleEmpty && !isAmountInvalid && !isMonthlyChangeInvalid && !isStartDateInvalid && !isEndDateInvalid && !isDuplicate;

    // Synchronize form state when event prop changes (crucial for modal reuse)
    useEffect(() => {
        setEventType(event?.type || EVENT_TYPES.ONE_TIME_INCOME);
        setStartYear(event?.startDate?.year || currentYear);
        setStartMonth(event?.startDate?.month || currentMonth);
        setHasEndDate(!!(event?.endDate && event.endDate.year));
        setEndYear(event?.endDate?.year || currentYear + 1);
        setEndMonth(event?.endDate?.month || currentMonth);
        setAmount(event?.amount || '');
        setTaxable(event?.taxable !== false);
        setMonthlyChange(event?.monthlyChange || '');
        setDescription(event?.description || '');
        setLinkedTo(event?.linkedTo || null);
        setHasReminder(!!event?.reminder?.date);
        setReminderRecurringType(event?.reminder?.recurring ? (event?.reminder?.recurringType || 'monthly') : 'none');
        setReminderDay(event?.reminder?.recurringDay || 10);
        setReminderInterval(event?.reminder?.recurringInterval || 7);
    }, [event, currentYear, currentMonth]);


    // Update fields when event type changes
    useEffect(() => {
        // When switching between one-time and recurring,  reset amounts
        if (isRecurring && amount) {
            setMonthlyChange(amount);
            setAmount('');
        } else if (isOneTime && monthlyChange) {
            setAmount(monthlyChange);
            setMonthlyChange('');
        }
    }, [isRecurring, isOneTime, amount, monthlyChange]);

    // Validation to prevent end date before start date
    useEffect(() => {
        if (hasEndDate && endYear && startYear) {
            const startYearNum = parseInt(startYear);
            const endYearNum = parseInt(endYear);
            const startMonthNum = parseInt(startMonth);
            const endMonthNum = parseInt(endMonth);

            if (endYearNum < startYearNum || (endYearNum === startYearNum && endMonthNum < startMonthNum)) {
                setEndYear(startYearNum);
                setEndMonth(startMonthNum);
            }
        }
    }, [startYear, startMonth, endYear, endMonth, hasEndDate]);

    const buildEvent = () => ({
        ...(event || {}),
        type: eventType,
        startDate: { year: parseInt(startYear), month: parseInt(startMonth) },
        endDate: isRecurring && hasEndDate ? { year: parseInt(endYear), month: parseInt(endMonth) } : null,
        amount: isOneTime ? parseFloat(amount) : null,
        taxable: eventType === EVENT_TYPES.ONE_TIME_EXPENSE ? taxable : null,
        monthlyChange: isRecurring ? parseFloat(monthlyChange) : null,
        description,
        linkedTo,
        reminder: hasReminder
            ? {
                date: toReminderDate(parseInt(startYear), parseInt(startMonth)),
                text: event?.reminder?.text || '',
                ...(reminderRecurringType !== 'none' ? {
                    recurring: true,
                    recurringType: reminderRecurringType,
                    ...(reminderRecurringType === 'monthly' ? { recurringDay: reminderDay } : { recurringInterval: reminderInterval }),
                } : {}),
            }
            : null
    });

    const [isSaving, setIsSaving] = useState(false);

    const handleSave = async () => {
        if (!isValid || isSaving) return;
        setIsSaving(true);
        // We wrap onSave in a timeout to ensure the UI has a chance to show the loading state
        // and to decouple the modal closure from the potentially heavy re-render.
        setTimeout(() => {
            onSave(buildEvent());
            // Note: the parent will unmount this component, so we don't necessarily need to set isSaving(false) here,
            // but but it's good for robustness if onSave doesn't immediately close the modal.
        }, 10);
    };

    return createPortal(
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center z-[99999] p-4" dir={language === 'he' ? 'rtl' : 'ltr'} onClick={onCancel}>
            <div
                className={`rounded-2xl w-full max-w-lg h-[min(600px,90vh)] shadow-2xl flex flex-col relative overflow-hidden ${isLight ? 'bg-white ring-1 ring-slate-200' : 'ring-1 ring-white/15'}`}
                onClick={(e) => e.stopPropagation()}
                style={dragStyle}
            >
                {!isLight && (
                    <>
                        <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                        <div className="absolute inset-0 bg-white/10" />
                    </>
                )}
                {/* Unified Directional Container */}
                <div
                    className="relative z-10 w-full h-full flex flex-col"
                    dir={language === 'he' ? 'rtl' : 'ltr'}
                >
                    {/* Header */}
                    <div className="flex-none flex items-center justify-between p-4 border-b border-gray-200 dark:border-white/10 cursor-grab active:cursor-grabbing" onMouseDown={onDragMouseDown}>
                        <h3 className={`text-lg font-semibold ${classes.headerLabel}`}>
                            {event
                                ? (t ? t('editEvent') : 'Edit Event')
                                : (t ? t('addEvent') : 'Add Life Event')
                            }
                        </h3>
                        <button
                            onClick={onCancel}
                            className={`p-1 rounded hover:bg-gray-200 dark:hover:bg-white/10 ${classes.icon}`}
                            aria-label="Close"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>

                    {/* Scrollable Form Content */}
                    <div className="flex-grow overflow-y-auto custom-scrollbar" dir="ltr">
                        <div className="p-4 space-y-4" dir={language === 'he' ? 'rtl' : 'ltr'}>
                            {/* Event Type */}
                            <div className="space-y-2">
                                <label className={`text-xs font-medium ${classes.headerLabel}`}>
                                    {t ? t('eventType') : 'Event Type'}
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                    {[
                                        {
                                            type: EVENT_TYPES.ONE_TIME_INCOME,
                                            icon: TrendingUp,
                                            label: t ? t('oneTimeIncome') : 'One-Time Income',
                                            color: 'text-green-500',
                                            activeClass: isLight ? 'bg-green-50 border-green-500 text-green-700' : 'bg-green-500/20 border-green-500 text-green-300'
                                        },
                                        {
                                            type: EVENT_TYPES.ONE_TIME_EXPENSE,
                                            icon: TrendingDown,
                                            label: t ? t('oneTimeExpense') : 'One-Time Expense',
                                            color: 'text-red-500',
                                            activeClass: isLight ? 'bg-red-50 border-red-500 text-red-700' : 'bg-red-500/20 border-red-500 text-red-300'
                                        },
                                        {
                                            type: EVENT_TYPES.INCOME_CHANGE,
                                            icon: null,
                                            label: t ? t('incomeChange') : 'Income Change',
                                            color: 'text-blue-500',
                                            activeClass: isLight ? 'bg-blue-50 border-blue-500 text-blue-700' : 'bg-blue-500/20 border-blue-500 text-blue-300'
                                        },
                                        {
                                            type: EVENT_TYPES.EXPENSE_CHANGE,
                                            icon: null,
                                            label: t ? t('expenseChange') : 'Expense Change',
                                            color: 'text-orange-500',
                                            activeClass: isLight ? 'bg-orange-50 border-orange-500 text-orange-700' : 'bg-orange-500/20 border-orange-500 text-orange-300'
                                        }
                                    ].map(({ type, icon: Icon, label, color, activeClass }) => (
                                        <button
                                            key={type}
                                            onClick={() => setEventType(type)}
                                            className={`p-2 rounded-xl border-2 transition-all shadow-sm ${eventType === type
                                                ? activeClass
                                                : `${isLight ? 'bg-white border-gray-200 hover:border-gray-300' : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20'}`
                                                }`}
                                        >
                                            {Icon ? (
                                                <Icon className={`w-6 h-6 ${eventType === type ? 'text-current' : color} mx-auto mb-1.5`} />
                                            ) : (
                                                <div className={`w-6 h-6 ${eventType === type ? 'text-current' : color} mx-auto mb-1.5 text-lg font-bold flex items-center justify-center`}>
                                                    {currency}
                                                </div>
                                            )}
                                            <div className={`text-xs font-medium ${eventType === type ? 'text-current' : (isLight ? 'text-gray-700' : 'text-gray-200')}`}>{label}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Start Date */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <label className={`text-xs font-medium ${classes.headerLabel}`}>
                                        {t ? t('startDate') : 'Start Date'}
                                    </label>
                                    <div className="flex gap-4 items-center">
                                        {/* Unified Lock Group */}
                                        <div className="flex items-center gap-2">
                                            {/* Single Master Lock Icon */}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (linkedTo) {
                                                        setLinkedTo(null);
                                                    } else {
                                                        const rAge = parseFloat(retirementAge);
                                                        if (isNaN(rAge)) return;
                                                        const { year, month } = getDateAtAge(rAge);
                                                        setStartYear(year);
                                                        setStartMonth(month);
                                                        setLinkedTo('retirementStart');
                                                    }
                                                }}
                                                className={`transition-colors p-1 cursor-pointer ${linkedTo ? 'text-red-500 hover:text-red-600' : 'text-gray-400 hover:text-gray-600'} `}
                                                title={linkedTo ? (language === 'he' ? 'בטל נעילה' : 'Unlink Date') : (language === 'he' ? 'נעל לתאריך פרישה' : 'Lock to Retirement')}
                                            >
                                                {linkedTo ? <Lock size={14} /> : <LockOpen size={14} />}
                                            </button>

                                            {/* Separation Line */}
                                            <div className="h-4 w-px bg-gray-300 dark:bg-white/20"></div>

                                            {/* Retirement Start Link */}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const rAge = parseFloat(retirementAge);
                                                    if (isNaN(rAge)) return;
                                                    const { year, month } = getDateAtAge(rAge);
                                                    setStartYear(year);
                                                    setStartMonth(month);
                                                    setLinkedTo('retirementStart');
                                                }}
                                                className="text-[10px] text-blue-400 hover:text-blue-500 underline cursor-pointer transition-colors"
                                            >
                                                {language === 'he' ? 'בגיל פרישה' : 'At Retirement'}
                                            </button>

                                            {/* Retirement End Link */}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const rEndAge = parseFloat(retirementEndAge);
                                                    if (isNaN(rEndAge)) return;
                                                    const { year, month } = getDateAtAge(rEndAge);
                                                    setStartYear(year);
                                                    setStartMonth(month);
                                                    setLinkedTo('retirementEnd');
                                                }}
                                                className="text-[10px] text-blue-400 hover:text-blue-500 underline cursor-pointer transition-colors"
                                            >
                                                {language === 'he' ? 'בגיל סיום' : 'At End Age'}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <div>
                                        <div className="flex justify-between items-baseline">
                                            <label className={`text-xs ${classes.label}`}>{t ? t('year') : 'Year'}</label>
                                            {getAgeAtYear(startYear) && (
                                                <span className="text-[10px] font-bold text-amber-500">
                                                    ({t ? t('age') : 'Age'} {getAgeAtYear(startYear)})
                                                </span>
                                            )}
                                        </div>
                                        <div className="relative mt-1">
                                            <input
                                                type="number"
                                                value={startYear}
                                                onChange={(e) => {
                                                    setStartYear(e.target.value);
                                                    setLinkedTo(null);
                                                }}
                                                min={currentYear}
                                                max={currentYear + 50}
                                                className={`w-full rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 no-spinner ${language === 'he' ? 'pl-6' : 'pr-6'} ${isLight ? 'bg-white border border-gray-300 text-gray-900' : 'bg-black/20 border border-white/50 text-white'}`}
                                            />

                                            <div className={`absolute top-1 bottom-0 flex flex-col justify-center gap-0 ${language === 'he' ? 'left-1' : 'right-1'}`}>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setStartYear(prev => Math.min(parseInt(prev || currentYear) + 1, currentYear + 50));
                                                        setLinkedTo(null);
                                                    }}
                                                    className="text-gray-400 hover:text-blue-500 focus:outline-none h-3 flex items-center"
                                                >
                                                    <ChevronUp size={12} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setStartYear(prev => Math.max(parseInt(prev || currentYear) - 1, currentYear));
                                                        setLinkedTo(null);
                                                    }}
                                                    className="text-gray-400 hover:text-blue-500 focus:outline-none h-3 flex items-center"
                                                >
                                                    <ChevronDown size={12} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                    <div>
                                        <div className="flex justify-between items-baseline">
                                            <label className={`text-xs ${classes.label}`}>{t ? t('month') : 'Month'}</label>
                                        </div>
                                        <div className="mt-1">
                                            <CustomSelect
                                                value={Number(startMonth)}
                                                onChange={(val) => {
                                                    setStartMonth(Number(val));
                                                    setLinkedTo(null);
                                                }}
                                                options={MONTHS.map(m => ({
                                                    value: m.value,
                                                    label: language === 'he' ? m.labelHe : m.labelEn
                                                }))}
                                                className={`w-full ${language === 'he' ? 'text-right' : 'text-left'}`}
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* End Date Checkbox (Placed under Start Date) */}
                            {isRecurring && (
                                <div className="space-y-4">
                                    <div className="flex items-center gap-2 py-1">
                                        <input
                                            type="checkbox"
                                            id="hasEndDate"
                                            checked={hasEndDate}
                                            onChange={(e) => {
                                                setHasEndDate(e.target.checked);
                                                if (e.target.checked && !endYear) {
                                                    setEndYear(parseInt(startYear) + 1);
                                                    setEndMonth(startMonth);
                                                }
                                            }}
                                            className="w-3 h-3 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                        />
                                        <label htmlFor="hasEndDate" className={`text-xs ${classes.headerLabel}`}>
                                            {t ? t('hasEndDate') : 'Specific End Date (uncheck for permanent)'}
                                        </label>
                                    </div>

                                    {/* End Date Header and Inputs (Visible only if checked) */}
                                    {hasEndDate && (
                                        <div className="space-y-2">
                                            <div className="flex items-center justify-between">
                                                <label className={`text-xs font-medium ${classes.headerLabel}`}>
                                                    {t ? t('endDate') : 'End Date (Optional)'}
                                                </label>
                                                <div className="flex gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            const rAge = parseFloat(retirementAge);
                                                            if (isNaN(rAge)) return;
                                                            const { year, month } = getDateAtAge(rAge);
                                                            const startYearNum = parseInt(startYear);
                                                            const startMonthNum = parseInt(startMonth);
                                                            if (year < startYearNum || (year === startYearNum && month < startMonthNum)) {
                                                                setEndYear(startYearNum); setEndMonth(startMonthNum);
                                                            } else {
                                                                setEndYear(year); setEndMonth(month);
                                                            }
                                                        }}
                                                        className="text-[10px] text-blue-400 hover:text-blue-300 underline"
                                                    >
                                                        {language === 'he' ? 'בגיל פרישה' : 'At Retirement'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            const rEndAge = parseFloat(retirementEndAge);
                                                            if (isNaN(rEndAge)) return;
                                                            const { year, month } = getDateAtAge(rEndAge);
                                                            const startYearNum = parseInt(startYear);
                                                            const startMonthNum = parseInt(startMonth);
                                                            if (year < startYearNum || (year === startYearNum && month < startMonthNum)) {
                                                                setEndYear(startYearNum); setEndMonth(startMonthNum);
                                                            } else {
                                                                setEndYear(year); setEndMonth(month);
                                                            }
                                                        }}
                                                        className="text-[10px] text-blue-400 hover:text-blue-300 underline"
                                                    >
                                                        {language === 'he' ? 'בגיל סיום' : 'At End Age'}
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-2 gap-2 mt-2">
                                                <div>
                                                    <div className="flex justify-between items-baseline">
                                                        <label className={`text-xs ${classes.label}`}>{t ? t('year') : 'Year'}</label>
                                                        {getAgeAtYear(endYear) && (
                                                            <span className="text-[10px] font-bold text-amber-500">
                                                                ({t ? t('age') : 'Age'} {getAgeAtYear(endYear)})
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="relative mt-1">
                                                        <input
                                                            type="number"
                                                            value={endYear}
                                                            onChange={(e) => setEndYear(e.target.value)}
                                                            min={startYear}
                                                            max={currentYear + 50}
                                                            className={`w-full rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 no-spinner ${language === 'he' ? 'pl-6' : 'pr-6'} ${isLight ? 'bg-white border border-gray-300 text-gray-900' : 'bg-black/20 border border-white/50 text-white'}`}
                                                        />

                                                        <div className={`absolute top-1 bottom-0 flex flex-col justify-center gap-0 ${language === 'he' ? 'left-1' : 'right-1'}`}>
                                                            <button
                                                                type="button"
                                                                onClick={() => setEndYear(prev => Math.min(parseInt(prev || startYear) + 1, currentYear + 50))}
                                                                className="text-gray-400 hover:text-blue-500 focus:outline-none h-3 flex items-center"
                                                            >
                                                                <ChevronUp size={12} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setEndYear(prev => Math.max(parseInt(prev || startYear) - 1, startYear))}
                                                                className="text-gray-400 hover:text-blue-500 focus:outline-none h-3 flex items-center"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div>
                                                    <div className="flex justify-between items-baseline">
                                                        <label className={`text-xs ${classes.label}`}>{t ? t('month') : 'Month'}</label>
                                                    </div>
                                                    <div className="mt-1">
                                                        <CustomSelect
                                                            value={Number(endMonth)}
                                                            onChange={(val) => setEndMonth(val)}
                                                            options={MONTHS.map(m => ({
                                                                value: m.value,
                                                                label: language === 'he' ? m.labelHe : m.labelEn
                                                            }))}
                                                            className={`w-full ${language === 'he' ? 'text-right' : 'text-left'}`}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Amount / Monthly Change */}
                            <div className="space-y-2">
                                <label className={`text-xs font-medium ${classes.headerLabel}`}>
                                    {isOneTime
                                        ? (t ? t('amount') : 'Amount')
                                        : (t ? t('monthlyChange') : 'Monthly Change')
                                    }
                                </label>
                                <div className="relative">
                                    <div className={`absolute ${language === 'he' ? 'left-2' : 'left-2'} top-1/2 -translate-y-1/2 flex items-center gap-1 text-xs pointer-events-none ${isLight ? 'text-gray-500' : 'text-gray-400'}`}>
                                        {language === 'he' ? (
                                            <>
                                                {!isOneTime && <span>{t ? t('perMonth') : '/month'}</span>}
                                                <span>{currency}</span>
                                            </>
                                        ) : (
                                            <span>{currency}</span>
                                        )}
                                    </div>

                                    <input
                                        type="number"
                                        value={isOneTime ? amount : monthlyChange}
                                        onChange={(e) => isOneTime ? setAmount(e.target.value) : setMonthlyChange(e.target.value)}
                                        placeholder={isOneTime ? '100000' : isRecurring ? '1500' : ''}
                                        className={`w-full rounded-lg py-1 px-2 text-xs transition-all text-right focus:outline-none focus:ring-2 focus:ring-blue-500 no-spinner 
                                                ${language === 'he' ? (!isOneTime ? 'pl-[85px] pr-2' : 'pl-[30px] pr-2') : `pl-6 ${!isOneTime ? 'pr-16' : 'pr-2'}`}
                                                ${isLight ? 'bg-white border border-gray-300 text-gray-900 placeholder-gray-400' : 'bg-black/20 border border-white/50 text-white placeholder-gray-500'}`}
                                    />

                                    {language !== 'he' && !isOneTime && (
                                        <span className={`absolute right-2 top-1/2 -translate-y-1/2 text-xs pointer-events-none ${isLight ? 'text-gray-500' : 'text-gray-400'}`}>
                                            {t ? t('perMonth') : '/month'}
                                        </span>
                                    )}
                                </div>
                                {isRecurring && (
                                    <p className={`text-xs ${classes.label}`}>
                                        {t ? t('positiveForIncrease') : 'Positive for increase (+), negative for decrease (-)'}
                                    </p>
                                )}
                            </div>

                            {/* Taxable sale toggle (one-time expense only) */}
                            {eventType === EVENT_TYPES.ONE_TIME_EXPENSE && (
                                <div className="space-y-1">
                                    <label className="flex items-center gap-2 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={taxable}
                                            onChange={(e) => setTaxable(e.target.checked)}
                                            className="w-4 h-4 accent-blue-600"
                                        />
                                        <span className={`text-xs font-medium ${classes.headerLabel}`}>
                                            {language === 'he' ? 'ממוסה (מכירה מהתיק)' : 'Taxable (sold from the portfolio)'}
                                        </span>
                                    </label>
                                    <p className={`text-xs ${classes.label}`}>
                                        {taxable
                                            ? (language === 'he'
                                                ? 'בתקופת הפרישה: הכנסה עודפת באותו חודש מכסה קודם, והיתרה נמכרת מהתיק עם מס רווחי הון על חלק הרווח.'
                                                : 'In retirement: spare income that month pays first; the rest is sold with capital gains tax on the profit portion.')
                                            : (language === 'he'
                                                ? 'הסכום יורד מהתיק בדיוק כפי שהוזן, בלי מס (למשל מכסף שנאגר מעודפי הכנסה או מכסף פטור).'
                                                : 'The amount is deducted exactly as entered, with no tax (e.g. from saved surplus income or tax-free money).')}
                                        {' '}
                                        {language === 'he' ? 'לפני הפרישה אין מס בכל מקרה.' : 'Before retirement there is no tax either way.'}
                                    </p>
                                </div>
                            )}

                            {/* Description */}
                            <div className="space-y-2">
                                <label className={`text-xs font-medium ${classes.headerLabel}`}>
                                    {t ? t('description') : 'Description (Required)'}
                                </label>
                                <div>
                                    <input
                                        type="text"
                                        value={description}
                                        onChange={(e) => setDescription(e.target.value)}
                                        placeholder={t ? t('descriptionPlaceholder') : 'e.g., Inheritance, Consulting income...'}
                                        className={`w-full rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${isLight ? 'bg-white border border-gray-300 text-gray-900' : 'bg-black/20 border border-white/50 text-white'}`}
                                    />
                                    {isDuplicate && (
                                        <p className="text-red-500 text-xs mt-1.5 font-medium">
                                            {t ? t('duplicateEventError') : 'Error: An event with this exact name and type already exists'}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div className={`rounded-xl border p-3 space-y-2.5 ${isLight ? 'bg-blue-50/60 border-blue-100' : 'bg-blue-500/10 border-blue-500/20'}`}>
                                <label className="flex items-start gap-3 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={hasReminder}
                                        onChange={(e) => setHasReminder(e.target.checked)}
                                        className="mt-0.5 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                    />
                                    <div className={`text-sm font-medium ${classes.headerLabel}`}>
                                        {language === 'he' ? 'צור תזכורת אוטומטית לאירוע' : 'Create an automatic reminder for this event'}
                                    </div>
                                </label>
                                {hasReminder && (
                                    <div className="space-y-1.5 ps-7">
                                        <div className={`flex rounded-lg overflow-hidden border text-[10px] font-semibold ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                            {[
                                                { val: 'none', label: language === 'he' ? 'חד-פעמי' : 'One-time' },
                                                { val: 'monthly', label: language === 'he' ? 'חודשי' : 'Monthly', icon: true },
                                                { val: 'interval', label: language === 'he' ? 'כל X ימים' : 'Every X days', icon: true },
                                            ].map(opt => (
                                                <button key={opt.val} type="button" onClick={() => setReminderRecurringType(opt.val)}
                                                    className={`flex-1 flex items-center justify-center gap-0.5 py-1.5 transition-colors ${reminderRecurringType === opt.val ? (isLight ? 'bg-purple-100 text-purple-700' : 'bg-purple-500/30 text-purple-300') : (isLight ? 'bg-white text-slate-400 hover:bg-slate-50' : 'bg-transparent text-gray-500 hover:bg-white/5')}`}>
                                                    {opt.icon && <RefreshCw size={8} />}{opt.label}
                                                </button>
                                            ))}
                                        </div>
                                        {reminderRecurringType === 'monthly' && (
                                            <div className="flex items-center gap-2">
                                                <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'כל ה-' : 'Day'}</span>
                                                <input type="number" min={1} max={28} value={reminderDay} onChange={e => setReminderDay(Math.min(28, Math.max(1, parseInt(e.target.value) || 1)))}
                                                    className={`w-14 px-1.5 py-1 text-xs rounded border outline-none text-center ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/20 bg-white/10 text-gray-200'}`} />
                                                <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'לחודש' : 'of month'}</span>
                                            </div>
                                        )}
                                        {reminderRecurringType === 'interval' && (
                                            <div className="flex items-center gap-2">
                                                <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'כל' : 'Every'}</span>
                                                <input type="number" min={1} max={365} value={reminderInterval} onChange={e => setReminderInterval(Math.min(365, Math.max(1, parseInt(e.target.value) || 1)))}
                                                    className={`w-14 px-1.5 py-1 text-xs rounded border outline-none text-center ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/20 bg-white/10 text-gray-200'}`} />
                                                <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'ימים' : 'days'}</span>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Footer */}
                    <div className={`flex-none p-4 border-t ${isLight ? 'border-gray-200' : 'border-white/10'} flex justify-between gap-2 mt-auto`}>
                        {event && onDelete && (
                            <button
                                onClick={() => {
                                    onDelete(event.id);
                                }}
                                className="px-4 py-2 rounded text-sm bg-red-500/10 text-red-500 hover:bg-red-500/20 flex items-center gap-2"
                            >
                                <Trash2 className="w-4 h-4" />
                                {t ? t('delete') : 'Delete'}
                            </button>
                        )}
                        <div className="flex gap-2 ml-auto">
                            <button
                                onClick={onCancel}
                                className={`${classes.button} px-4 py-2 rounded text-sm`}
                            >
                                {t ? t('cancel') : 'Cancel'}
                            </button>
                            {event && onSaveAll && (
                                <button
                                    onClick={() => { if (isValid && !isSaving) { setIsSaving(true); setTimeout(() => onSaveAll(buildEvent()), 10); } }}
                                    disabled={!isValid || isSaving}
                                    className={`px-4 py-2 rounded text-sm transition-opacity flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white ${!isValid || isSaving ? 'opacity-50 cursor-not-allowed' : ''}`}
                                >
                                    {isSaving ? (
                                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                    ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                    )}
                                    {language === 'he' ? 'שמור לכולם' : 'Save to All'}
                                </button>
                            )}
                            <button
                                onClick={handleSave}
                                disabled={!isValid || isSaving}
                                className={`${classes.buttonPrimary} px-4 py-2 rounded text-sm transition-opacity flex items-center gap-2 ${!isValid || isSaving ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                {isSaving && <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
                                {event
                                    ? (t ? t('saveChanges') : 'Save Changes')
                                    : (t ? t('addEvent') : 'Add Event')
                                }
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
