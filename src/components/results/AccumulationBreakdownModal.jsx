import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../contexts/ThemeContext';
import { calculateRetirementProjection } from '../../utils/calculator';
import { X, Table2 } from 'lucide-react';
import { useDraggable } from '../../hooks/useDraggable';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';

// ─── Yearly Accumulation Breakdown Modal ────────────────────────────────────
export function AccumulationBreakdownModal({ isOpen, onClose, inputs, results, language, formatCurrency }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen);
    useBodyScrollLock(isOpen);

    const rows = useMemo(() => {
        if (!isOpen) return [];
        if (Array.isArray(results?.accumulationYearlyBreakdown) && results.accumulationYearlyBreakdown.length > 0) {
            return results.accumulationYearlyBreakdown;
        }
        if (!inputs) return [];
        try {
            return calculateRetirementProjection(inputs)?.accumulationYearlyBreakdown || [];
        } catch {
            return [];
        }
    }, [isOpen, results, inputs]);

    const totals = useMemo(() => {
        const months = rows.reduce((s, r) => s + r.months, 0);
        const contributions = rows.reduce((s, r) => s + r.contributions, 0);
        const interest = rows.reduce((s, r) => s + r.interest, 0);
        const oneTimeEvents = rows.reduce((s, r) => s + r.oneTimeEvents, 0);
        const totalAccumulated = rows.reduce((s, r) => s + r.totalAccumulated, 0);
        const hasOneTimeEvents = rows.some((r) => Math.abs(r.oneTimeEvents) >= 0.5);
        const startBalance = rows.length > 0 ? rows[0].startBalance : parseFloat(inputs?.currentSavings || 0);
        const endBalance = rows.length > 0 ? rows[rows.length - 1].endBalance : (results?.balanceAtRetirement ?? startBalance);
        return { months, contributions, interest, oneTimeEvents, totalAccumulated, hasOneTimeEvents, startBalance, endBalance };
    }, [rows, inputs, results]);

    if (!isOpen) return null;

    const fmtMonths = (m) => {
        if (isHe) return m === 1 ? 'חודש 1' : `${m} חודשים`;
        return m === 1 ? '1 mo' : `${m} mos`;
    };

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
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
                    className={`relative z-10 flex items-center justify-between px-5 py-4 border-b shrink-0 cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-200' : 'border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`p-1.5 rounded-lg shrink-0 ${isLight ? 'bg-cyan-50 text-cyan-600' : 'bg-cyan-500/20 text-cyan-300'}`}>
                            <Table2 size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 className={`font-bold text-base truncate ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                {isHe ? 'פירוט צבירה עד הפרישה לפי שנים' : 'Yearly Accumulation Breakdown'}
                            </h3>
                            <p className={`text-xs truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `יתרה כיום: ${formatCurrency(totals.startBalance)} ← יתרה בפרישה: ${formatCurrency(totals.endBalance)}`
                                    : `Current: ${formatCurrency(totals.startBalance)} → At Retirement: ${formatCurrency(totals.endBalance)}`}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                <div className="relative z-10 overflow-y-auto custom-scrollbar scrollbar-right p-5 space-y-4">
                    {rows.length === 0 ? (
                        <p className={`text-center py-8 text-sm ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {isHe ? 'אין תקופת צבירה נותרת עד גיל הפרישה.' : 'No remaining accumulation period until retirement age.'}
                        </p>
                    ) : (
                        <>
                            {/* Summary strip */}
                            <div className={`grid gap-2 ${totals.hasOneTimeEvents ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
                                <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-blue-50/70 border-blue-200' : 'bg-blue-500/10 border-blue-400/20'}`}>
                                    <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'סה״כ חיסכון (הפקדות)' : 'Total Savings'}
                                    </div>
                                    <div className={`text-sm md:text-base font-bold mt-0.5 ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                        {formatCurrency(totals.contributions)}
                                    </div>
                                </div>
                                <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-400/20'}`}>
                                    <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'סה״כ ריבית' : 'Total Interest'}
                                    </div>
                                    <div className={`text-sm md:text-base font-bold mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                        {formatCurrency(totals.interest)}
                                    </div>
                                </div>
                                {totals.hasOneTimeEvents && (
                                    <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-amber-500/10 border-amber-400/20'}`}>
                                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                            {isHe ? 'אירועי חיים' : 'Life Events'}
                                        </div>
                                        <div className={`text-sm md:text-base font-bold mt-0.5 ${totals.oneTimeEvents >= 0 ? (isLight ? 'text-amber-700' : 'text-amber-300') : 'text-red-400'}`}>
                                            {formatCurrency(totals.oneTimeEvents)}
                                        </div>
                                    </div>
                                )}
                                <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-cyan-50/70 border-cyan-200' : 'bg-cyan-500/10 border-cyan-400/20'}`}>
                                    <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? `נצבר מהיום (${fmtMonths(totals.months)})` : `Accumulated (${fmtMonths(totals.months)})`}
                                    </div>
                                    <div className={`text-sm md:text-base font-bold mt-0.5 ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                        {formatCurrency(totals.totalAccumulated)}
                                    </div>
                                </div>
                            </div>

                            {/* Yearly table */}
                            <div className={`rounded-xl overflow-x-auto border ${isLight ? 'border-slate-200' : 'border-white/15'}`}>
                                <table className="w-full text-xs whitespace-nowrap tabular-nums">
                                    <thead className={isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/5 text-gray-300'}>
                                        <tr>
                                            <th className="text-start px-3 py-2 font-semibold">{isHe ? 'שנה' : 'Year'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'יתרת פתיחה' : 'Opening'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'חיסכון (הפקדות)' : 'Savings'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'ריבית' : 'Interest'}</th>
                                            {totals.hasOneTimeEvents && (
                                                <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'אירועי חיים' : 'Events'}</th>
                                            )}
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'נצבר בשנה' : 'Yearly Gain'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'יתרת סיום' : 'Closing'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {rows.map((r) => (
                                            <tr
                                                key={r.year}
                                                className={`border-t transition-colors ${isLight ? 'border-slate-100 hover:bg-slate-50' : 'border-white/10 hover:bg-white/5'}`}
                                            >
                                                <td className="px-3 py-2 font-semibold text-start">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        <span>{r.year}</span>
                                                        {r.isPartial && (
                                                            <span className={`text-[10px] font-normal px-1.5 py-0.5 rounded ${isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300'}`}>
                                                                {fmtMonths(r.months)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                                    {formatCurrency(r.startBalance)}
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-medium ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                                    {formatCurrency(r.contributions)}
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                    <div>{formatCurrency(r.interest)}</div>
                                                    {!isNaN(r.annualRate) && (
                                                        <div className={`text-[10px] font-normal ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                                            {r.annualRate.toFixed(1)}%
                                                        </div>
                                                    )}
                                                </td>
                                                {totals.hasOneTimeEvents && (
                                                    <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-medium ${r.oneTimeEvents === 0 ? (isLight ? 'text-slate-400' : 'text-gray-500') : r.oneTimeEvents > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                                        {Math.abs(r.oneTimeEvents) < 0.5 ? '—' : formatCurrency(r.oneTimeEvents)}
                                                    </td>
                                                )}
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-semibold ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                                    {formatCurrency(r.totalAccumulated)}
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-bold`}>
                                                    {formatCurrency(r.endBalance)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr className={`border-t-2 font-bold ${isLight ? 'border-slate-300 bg-slate-50' : 'border-white/20 bg-white/5'}`}>
                                            <td className="px-3 py-2.5 text-start">
                                                <div className="inline-flex items-center gap-1.5">
                                                    <span>{isHe ? 'סה״כ' : 'Total'}</span>
                                                    <span className={`text-[10px] font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                        ({fmtMonths(totals.months)})
                                                    </span>
                                                </div>
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                {formatCurrency(totals.startBalance)}
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                                {formatCurrency(totals.contributions)}
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                {formatCurrency(totals.interest)}
                                            </td>
                                            {totals.hasOneTimeEvents && (
                                                <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${totals.oneTimeEvents >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                                    {formatCurrency(totals.oneTimeEvents)}
                                                </td>
                                            )}
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                                {formatCurrency(totals.totalAccumulated)}
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'}`}>
                                                {formatCurrency(totals.endBalance)}
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
