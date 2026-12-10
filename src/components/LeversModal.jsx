import React, { useDeferredValue, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, SlidersHorizontal, RotateCcw } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import { DEFAULT_LEVER_SETTINGS, PER_UNIT_AMOUNT, evaluateLevers } from '../utils/levers';
import { EVENT_TYPES } from '../constants';

/**
 * Levers: what single change would raise the end balance most, with the retirement age unchanged.
 * Every number comes from re-running the projection engine; nothing here changes the profile.
 */
export default function LeversModal({ isOpen, onClose, inputs, language, retirementStartYear }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(isOpen, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });
    useBodyScrollLock(isOpen);

    const [settings, setSettings] = useState(DEFAULT_LEVER_SETTINGS);
    const deferredSettings = useDeferredValue(settings);
    const [frozenOrder, setFrozenOrder] = useState(null);

    const currentAge = parseFloat(inputs?.currentAge) || 0;
    const retirementAge = parseFloat(inputs?.retirementStartAge) || 0;
    const endAge = parseFloat(inputs?.retirementEndAge) || 0;
    const yearsToRetirement = Math.max(0, retirementAge - currentAge);
    const retirementYears = Math.max(0, Math.round(endAge - retirementAge));

    const analysis = useMemo(() => {
        if (!isOpen || !inputs) return null;
        try {
            return evaluateLevers(inputs, deferredSettings, { yearsToRetirement, retirementStartYear });
        } catch (err) {
            console.error('Levers evaluation failed', err);
            return null;
        }
    }, [isOpen, inputs, deferredSettings, yearsToRetirement, retirementStartYear]);

    if (!isOpen) return null;

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);
    const fmtDelta = (v) => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
    const setSetting = (key, value) => setSettings(prev => ({ ...prev, [key]: value }));
    const isDefault = Object.keys(DEFAULT_LEVER_SETTINGS).every(k => settings[k] === DEFAULT_LEVER_SETTINGS[k]);

    // Largest effect first, except while editing (see numberField)
    const sortedRows = analysis?.rows || [];
    const rank = (id) => { const i = frozenOrder ? frozenOrder.indexOf(id) : -1; return i < 0 ? Infinity : i; };
    const rows = frozenOrder ? [...sortedRows].sort((a, b) => rank(a.id) - rank(b.id)) : sortedRows;

    const muted = isLight ? 'text-slate-500' : 'text-gray-400';
    const cardCls = isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/15';
    const inputCls = `w-16 mx-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold tabular-nums text-center outline-none focus:ring-2 focus:ring-indigo-500 ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-black/30 border-white/20 text-white'}`;

    const fieldLabels = {
        expenseCut: isHe ? 'משיכה חודשית נמוכה בפרישה' : 'Monthly withdrawal cut in retirement',
        extraContribution: isHe ? 'הפקדה חודשית גבוהה עד הפרישה' : 'Extra monthly saving until retirement',
        workIncome: isHe ? 'הכנסה חודשית מעבודה בפרישה' : 'Monthly work income in retirement',
        workYears: isHe ? 'שנות עבודה בפרישה' : 'Years of work in retirement',
        returnBoost: isHe ? 'תוספת תשואה שנתית באחוזים' : 'Extra annual return (%)',
    };

    const clampSetting = (v, min, max) => Math.max(min, max != null ? Math.min(max, v) : v);
    // ↑/↓ keys move by the field's step (no visible spinner); round to the step's precision so 0.1 steps don't drift
    const nudge = (settingKey, dir, { step, min, max }) => {
        const decimals = (String(step).split('.')[1] || '').length;
        const next = Number(((Number(settings[settingKey]) || 0) + dir * step).toFixed(decimals));
        setSetting(settingKey, clampSetting(next, min, max));
    };

    // A plain function (not a component), so the input keeps focus while typing.
    // While a field is focused the row order is frozen: re-sorting would move the row being edited.
    const numberField = (settingKey, { step = 100, min = 0, max, width } = {}) => (
        <input
            type="number"
            inputMode="decimal"
            min={min}
            max={max}
            step={step}
            value={settings[settingKey]}
            aria-label={fieldLabels[settingKey]}
            data-lever-input
            onFocus={() => setFrozenOrder(prev => prev || rows.map(r => r.id))}
            onBlur={(e) => {
                if (!e.relatedTarget?.hasAttribute?.('data-lever-input')) setFrozenOrder(null);
            }}
            onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                nudge(settingKey, e.key === 'ArrowUp' ? 1 : -1, { step, min, max });
            }}
            onChange={(e) => {
                const v = parseFloat(e.target.value);
                setSetting(settingKey, Number.isFinite(v) ? clampSetting(v, min, max) : min);
            }}
            className={`${inputCls} ${width || ''}`}
            dir="ltr"
        />
    );

    const eventLabel = (event) => {
        const name = event.description || (isHe ? 'אירוע' : 'event');
        const when = event.startDate?.year ? `${event.startDate.month ? `${event.startDate.month}/` : ''}${event.startDate.year}` : '';
        if (event.type === EVENT_TYPES.ONE_TIME_EXPENSE) {
            return {
                title: isHe ? `בלי "${name}"` : `Without "${name}"`,
                detail: isHe ? `הוצאה חד-פעמית של ${fmt(event.amount)}${when ? ` ב-${when}` : ''}` : `One-time ${fmt(event.amount)}${when ? ` in ${when}` : ''}`,
            };
        }
        const monthly = parseFloat(event.monthlyChange ?? event.amount) || 0;
        return {
            title: isHe ? `בלי "${name}"` : `Without "${name}"`,
            detail: isHe ? `הוצאה של ${fmt(monthly)} לחודש${when ? ` מ-${when}` : ''}` : `${fmt(monthly)}/month${when ? ` from ${when}` : ''}`,
        };
    };

    const rowContent = (row) => {
        switch (row.kind) {
            case 'expense':
                return {
                    title: <>{isHe ? 'משיכה חודשית נמוכה בפרישה ב-' : 'Withdraw '}{numberField('expenseCut')}{isHe ? '₪' : '₪/month less in retirement'}</>,
                    detail: isHe ? `לכל ${retirementYears} שנות הפרישה` : `For all ${retirementYears} retirement years`,
                    note: analysis?.spendingHasNoEffect
                        ? (isHe ? 'באסטרטגיית המשיכה הנוכחית המשיכה מהתיק לא תלויה בהוצאה, ולכן אין השפעה.' : 'With the current withdrawal strategy the portfolio draw does not depend on spending, so there is no effect.')
                        : null,
                };
            case 'contribution':
                return {
                    title: <>{isHe ? 'הפקדה חודשית גבוהה עד הפרישה ב-' : 'Save '}{numberField('extraContribution')}{isHe ? '₪' : '₪/month more until retirement'}</>,
                    detail: isHe ? `עד הפרישה (${+yearsToRetirement.toFixed(1)} שנים)` : `Until retirement (${+yearsToRetirement.toFixed(1)} years)`,
                };
            case 'work':
                return {
                    title: <>{isHe ? 'עבודה בפרישה:' : 'Work in retirement:'}{numberField('workIncome', { step: 500 })}{isHe ? '₪ לחודש למשך' : '₪/month for'}{numberField('workYears', { step: 1, min: 1, max: Math.max(1, retirementYears), width: 'w-12' })}{isHe ? 'שנים' : 'years'}</>,
                    detail: isHe ? 'מתחילת הפרישה, הכנסה נטו' : 'From the start of retirement, net income',
                };
            case 'return':
                return {
                    title: <>{isHe ? 'תשואה גבוהה ב-' : 'Return '}{numberField('returnBoost', { step: 0.1, min: -5, max: 5, width: 'w-14' })}{isHe ? '% בשנה' : '% a year higher'}</>,
                    detail: isHe
                        ? `למשל דמי ניהול נמוכים יותר או מסלול אחר${inputs?.enableBuckets ? '. הדלי הבטוח לא משתנה' : ''}`
                        : `E.g. lower fees or another track${inputs?.enableBuckets ? '. The safe bucket is unchanged' : ''}`,
                };
            case 'event':
                return eventLabel(row.event);
            default:
                return { title: row.id, detail: '' };
        }
    };

    const base = analysis?.base;
    const maxDelta = Math.max(1, ...rows.map(r => Math.abs(r.delta)));
    const showRunOut = !!base?.ranOutAtAge || rows.some(r => r.ranOutAtAge);
    const perUnit = analysis?.perUnit || [];
    const maxPerUnit = Math.max(1, ...perUnit.map(p => Math.abs(p.delta)));
    const perUnitLabel = (id) => {
        if (id === 'expense') return isHe ? `משיכה נמוכה בפרישה (${retirementYears} שנים)` : `Withdraw less in retirement (${retirementYears} yrs)`;
        if (id === 'contribution') return isHe ? `הפקדה גבוהה עד הפרישה (${+yearsToRetirement.toFixed(1)} שנים)` : `Save more until retirement (${+yearsToRetirement.toFixed(1)} yrs)`;
        return isHe ? `עבודה בפרישה (${settings.workYears} שנים)` : `Work in retirement (${settings.workYears} yrs)`;
    };

    return createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                className={`relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${isLight ? 'bg-white ring-1 ring-slate-200 text-slate-900' : 'bg-slate-900 ring-1 ring-white/15 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
                role="dialog"
                aria-modal="true"
                aria-label={isHe ? 'מנופים לשיפור הסכום הסופי' : 'Levers to raise the end balance'}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    className={`flex items-center justify-between px-5 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <div className={`p-1.5 rounded-lg shrink-0 ${isLight ? 'bg-indigo-50 text-indigo-600' : 'bg-indigo-500/20 text-indigo-300'}`}>
                            <SlidersHorizontal size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 className="font-bold text-sm truncate">
                                {isHe ? 'מנופים לשיפור הסכום הסופי' : 'Levers to raise the end balance'}
                            </h3>
                            <p className={`text-[11px] truncate ${muted}`}>
                                {isHe
                                    ? `גיל הפרישה נשאר ${retirementAge}. כל שורה היא שינוי אחד, מחושב במנוע. במחירי היום.`
                                    : `Retirement age stays ${retirementAge}. Each row is one change, run through the engine. Today's money.`}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        <button
                            type="button"
                            onClick={() => setSettings(DEFAULT_LEVER_SETTINGS)}
                            onMouseDown={(e) => e.stopPropagation()}
                            disabled={isDefault}
                            title={isHe ? 'החזר סכומי ברירת מחדל' : 'Reset amounts'}
                            aria-label={isHe ? 'החזר סכומי ברירת מחדל' : 'Reset amounts'}
                            className={`p-1 rounded-lg transition-colors disabled:opacity-30 ${isLight ? 'hover:enabled:bg-slate-100 text-slate-400' : 'hover:enabled:bg-white/10 text-gray-400'}`}
                        >
                            <RotateCcw size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            onMouseDown={(e) => e.stopPropagation()}
                            aria-label={isHe ? 'סגור' : 'Close'}
                            className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="relative z-10 p-4 space-y-3.5 overflow-y-auto custom-scrollbar scrollbar-right">
                    {!analysis ? (
                        <p className={`text-sm text-center py-8 ${muted}`}>{isHe ? 'לא ניתן לחשב כרגע' : 'Cannot calculate right now'}</p>
                    ) : (
                        <>
                            <div className={`rounded-xl p-3 border flex items-center justify-between gap-3 ${cardCls}`}>
                                <div>
                                    <div className={`text-[11px] ${muted}`}>{isHe ? `סכום סופי היום (גיל ${endAge})` : `End balance now (age ${endAge})`}</div>
                                    <div className="text-base font-bold tabular-nums"><bdi>{fmt(base.end)}</bdi></div>
                                </div>
                                {base.ranOutAtAge && (
                                    <div className={`text-xs font-semibold ${isLight ? 'text-rose-600' : 'text-rose-300'}`}>
                                        {isHe ? `הכסף נגמר בגיל ${Math.floor(base.ranOutAtAge)}` : `Money runs out at ${Math.floor(base.ranOutAtAge)}`}
                                    </div>
                                )}
                            </div>

                            {/* Levers, largest effect first */}
                            <div className="space-y-2">
                                {rows.map(row => {
                                    const { title, detail, note } = rowContent(row);
                                    const positive = row.delta >= 0;
                                    return (
                                        <div key={row.id} data-testid={`lever-${row.id}`} className={`rounded-xl px-3 py-2.5 border ${cardCls}`}>
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <div className="text-xs font-semibold leading-6">{title}</div>
                                                    {detail && <div className={`text-[11px] ${muted}`}>{detail}</div>}
                                                    {note && <div className={`text-[11px] mt-0.5 ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>{note}</div>}
                                                </div>
                                                <div className="text-end shrink-0">
                                                    <div className={`text-sm font-bold tabular-nums ${positive ? (isLight ? 'text-emerald-700' : 'text-emerald-300') : (isLight ? 'text-rose-600' : 'text-rose-300')}`}>
                                                        <bdi>{fmtDelta(row.delta)}</bdi>
                                                    </div>
                                                    <div className={`text-[10px] tabular-nums ${muted}`}>
                                                        {isHe ? 'סופי: ' : 'End: '}<bdi>{fmt(row.end)}</bdi>
                                                    </div>
                                                    {showRunOut && (
                                                        <div className={`text-[10px] ${muted}`}>
                                                            {row.ranOutAtAge
                                                                ? (isHe ? `נגמר בגיל ${Math.floor(row.ranOutAtAge)}` : `Runs out at ${Math.floor(row.ranOutAtAge)}`)
                                                                : (isHe ? 'מחזיק עד הסוף' : 'Lasts to the end')}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                            <div className={`mt-1.5 h-1 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                                <div
                                                    className={`h-full rounded-full ${positive ? 'bg-emerald-500' : 'bg-rose-500'}`}
                                                    style={{ width: `${Math.round(Math.abs(row.delta) / maxDelta * 100)}%` }}
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Same ₪1,000/month, different levers */}
                            {perUnit.length > 1 && (
                                <div className={`rounded-xl p-3 border space-y-2 ${cardCls}`}>
                                    <div>
                                        <div className="text-xs font-bold">
                                            {isHe ? `מה שווים ${fmt(PER_UNIT_AMOUNT)} לחודש` : `What ${fmt(PER_UNIT_AMOUNT)}/month is worth`}
                                        </div>
                                        <div className={`text-[11px] ${muted}`}>
                                            {isHe ? 'אותו סכום חודשי בכל מנוף, לאורך התקופה שלו' : 'The same monthly amount in each lever, over its own period'}
                                        </div>
                                    </div>
                                    {perUnit.map(p => (
                                        <div key={p.id} data-testid={`per-unit-${p.id}`} className="space-y-0.5">
                                            <div className="flex items-center justify-between gap-2 text-[11px]">
                                                <span>{perUnitLabel(p.id)}</span>
                                                <span className="font-semibold tabular-nums"><bdi>{fmtDelta(p.delta)}</bdi></span>
                                            </div>
                                            <div className={`h-1 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                                <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.round(Math.abs(p.delta) / maxPerUnit * 100)}%` }} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <p className={`text-[11px] ${muted}`}>
                                {isHe
                                    ? 'ההשוואה כאן לא משנה את הפרופיל. כל מנוף נבדק לבד; שילוב של כמה מנופים לא בהכרח שווה לסכום שלהם.'
                                    : 'Nothing here changes the profile. Each lever is tested alone; combining levers is not necessarily the sum of their effects.'}
                            </p>
                        </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
