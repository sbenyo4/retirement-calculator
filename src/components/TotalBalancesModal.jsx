import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Layers, Wallet, Landmark, ShoppingBasket, Info, Settings2 } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import { calculateTotalBalances } from '../utils/totalBalances';
import { canShowPurchasingPower } from '../utils/valueView';

function formatAgeLabel(age) {
    if (!Number.isFinite(age)) return '—';
    return Number.isInteger(age) ? String(age) : age.toFixed(1);
}

export default function TotalBalancesModal({
    inputs,
    accountResults,
    onClose,
    onOpenPension,
    language = 'he',
}) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(true, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });
    useBodyScrollLock(true);

    const canPP = canShowPurchasingPower(inputs);
    const [purchasingPower, setPurchasingPower] = useState(false);

    const data = useMemo(
        () => calculateTotalBalances({ inputs, accountResults, purchasingPower }),
        [inputs, accountResults, purchasingPower]
    );

    const fmt = (val) => formatCurrencyUtil(Math.round(val || 0), language);

    const fmtShort = (val) => {
        const num = Number(val) || 0;
        const abs = Math.abs(num);
        const sign = num < 0 ? '-' : '';
        const sym = isHe ? '₪' : '$';
        if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
        if (abs >= 1_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
        return `${sign}${sym}${Math.round(abs)}`;
    };

    const milestoneCols = [
        {
            key: 'today',
            title: isHe ? 'היום' : 'Today',
            age: data.milestones.todayAge,
        },
        {
            key: 'retirement',
            title: isHe ? 'גיל פרישה' : 'Retirement',
            age: data.milestones.retirementAge,
        },
        ...(data.pensionStartsAtEnd ? [{
            key: 'endBefore',
            title: isHe ? 'סיום · לפני פנסיה' : 'End · before pension',
            age: data.milestones.endAge,
        }] : []),
        {
            key: 'end',
            title: data.pensionStartsAtEnd
                ? (isHe ? 'סיום · עם פנסיה' : 'End · with pension')
                : (isHe ? 'גיל סיום' : 'End Age'),
            age: data.milestones.endAge,
        },
        {
            key: 'official',
            title: isHe ? 'פנסיה רשמי' : 'Official Pension',
            age: data.milestones.officialAge,
        },
    ];

    const renderSourceCell = (cell) => {
        if (!cell) return <span className="opacity-40">—</span>;
        if (cell.status === 'annuity') {
            return (
                <div className="flex flex-col items-start">
                    <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}>
                        {isHe ? 'בקצבה' : 'In annuity'}
                    </span>
                    {cell.annuityMonthly > 0 && (
                        <span className={`text-[10px] mt-0.5 tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {fmt(cell.annuityMonthly)}{isHe ? '/ח׳ ברוטו' : '/mo gross'}
                        </span>
                    )}
                </div>
            );
        }
        if (cell.status === 'partial_annuity') {
            const remPct = Math.round((cell.remainingFraction || 0) * 100);
            return (
                <div className="flex flex-col items-start">
                    <span className={`text-sm font-medium tabular-nums ${isLight ? 'text-slate-700' : 'text-gray-300'}`}>
                        {fmt(cell.balance)}
                    </span>
                    <span className={`text-[11px] tabular-nums ${isLight ? 'text-amber-700' : 'text-amber-300/90'}`}>
                        {isHe ? `יתרה ${remPct}% · בקצבה ${fmt(cell.annuityMonthly)}/ח׳` : `${remPct}% left · ${fmt(cell.annuityMonthly)}/mo`}
                    </span>
                </div>
            );
        }
        if (cell.status === 'merged_to_portfolio') {
            return (
                <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300'}`}>
                    {isHe ? 'נכנס לתיק' : 'In portfolio'}
                </span>
            );
        }
        return (
            <span className={`text-sm font-medium tabular-nums ${isLight ? 'text-slate-700' : 'text-gray-300'}`}>
                {fmt(cell.balance)}
            </span>
        );
    };

    const modalCardCls = isLight
        ? 'bg-white border border-slate-200 text-slate-900'
        : 'bg-slate-900 border border-white/15 text-white';
    const subCardCls = isLight
        ? 'bg-slate-50 border border-slate-200'
        : 'bg-white/[0.04] border border-white/10';
    const textMuted = isLight ? 'text-slate-500' : 'text-gray-400';

    return createPortal(
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4"
            style={overlayStyle}
            dir={isHe ? 'rtl' : 'ltr'}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                role="dialog"
                aria-modal="true"
                className={`relative w-full ${data.pensionStartsAtEnd ? 'max-w-7xl' : 'max-w-5xl'} max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${modalCardCls}`}
                style={dragStyle}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    onMouseDown={onDragMouseDown}
                    className={`flex items-center justify-between gap-3 px-5 py-3.5 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/10'}`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`p-2 rounded-xl shrink-0 ${isLight ? 'bg-indigo-100 text-indigo-600' : 'bg-indigo-500/20 text-indigo-300'}`}>
                            <Layers size={18} />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-bold truncate">
                                {isHe ? 'יתרות כוללות (חיסכון + פנסיה)' : 'Total Balances (Savings + Pension)'}
                            </h2>
                            <p className={`text-xs truncate ${textMuted}`}>
                                {isHe
                                    ? 'תמונת הון כוללת יחד ולחוד — היום, בגיל פרישה, בגיל סיום ובגיל פנסיה רשמי'
                                    : 'Combined & separated wealth snapshot — today, retirement, end age, and official pension'}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        {onOpenPension && (
                            <button
                                type="button"
                                onClick={() => {
                                    onClose();
                                    onOpenPension();
                                }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${isLight
                                    ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                    : 'bg-white/5 border-white/10 text-gray-200 hover:bg-white/10'}`}
                                title={isHe ? 'ערוך מקורות פנסיה או סמן חפיפה עם החיסכון' : 'Edit pension sources or mark overlap with savings'}
                            >
                                <Settings2 size={13} />
                                <span>{isHe ? 'מקורות פנסיה' : 'Pension Sources'}</span>
                            </button>
                        )}
                        {canPP && (
                            <button
                                type="button"
                                onClick={() => setPurchasingPower((v) => !v)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${purchasingPower
                                    ? (isLight ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-500 text-white border-indigo-400')
                                    : (isLight ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                                title={isHe ? 'הצג בערכי כוח קנייה של היום (במקום שקלים נומינליים בחשבון)' : "Show in today's purchasing power instead of nominal account shekels"}
                            >
                                <ShoppingBasket size={13} />
                                <span>{isHe ? 'כוח קנייה' : 'Purchasing Power'}</span>
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label={isHe ? 'סגור' : 'Close'}
                            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-300'}`}
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto overflow-x-hidden p-5 space-y-5">
                    {/* Milestone Cards */}
                    <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${data.pensionStartsAtEnd ? 'lg:grid-cols-3 xl:grid-cols-5' : 'lg:grid-cols-4'}`}>
                        {milestoneCols.map((col) => {
                            const total = data.combined[col.key];
                            const liq = data.liquid[col.key];
                            const pen = data.pensionTotal[col.key];
                            const liqPct = data.liquidSharePct[col.key];
                            const penPct = data.pensionSharePct[col.key];
                            const annuityMo = data.annuityMonthlyTotal[col.key];
                            return (
                                <div key={col.key} className={`rounded-xl p-3.5 flex flex-col gap-2.5 min-w-0 ${subCardCls}`}>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={`text-xs font-semibold whitespace-nowrap ${textMuted}`}>{col.title}</span>
                                        <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium tabular-nums shrink-0 ${isLight ? 'bg-slate-200/80 text-slate-700' : 'bg-white/10 text-gray-300'}`}>
                                            {isHe ? `גיל ${formatAgeLabel(col.age)}` : `Age ${formatAgeLabel(col.age)}`}
                                        </span>
                                    </div>
                                    <div className="text-2xl font-extrabold tabular-nums">
                                        {fmt(total)}
                                    </div>
                                    {/* Stacked proportion bar + clean 2-row legend (never overflows) */}
                                    <div className="space-y-1.5">
                                        <div className={`h-2 rounded-full overflow-hidden flex ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                            <div className="bg-blue-500 h-full transition-all" style={{ width: `${liqPct}%` }} />
                                            <div className="bg-emerald-500 h-full transition-all" style={{ width: `${penPct}%` }} />
                                        </div>
                                        <div className={`space-y-0.5 text-[11px] tabular-nums ${textMuted}`}>
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="inline-flex items-center gap-1.5 min-w-0">
                                                    <span className="h-2 w-2 rounded-full bg-blue-500 shrink-0" />
                                                    <span>{isHe ? 'חיסכון' : 'Savings'}</span>
                                                </span>
                                                <span className="shrink-0">
                                                    <strong className={isLight ? 'text-slate-800' : 'text-gray-200'}>{fmtShort(liq)}</strong> ({liqPct}%)
                                                </span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="inline-flex items-center gap-1.5 min-w-0">
                                                    <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                                                    <span>{isHe ? 'פנסיה' : 'Pension'}</span>
                                                </span>
                                                <span className="shrink-0">
                                                    <strong className={isLight ? 'text-slate-800' : 'text-gray-200'}>{fmtShort(pen)}</strong> ({penPct}%)
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                    {annuityMo > 0 && (
                                        <div className={`text-[11px] px-2 py-1 rounded-md tabular-nums ${isLight ? 'bg-amber-50 text-amber-800 border border-amber-200/70' : 'bg-amber-500/10 text-amber-300 border border-amber-500/20'}`}>
                                            {isHe ? `+ קצבה פעילה: ${fmt(annuityMo)}/ח׳ ברוטו` : `+ Active annuity: ${fmt(annuityMo)}/mo gross`}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Detailed Breakdown Table */}
                    <div className={`rounded-xl overflow-hidden border ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className={isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/[0.05] text-gray-300'}>
                                        <th className="text-start py-2.5 px-3.5 font-semibold">
                                            {isHe ? 'רכיב / מקור' : 'Component / Source'}
                                        </th>
                                        {milestoneCols.map((col) => (
                                            <th key={col.key} className="text-start py-2.5 px-3.5 font-semibold whitespace-nowrap">
                                                <div>{col.title}</div>
                                                <div className={`text-[10px] font-normal ${textMuted}`}>
                                                    {isHe ? `גיל ${formatAgeLabel(col.age)}` : `Age ${formatAgeLabel(col.age)}`}
                                                </div>
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody className={`divide-y ${isLight ? 'divide-slate-200' : 'divide-white/10'}`}>
                                    {/* Liquid Savings Row */}
                                    <tr className={isLight ? 'bg-blue-50/60' : 'bg-blue-500/[0.09]'}>
                                        <td className="py-3.5 px-3.5">
                                            <div className="flex items-center gap-2.5">
                                                <Wallet size={16} className={isLight ? 'text-blue-600' : 'text-blue-400'} />
                                                <div>
                                                    <div className="text-[15px] font-bold">
                                                        {isHe ? 'חיסכון ותיק השקעות נזיל' : 'Liquid Savings & Portfolio'}
                                                    </div>
                                                    <div className={`text-[11px] ${textMuted}`}>
                                                        {isHe ? 'לפי תוכנית הצבירה והמשיכה הראשית' : 'From main accumulation & decumulation plan'}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        {milestoneCols.map((col) => (
                                            <td key={col.key} className={`py-3.5 px-3.5 text-start text-[15px] font-bold tabular-nums ${isLight ? 'text-blue-900' : 'text-blue-300'}`}>
                                                {fmt(data.liquid[col.key])}
                                            </td>
                                        ))}
                                    </tr>

                                    {/* Pension & Provident Subtotal Row */}
                                    <tr className={isLight ? 'bg-emerald-50/60' : 'bg-emerald-500/[0.09]'}>
                                        <td className="py-3.5 px-3.5">
                                            <div className="flex items-center gap-2.5">
                                                <Landmark size={16} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                                                <div>
                                                    <div className="text-[15px] font-bold">
                                                        {isHe ? 'פנסיה וגמל (לא כלולים בחיסכון)' : 'Pension & Provident (not in savings)'}
                                                    </div>
                                                    <div className={`text-[11px] ${textMuted}`}>
                                                        {isHe
                                                            ? `${data.activeSources.length} מקורות פעילים`
                                                            : `${data.activeSources.length} active sources`}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        {milestoneCols.map((col) => (
                                            <td key={col.key} className={`py-3.5 px-3.5 text-start text-[15px] font-bold tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                                {fmt(data.pensionTotal[col.key])}
                                            </td>
                                        ))}
                                    </tr>

                                    {/* Individual Pension Sources */}
                                    {data.activeSources.length === 0 ? (
                                        <tr>
                                            <td colSpan={milestoneCols.length + 1} className={`py-3 px-4 text-center text-xs ${textMuted}`}>
                                                {isHe
                                                    ? 'אין מקורות פנסיה עם יתרה נוכחית מוגדרת (שאינם מסומנים ככלולים בחיסכון).'
                                                    : 'No pension sources with a current balance configured (outside savings).'}
                                            </td>
                                        </tr>
                                    ) : (
                                        data.activeSources.map((src) => (
                                            <tr key={src.id} className={isLight ? 'bg-white hover:bg-slate-50/80' : 'bg-black/15 hover:bg-white/[0.02]'}>
                                                <td className="py-2 ps-10 pe-3.5">
                                                    <div className={`border-s-2 ps-2.5 ${isLight ? 'border-emerald-300' : 'border-emerald-500/35'}`}>
                                                        <div className={`text-sm font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                            {isHe ? src.name : src.nameEn}
                                                        </div>
                                                        <div className={`text-[11px] ${textMuted}`}>
                                                            {src.kind === 'pension'
                                                                ? (isHe ? 'קצבה' : 'Annuity')
                                                                : (isHe ? 'הוני / גמל' : 'Capital / Provident')}
                                                            {' · '}
                                                            {isHe ? `מגיל ${src.startAge}` : `from ${src.startAge}`}
                                                            {src.deferredStartAge ? (isHe ? ` (יתרה ב-${src.deferredStartAge})` : ` (rem. ${src.deferredStartAge})`) : ''}
                                                            {' · '}
                                                            {src.returnRate}%
                                                        </div>
                                                    </div>
                                                </td>
                                                {milestoneCols.map((col) => (
                                                    <td key={col.key} className="py-2 px-3.5 text-start">
                                                        {renderSourceCell(src.values[col.key])}
                                                    </td>
                                                ))}
                                            </tr>
                                        ))
                                    )}

                                    {/* Grand Total Row */}
                                    <tr className={isLight ? 'bg-indigo-50 text-indigo-950 font-bold' : 'bg-indigo-500/15 text-white font-bold'}>
                                        <td className="py-3.5 px-3.5 text-base font-extrabold">
                                            {isHe ? 'סה״כ הון כולל (חיסכון + פנסיה)' : 'Total Combined Wealth (Savings + Pension)'}
                                        </td>
                                        {milestoneCols.map((col) => (
                                            <td key={col.key} className="py-3.5 px-3.5 text-start text-base font-extrabold tabular-nums">
                                                {fmt(data.combined[col.key])}
                                            </td>
                                        ))}
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Excluded / Overlapping Sources (for transparency) */}
                    {data.excludedSources.length > 0 && (
                        <div className={`rounded-xl border p-3.5 space-y-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.02] border-white/10'}`}>
                            <div className="flex items-center gap-1.5 text-xs font-semibold">
                                <Info size={13} className={textMuted} />
                                <span className={textMuted}>
                                    {isHe
                                        ? 'מקורות שסומנו "כלול בחיסכון" (לידיעה בלבד — לא נספרים שוב בסה״כ):'
                                        : 'Sources marked "Included in savings" (informational only — excluded from totals):'}
                                </span>
                            </div>
                            <div className="space-y-1">
                                {data.excludedSources.map((src) => (
                                    <div key={src.id} className={`grid gap-2 text-xs py-1 ${textMuted}`}
                                        style={{ gridTemplateColumns: `repeat(${milestoneCols.length + 1}, minmax(0, 1fr))` }}>
                                        <span className="break-words">{isHe ? src.name : src.nameEn}</span>
                                        {milestoneCols.map((col) => (
                                            <span key={col.key} className="text-start tabular-nums">{fmt(src.values[col.key].balance)}</span>
                                        ))}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Footnote */}
                    <p className={`text-[11px] leading-relaxed ${textMuted}`}>
                        {isHe
                            ? `הסכומים מוצגים ב${data.usePurchasingPower ? 'כוח קנייה של היום' : 'שקלים נומינליים (כפי שיראו בחשבונות)'}. מקורות קצבתיים שכבר החלו לשלם קצבה במועד מסוים מסומנים "בקצבה" ואינם נספרים כהון נזיל. ניתן לסמן חפיפה עם החיסכון בתוך "מקורות פנסיה".`
                            : `Amounts shown in ${data.usePurchasingPower ? "today's purchasing power" : 'nominal account currency'}. Annuity sources already paying at a milestone are marked "In annuity" and excluded from liquid capital. Overlap with savings can be toggled inside Pension Sources.`}
                    </p>
                </div>
            </div>
        </div>,
        document.body
    );
}
