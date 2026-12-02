import React, { useMemo, useState } from 'react';
import { Percent, TrendingUp, AlertTriangle, ArrowDownRight, RotateCcw } from 'lucide-react';
import { analyzeMaslekaFeeDrag } from '../../utils/pensionCalculator';
import { formatCurrency as formatCurrencyUtil } from '../../utils/formatters';

const BALANCE_FEE_PRESETS = [0.15, 0.2, 0.25, 0.35];
const DEPOSIT_FEE_PRESETS = [0, 0.5, 1.0, 1.5];

export function MaslekaFeeAnalyzerCard({
    products,
    yearsToRetirement,
    depositYears,
    fallbackReturnRate = 4,
    isLight,
    language,
}) {
    const isHe = language === 'he';
    const [targetBalanceFee, setTargetBalanceFee] = useState(0.2);
    const [targetDepositFee, setTargetDepositFee] = useState(1.0);
    // Optional per-product manual fee overrides (useful when Masleka summary omits insurance deposit/balance fees)
    const [feeOverrides, setFeeOverrides] = useState({});
    const [editingCell, setEditingCell] = useState(null); // { id, field: 'feesFromBalance' | 'feesFromDeposits', draft }
    const fmt = (val) => formatCurrencyUtil(Math.round(val || 0), language);

    const effectiveProducts = useMemo(() => {
        if (!Array.isArray(products)) return [];
        return products.map(p => {
            const ov = feeOverrides[p.id];
            if (!ov) return p;
            return {
                ...p,
                ...(ov.feesFromBalance !== undefined ? { feesFromBalance: ov.feesFromBalance } : {}),
                ...(ov.feesFromDeposits !== undefined ? { feesFromDeposits: ov.feesFromDeposits } : {}),
            };
        });
    }, [products, feeOverrides]);

    const analysis = useMemo(() => analyzeMaslekaFeeDrag(effectiveProducts, {
        targetBalanceFee,
        targetDepositFee,
        yearsToRetirement,
        depositYears,
        fallbackReturnRate,
    }), [effectiveProducts, targetBalanceFee, targetDepositFee, yearsToRetirement, depositYears, fallbackReturnRate]);

    const commitEdit = () => {
        if (!editingCell) return;
        const { id, field, draft } = editingCell;
        const raw = String(draft).trim();
        if (raw === '') {
            setFeeOverrides(prev => {
                const next = { ...prev };
                if (next[id]) {
                    const copy = { ...next[id] };
                    delete copy[field];
                    if (Object.keys(copy).length === 0) delete next[id];
                    else next[id] = copy;
                }
                return next;
            });
        } else {
            const parsed = parseFloat(raw);
            if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 15) {
                setFeeOverrides(prev => ({
                    ...prev,
                    [id]: { ...(prev[id] || {}), [field]: parsed },
                }));
            }
        }
        setEditingCell(null);
    };

    const hasOverrides = Object.keys(feeOverrides).length > 0;
    const hasAnyFees = analysis.products.some(p => p.currentBalanceFee > 0 || p.currentDepositFee > 0);
    if (!analysis.products.length || (!hasAnyFees && !hasOverrides)) return null;

    const fmtPct = (v) => `${(Number(v) || 0).toFixed(2)}%`;

    return (
        <div className={`rounded-xl border p-3.5 space-y-3 ${isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-white/[0.03] border-white/10'}`}>
            {/* Header + Target Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <div className={`p-1.5 rounded-lg ${isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300'}`}>
                        <Percent size={14} />
                    </div>
                    <div>
                        <h4 className={`text-xs sm:text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {isHe ? 'מנתח דמי ניהול ופוטנציאל חיסכון' : 'Management Fee Drag & Savings Simulator'}
                        </h4>
                        <p className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {isHe
                                ? `חישוב השפעת דמי הניהול לאורך ${Math.round(yearsToRetirement)} שנות צבירה (הוזלה רק למוצרים יקרים מהיעד)`
                                : `Impact of management fees over ${Math.round(yearsToRetirement)} years (reduces only products above target)`}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                    <div className="flex items-center gap-1">
                        <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>
                            {isHe ? 'יעד צבירה:' : 'Target bal:'}
                        </span>
                        {BALANCE_FEE_PRESETS.map(v => (
                            <button
                                key={v}
                                type="button"
                                onClick={() => setTargetBalanceFee(prev => prev === v ? null : v)}
                                title={targetBalanceFee === v
                                    ? (isHe ? 'לחץ שוב לביטול יעד צבירה' : 'Click again to clear balance fee target')
                                    : (isHe ? `הורד דמי ניהול צבירה ל-${v}%` : `Cap balance fee at ${v}%`)}
                                className={`px-1.5 py-0.5 rounded font-semibold tabular-nums border transition-colors ${targetBalanceFee === v
                                    ? (isLight ? 'bg-emerald-100 border-emerald-400 text-emerald-800' : 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200')
                                    : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                            >
                                {v}%
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-1">
                        <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>
                            {isHe ? 'יעד הפקדה:' : 'Target dep:'}
                        </span>
                        {DEPOSIT_FEE_PRESETS.map(v => (
                            <button
                                key={v}
                                type="button"
                                onClick={() => setTargetDepositFee(prev => prev === v ? null : v)}
                                title={targetDepositFee === v
                                    ? (isHe ? 'לחץ שוב לביטול יעד הפקדה' : 'Click again to clear deposit fee target')
                                    : (isHe ? `הורד דמי ניהול הפקדה ל-${v}%` : `Cap deposit fee at ${v}%`)}
                                className={`px-1.5 py-0.5 rounded font-semibold tabular-nums border transition-colors ${targetDepositFee === v
                                    ? (isLight ? 'bg-cyan-100 border-cyan-400 text-cyan-800' : 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200')
                                    : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                            >
                                {v}%
                            </button>
                        ))}
                    </div>
                    {hasOverrides && (
                        <button
                            type="button"
                            onClick={() => setFeeOverrides({})}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors ${isLight
                                ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'}`}
                            title={isHe ? 'אפס עריכות ידניות לנתוני המסלקה' : 'Reset manual fee overrides'}
                        >
                            <RotateCcw size={10} />
                            {isHe ? 'אפס' : 'Reset'}
                        </button>
                    )}
                </div>
            </div>

            {/* 3 KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className={`rounded-lg p-2.5 border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {isHe ? 'דמי ניהול משוקללים מצבירה' : 'Weighted Accumulation Fee'}
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1.5 tabular-nums">
                        <span className={`text-base font-bold ${analysis.weightedCurrentFee >= 0.4 ? 'text-rose-500' : (isLight ? 'text-slate-900' : 'text-white')}`}>
                            {fmtPct(analysis.weightedCurrentFee)}
                        </span>
                        {analysis.weightedTargetFee < analysis.weightedCurrentFee - 0.005 && (
                            <span className={`text-xs font-semibold inline-flex items-center gap-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                <ArrowDownRight size={12} />
                                {fmtPct(analysis.weightedTargetFee)}
                            </span>
                        )}
                    </div>
                    {analysis.highFeeCount > 0 && (
                        <div className={`mt-0.5 text-[10px] flex items-center gap-1 ${isLight ? 'text-rose-600' : 'text-rose-400'}`}>
                            <AlertTriangle size={10} />
                            {isHe
                                ? `${analysis.highFeeCount} מוצרים עם דמי ניהול גבוהים (≥0.5%)`
                                : `${analysis.highFeeCount} high-fee products (≥0.5%)`}
                        </div>
                    )}
                </div>

                <div className={`rounded-lg p-2.5 border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {isHe ? 'עלות דמי ניהול קיימים עד פרישה' : 'Total Current Fee Drag to Retirement'}
                    </div>
                    <div className={`text-base font-bold tabular-nums mt-0.5 ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                        -{fmt(analysis.totalCurrentFeeDrag)}
                    </div>
                    <div className={`mt-0.5 text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                        {isHe ? 'הון שנשחק בדמי ניהול וריבית דריבית אבודה' : 'Lost capital + foregone compounding'}
                    </div>
                </div>

                <div className={`rounded-lg p-2.5 border ${isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-500/30'}`}>
                    <div className={`text-[10px] flex items-center gap-1 ${isLight ? 'text-emerald-800' : 'text-emerald-300'}`}>
                        <TrendingUp size={11} />
                        {isHe ? 'חיסכון צפוי בהגעה ליעד' : 'Potential Savings at Target'}
                    </div>
                    <div className={`text-base font-bold tabular-nums mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                        +{fmt(analysis.totalCapitalSaved)}
                    </div>
                    {analysis.totalMonthlyAnnuityGain > 0 && (
                        <div className={`mt-0.5 text-[10px] font-medium tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                            ≈ +{fmt(analysis.totalMonthlyAnnuityGain)}{isHe ? '/חו׳ לקצבה' : '/mo annuity'}
                        </div>
                    )}
                </div>
            </div>

            {/* Per-Product Fee Table */}
            <div className={`rounded-lg border overflow-hidden ${isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-black/20'}`}>
                <div className="max-h-48 overflow-auto custom-scrollbar scrollbar-right">
                    <table className="w-full text-[11px] tabular-nums">
                        <thead>
                            <tr className={`border-b text-[10px] ${isLight ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-white/5 border-white/10 text-gray-400'}`}>
                                <th className="py-1.5 px-2.5 text-start font-semibold">{isHe ? 'מוצר / חברה' : 'Product / Company'}</th>
                                <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'צבירה' : 'Balance'}</th>
                                <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'דמ״נ צבירה' : 'Bal Fee'}</th>
                                <th className="py-1.5 px-2 text-end font-semibold">{isHe ? 'דמ״נ הפקדה' : 'Dep Fee'}</th>
                                <th className="py-1.5 px-2.5 text-end font-semibold">{isHe ? 'חיסכון פוטנציאלי' : 'Potential Savings'}</th>
                            </tr>
                        </thead>
                        <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                            {analysis.products.map(p => (
                                <tr key={p.id} className={isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}>
                                    <td className="py-1.5 px-2.5">
                                        <div className={`font-medium truncate max-w-[200px] ${isLight ? 'text-slate-800' : 'text-gray-100'}`} title={p.productName}>
                                            {p.productName}
                                        </div>
                                        {p.company && p.company !== p.productName && (
                                            <div className={`text-[10px] truncate max-w-[200px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{p.company}</div>
                                        )}
                                    </td>
                                    <td className="py-1.5 px-2 text-end">{fmt(p.currentBalance)}</td>
                                    <td className="py-1.5 px-2 text-end">
                                        {editingCell?.id === p.id && editingCell?.field === 'feesFromBalance' ? (
                                            <input
                                                type="number"
                                                min="0"
                                                max="15"
                                                step="0.05"
                                                autoFocus
                                                value={editingCell.draft}
                                                onChange={(e) => setEditingCell(prev => prev ? { ...prev, draft: e.target.value } : null)}
                                                onBlur={commitEdit}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') commitEdit();
                                                    if (e.key === 'Escape') setEditingCell(null);
                                                }}
                                                className={`w-14 rounded px-1 py-0.5 text-[10px] text-center font-semibold border ${isLight ? 'bg-white border-cyan-400 text-slate-900' : 'bg-black/40 border-cyan-400 text-white'}`}
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setEditingCell({ id: p.id, field: 'feesFromBalance', draft: p.currentBalanceFee ? String(p.currentBalanceFee) : '' })}
                                                title={isHe ? 'לחץ לעדכון ידני של דמי ניהול מצבירה' : 'Click to edit balance fee manually'}
                                                className={`px-1.5 py-0.5 rounded font-semibold text-[10px] cursor-pointer hover:ring-1 hover:ring-cyan-400/60 transition-all ${p.isHighFee
                                                    ? (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                                                    : p.isModerateFee
                                                        ? (isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300')
                                                        : (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')}`}
                                            >
                                                {fmtPct(p.currentBalanceFee)}
                                            </button>
                                        )}
                                    </td>
                                    <td className={`py-1.5 px-2 text-end ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {editingCell?.id === p.id && editingCell?.field === 'feesFromDeposits' ? (
                                            <input
                                                type="number"
                                                min="0"
                                                max="15"
                                                step="0.25"
                                                autoFocus
                                                value={editingCell.draft}
                                                onChange={(e) => setEditingCell(prev => prev ? { ...prev, draft: e.target.value } : null)}
                                                onBlur={commitEdit}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') commitEdit();
                                                    if (e.key === 'Escape') setEditingCell(null);
                                                }}
                                                className={`w-14 rounded px-1 py-0.5 text-[10px] text-center font-semibold border ${isLight ? 'bg-white border-cyan-400 text-slate-900' : 'bg-black/40 border-cyan-400 text-white'}`}
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setEditingCell({ id: p.id, field: 'feesFromDeposits', draft: p.currentDepositFee ? String(p.currentDepositFee) : '' })}
                                                title={isHe ? 'לחץ להזנה/עריכה של דמי ניהול מהפקדה (שימושי בביטוח מנהלים כשהמסלקה לא מדווחת)' : 'Click to edit deposit fee (useful when Masleka omits insurance deposit fees)'}
                                                className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer hover:ring-1 hover:ring-cyan-400/60 transition-all ${p.currentDepositFee > 0
                                                    ? (p.currentDepositFee >= 3
                                                        ? (isLight ? 'bg-rose-100 text-rose-700 font-semibold' : 'bg-rose-500/20 text-rose-300 font-semibold')
                                                        : (isLight ? 'text-slate-700 font-medium' : 'text-gray-200 font-medium'))
                                                    : (isLight ? 'text-slate-400 border border-dashed border-slate-300 hover:border-cyan-400' : 'text-gray-500 border border-dashed border-white/15 hover:border-cyan-400')}`}
                                            >
                                                {p.currentDepositFee > 0 ? fmtPct(p.currentDepositFee) : (isHe ? '+ הזן' : '+ set')}
                                            </button>
                                        )}
                                    </td>
                                    <td className="py-1.5 px-2.5 text-end">
                                        {p.capitalSaved > 0 ? (
                                            <div>
                                                <span className={`font-bold ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>+{fmt(p.capitalSaved)}</span>
                                                {p.monthlyAnnuityGain > 0 && (
                                                    <div className={`text-[9px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                                        +{fmt(p.monthlyAnnuityGain)}{isHe ? '/חו׳' : '/mo'}
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <span className={isLight ? 'text-slate-400' : 'text-gray-500'}>
                                                {isHe ? 'בתוך היעד' : 'On target'}
                                            </span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
