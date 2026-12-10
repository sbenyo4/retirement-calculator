import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, ReceiptText } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { calculateRetirementProjection } from '../utils/calculator';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';

export default function TaxEfficiencyModal({ isOpen, onClose, inputs, results, language }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(isOpen, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });
    useBodyScrollLock(isOpen);

    const fmt = (v) => formatCurrencyUtil(Math.round(v || 0), language);

    const yearlyRows = useMemo(() => {
        if (!isOpen || !Array.isArray(results?.history)) return [];
        const decum = results.history.filter((h) => h.phase === 'decumulation');
        const byYear = new Map();
        for (const h of decum) {
            const key = h.calendarYear ?? Math.round(h.age);
            const gross = h.yearlyGrossWithdrawal ?? (h.withdrawal || 0);
            const net = h.yearlyNetWithdrawal ?? Math.max(0, gross - (h.yearlyTaxPaid || 0));
            const tax = h.yearlyTaxPaid ?? Math.max(0, gross - net);
            const refillTax = h.safeRefillTax || 0;
            const existing = byYear.get(key);
            if (!existing) {
                byYear.set(key, {
                    year: h.calendarYear ?? Math.round(h.age),
                    age: Math.round(h.age),
                    gross,
                    net,
                    tax,
                    refillTax,
                });
            } else {
                existing.gross += gross;
                existing.net += net;
                existing.tax += tax;
                existing.refillTax += refillTax;
            }
        }
        return Array.from(byYear.values()).map((r) => {
            const totalTax = r.tax + r.refillTax;
            const effRate = r.gross > 0 ? (r.tax / r.gross) * 100 : 0;
            return { ...r, totalTax, effRate };
        });
    }, [isOpen, results?.history]);

    const totals = useMemo(() => {
        const totalGross = yearlyRows.reduce((s, r) => s + r.gross, 0);
        const totalNet = yearlyRows.reduce((s, r) => s + r.net, 0);
        const totalWithdrawalTax = yearlyRows.reduce((s, r) => s + r.tax, 0);
        const totalRefillTax = results?.totalRefillTaxPaid ?? yearlyRows.reduce((s, r) => s + r.refillTax, 0);
        const totalTax = results?.totalTaxPaid ?? (totalWithdrawalTax + totalRefillTax);
        const effTaxPct = totalGross > 0 ? (totalWithdrawalTax / totalGross) * 100 : 0;
        const netEfficiencyPct = totalGross > 0 ? (totalNet / totalGross) * 100 : 100;
        return { totalGross, totalNet, totalWithdrawalTax, totalRefillTax, totalTax, effTaxPct, netEfficiencyPct };
    }, [yearlyRows, results?.totalTaxPaid, results?.totalRefillTaxPaid]);

    // Compare Taxable vs Tax-Free Refill when buckets + custom safe amount + refill are active
    const refillTaxComparison = useMemo(() => {
        if (!isOpen || !inputs?.enableBuckets || !inputs?.bucketSafeRefill) return null;
        if (inputs.bucketSafeAmount === null || inputs.bucketSafeAmount === undefined || inputs.bucketSafeAmount === '') return null;
        try {
            const taxableProj = calculateRetirementProjection({ ...inputs, bucketSafeRefillTaxable: true });
            const taxFreeProj = calculateRetirementProjection({ ...inputs, bucketSafeRefillTaxable: false });
            return {
                taxableTax: taxableProj?.totalTaxPaid || 0,
                taxFreeTax: taxFreeProj?.totalTaxPaid || 0,
                taxableEnd: taxableProj?.balanceAtEnd || 0,
                taxFreeEnd: taxFreeProj?.balanceAtEnd || 0,
                savedTax: (taxableProj?.totalTaxPaid || 0) - (taxFreeProj?.totalTaxPaid || 0),
                endGain: (taxFreeProj?.balanceAtEnd || 0) - (taxableProj?.balanceAtEnd || 0),
            };
        } catch {
            return null;
        }
    }, [isOpen, inputs]);

    if (!isOpen) return null;

    const parsedTax = parseFloat(inputs?.taxRate);
    const statutoryTax = Number.isFinite(parsedTax) ? parsedTax : 25;

    return createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                role="dialog"
                aria-modal="true"
                aria-label={isHe ? 'דוח מס מצטבר ויעילות משיכות בפרישה' : 'Cumulative Tax & Withdrawal Efficiency'}
                className={`relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${isLight ? 'bg-white ring-1 ring-slate-200 text-slate-900' : 'bg-slate-900 ring-1 ring-white/15 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    className={`flex items-center justify-between px-5 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <div className={`p-1.5 rounded-lg shrink-0 ${isLight ? 'bg-amber-50 text-amber-600' : 'bg-amber-500/20 text-amber-300'}`}>
                            <ReceiptText size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 className="font-bold text-sm truncate">
                                {isHe ? 'דוח מס מצטבר ויעילות משיכות בפרישה' : 'Cumulative Tax & Withdrawal Efficiency'}
                            </h3>
                            <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `מס רווחי הון סטטוטורי: ${statutoryTax}% (חל רק על מרכיב הרווח)`
                                    : `Statutory capital gains tax: ${statutoryTax}% (profit portion only)`}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                    <div className="relative z-10 p-4 space-y-3.5 overflow-y-auto custom-scrollbar scrollbar-right">
                        {/* 4 KPI Summary Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/15'}`}>
                                <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? 'סה״כ משיכות ברוטו' : 'Total Gross'}
                                </div>
                                <div className="text-xs font-bold mt-0.5 tabular-nums">
                                    <span dir="ltr" className="inline-block">{fmt(totals.totalGross)}</span>
                                </div>
                            </div>
                            <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-400/20'}`}>
                                <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? 'סה״כ נטו שהתקבל' : 'Total Net Received'}
                                </div>
                                <div className={`text-xs font-bold mt-0.5 tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                    <span dir="ltr" className="inline-block">{fmt(totals.totalNet)}</span>
                                </div>
                                <div className={`text-[9.5px] ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>
                                    {isHe ? `יעילות נטו: ${totals.netEfficiencyPct.toFixed(1)}%` : `Net eff.: ${totals.netEfficiencyPct.toFixed(1)}%`}
                                </div>
                            </div>
                            <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-rose-50/70 border-rose-200' : 'bg-rose-500/10 border-rose-400/20'}`}>
                                <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? 'סה״כ מס רווחי הון' : 'Total Tax Paid'}
                                </div>
                                <div className={`text-xs font-bold mt-0.5 tabular-nums ${isLight ? 'text-rose-700' : 'text-rose-300'}`}>
                                    <span dir="ltr" className="inline-block">{fmt(totals.totalTax)}</span>
                                </div>
                                {totals.totalRefillTax > 100 && (
                                    <div className="text-[9.5px] text-sky-400">
                                        {isHe ? `מזה Refill: ${fmt(totals.totalRefillTax)}` : `Refill tax: ${fmt(totals.totalRefillTax)}`}
                                    </div>
                                )}
                            </div>
                            <div className={`rounded-xl p-2.5 border ${isLight ? 'bg-indigo-50/70 border-indigo-200' : 'bg-indigo-500/10 border-indigo-400/20'}`}>
                                <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? 'שיעור מס אפקטיבי' : 'Effective Tax Rate'}
                                </div>
                                <div className={`text-xs font-bold mt-0.5 tabular-nums ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                    {totals.effTaxPct.toFixed(1)}%
                                </div>
                                <div className={`text-[9.5px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? `מול ${statutoryTax}% סטטוטורי` : `vs ${statutoryTax}% statutory`}
                                </div>
                            </div>
                        </div>

                        {/* Refill Tax-Free vs Taxable comparison (when Refill is active) */}
                        {refillTaxComparison && (
                            <div className={`rounded-xl p-2.5 border text-[11px] flex items-center justify-between gap-2 flex-wrap ${isLight ? 'bg-sky-50/70 border-sky-200 text-slate-700' : 'bg-sky-500/10 border-sky-400/25 text-sky-100'}`}>
                                <span>
                                    {isHe
                                        ? `השוואת Refill: מעבר מסלול ללא מס (קופת גמל להשקעה) חוסך `
                                        : `Refill comparison: tax-free track switching saves `}
                                    <strong className="text-emerald-500">
                                        <span dir="ltr" className="inline-block">{fmt(Math.max(0, refillTaxComparison.savedTax))}</span>
                                    </strong>
                                    {isHe ? ' במס, ומוסיף ' : ' in tax and adds '}
                                    <strong className="text-emerald-500">
                                        <span dir="ltr" className="inline-block">+{fmt(Math.max(0, refillTaxComparison.endGain))}</span>
                                    </strong>
                                    {isHe ? ' ליתרה הסופית.' : ' to end balance.'}
                                </span>
                            </div>
                        )}

                        {/* Year-by-Year Tax Table */}
                        <div className={`rounded-xl border overflow-hidden ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                <div className="max-h-72 overflow-y-auto custom-scrollbar scrollbar-right">
                                    <table className="w-full text-xs tabular-nums border-collapse">
                                        <thead className={`sticky top-0 z-10 ${isLight ? 'bg-slate-100 text-slate-600' : 'bg-slate-900/95 text-gray-300'}`}>
                                            <tr>
                                                <th className="py-2 px-2.5 text-start font-semibold">{isHe ? 'שנה' : 'Year'}</th>
                                                <th className="py-2 px-2 text-center font-semibold">{isHe ? 'גיל' : 'Age'}</th>
                                                <th className="py-2 px-2.5 text-end font-semibold">{isHe ? 'ברוטו' : 'Gross'}</th>
                                                <th className="py-2 px-2.5 text-end font-semibold">{isHe ? 'נטו' : 'Net'}</th>
                                                <th className="py-2 px-2.5 text-end font-semibold">{isHe ? 'מס' : 'Tax'}</th>
                                                <th className="py-2 px-2.5 text-end font-semibold">{isHe ? 'מס אפקטיבי' : 'Eff. Tax'}</th>
                                            </tr>
                                        </thead>
                                        <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                                            {yearlyRows.map((row) => (
                                                <tr key={row.year} className={isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}>
                                                    <td className="py-1.5 px-2.5 text-start font-medium">{row.year}</td>
                                                    <td className="py-1.5 px-2 text-center opacity-75">{row.age}</td>
                                                    <td className="py-1.5 px-2.5 text-end"><span dir="ltr" className="inline-block">{fmt(row.gross)}</span></td>
                                                    <td className="py-1.5 px-2.5 text-end text-emerald-500 font-medium"><span dir="ltr" className="inline-block">{fmt(row.net)}</span></td>
                                                    <td className="py-1.5 px-2.5 text-end text-rose-400">
                                                        <span dir="ltr" className="inline-block">{fmt(row.totalTax)}</span>
                                                        {row.refillTax > 10 && (
                                                            <span className="ms-1 text-[9px] text-sky-400">↻</span>
                                                        )}
                                                    </td>
                                                    <td className="py-1.5 px-2.5 text-end opacity-85">{row.effRate.toFixed(1)}%</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
                );
}
