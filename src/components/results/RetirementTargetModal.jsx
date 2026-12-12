import { useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../contexts/ThemeContext';
import { Info, X } from 'lucide-react';
import { useDraggable } from '../../hooks/useDraggable';
import { isNominalModel } from '../../utils/calculator';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';

export function RetirementTargetModal({ isOpen, onClose, inputs, results, language, currency }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen);
    useBodyScrollLock(isOpen);

    const derived = useMemo(() => {
        const projected = Math.round(results?.balanceAtRetirement || 0);
        const required  = Math.round(results?.requiredCapitalAtRetirement || 0);
        const yearsToRet = Math.max(0, parseFloat(inputs?.retirementStartAge) - parseFloat(inputs?.currentAge));
        const inf = parseFloat(inputs?.inflationRate) || 0;
        // Legacy real model: the target is in today's money, so grow it to retirement; nominal model: it is fixed
        const netFallback = Math.round((parseFloat(inputs?.monthlyNetIncomeDesired) || 0) * (isNominalModel(inputs) ? 1 : Math.pow(1 + inf / 100, yearsToRet)));
        const net = Math.round(results?.initialNetWithdrawal ?? netFallback);
        const gap  = projected - required;
        const isOk = gap >= 0;
        const pct  = required > 0 ? Math.min(Math.round(projected / required * 100), 200) : 100;
        return { projected, required, net, gap, isOk, pct };
    }, [inputs, results?.balanceAtRetirement, results?.requiredCapitalAtRetirement, results?.initialNetWithdrawal]);

    const { projected, required, net, gap, isOk, pct } = derived;

    const fmt = useCallback(v => {
        const abs  = Math.abs(v);
        const sign = v < 0 ? '-' : '';
        if (abs >= 1_000_000) return `${sign}${currency}${(abs / 1_000_000).toFixed(1)}M`;
        if (abs >= 1_000)     return `${sign}${currency}${Math.round(abs / 1000).toLocaleString()}K`;
        return `${sign}${currency}${abs.toLocaleString()}`;
    }, [currency]);

    const benchmarks = useMemo(() => [
        { rate: '4%',   note: isHe ? 'כלל 4%' : '4% Rule',       mult: 25   },
        { rate: '3.5%', note: isHe ? 'שמרני' : 'Conservative',    mult: 28.6 },
        { rate: '3%',   note: isHe ? 'מאוד שמרני' : 'Very cons.', mult: 33.3 },
    ], [isHe]);

    if (!isOpen) return null;

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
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
                    className={`relative z-10 flex items-center justify-between px-5 py-4 border-b shrink-0 cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-300' : 'border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2.5">
                        <div className={`p-1.5 rounded-lg ${isLight ? 'bg-purple-50 text-purple-600' : 'bg-purple-500/20 text-purple-400'}`}>
                            <Info size={16} />
                        </div>
                        <div>
                            <span className={`font-bold text-base ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                {isHe ? 'יעד הון לגיל הפרישה' : 'Retirement Capital Target'}
                            </span>
                            <span className={`ms-2 text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe ? `גיל ${inputs?.retirementStartAge}` : `age ${inputs?.retirementStartAge}`}
                            </span>
                        </div>
                    </div>
                    <button onClick={onClose} className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}>
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                <div className="relative z-10 overflow-y-auto custom-scrollbar scrollbar-right p-5 space-y-5">

                    {/* Primary comparison */}
                    <div className={`rounded-xl p-4 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                        <div className="flex justify-between items-start gap-4 mb-3">
                            <div>
                                <div className={`text-[10px] mb-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                    {isHe ? 'תחזית בגיל הפרישה' : 'Projected at retirement'}
                                </div>
                                <div className={`text-xl font-bold ${isLight ? 'text-slate-800' : 'text-white'}`} dir="ltr">{fmt(projected)}</div>
                            </div>
                            {required > 0 && (
                                <div className={isHe ? 'text-start' : 'text-end'}>
                                    <div className={`text-[10px] mb-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                        {isHe ? 'הון נדרש (מחשבון)' : 'Required (calculator)'}
                                    </div>
                                    <div className={`text-xl font-bold ${isLight ? 'text-slate-600' : 'text-gray-300'}`} dir="ltr">{fmt(required)}</div>
                                </div>
                            )}
                        </div>
                        {required > 0 && (
                            <>
                                <div className={`w-full h-2.5 rounded-full overflow-hidden mb-2 ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                    <div
                                        className={`h-full rounded-full transition-all ${isOk ? 'bg-green-500' : pct > 80 ? 'bg-amber-500' : 'bg-red-500'}`}
                                        style={{ width: `${Math.min(pct, 100)}%` }}
                                    />
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className={`text-xs font-semibold ${isOk ? (isLight ? 'text-green-600' : 'text-green-400') : pct > 80 ? (isLight ? 'text-amber-600' : 'text-amber-400') : (isLight ? 'text-red-600' : 'text-red-400')}`}>
                                        {pct}% {isOk ? (isHe ? '✓ מכוסה' : '✓ on track') : (isHe ? '⚠ חסר' : '⚠ short')}
                                    </span>
                                    <span className={`text-xs font-medium ${isOk ? (isLight ? 'text-green-600' : 'text-green-400') : (isLight ? 'text-red-600' : 'text-red-400')}`} dir="ltr">
                                        {isOk ? '+' : ''}{fmt(gap)}
                                    </span>
                                </div>
                            </>
                        )}
                    </div>

                    {/* Rule-of-thumb benchmarks */}
                    {net > 0 && (
                        <div>
                            <div className={`text-[10px] font-medium mb-2 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe ? 'כללי אצבע לפי שיעור משיכה' : 'Rule-of-thumb by withdrawal rate'}
                            </div>
                            <div className="space-y-1.5">
                                {benchmarks.map(b => {
                                    const bTarget = Math.round(net * 12 * b.mult);
                                    const bGap    = projected - bTarget;
                                    const bPct    = Math.min(Math.round(projected / bTarget * 100), 100);
                                    const bOk     = bGap >= 0;
                                    return (
                                        <div key={b.rate} className={`flex items-center gap-2 rounded-lg px-3 py-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                            <div className="shrink-0" style={{ minWidth: 72 }}>
                                                <span className={`text-[11px] font-bold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{b.rate}</span>
                                                <span className={`ms-1 text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{b.note}</span>
                                            </div>
                                            <div className="flex-1">
                                                <div className={`w-full h-1.5 rounded-full ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                                    <div className={`h-full rounded-full ${bOk ? 'bg-green-500' : 'bg-amber-500'}`} style={{ width: `${bPct}%` }} />
                                                </div>
                                            </div>
                                            <div className="shrink-0" style={{ minWidth: 68 }}>
                                                <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`} dir="ltr">{fmt(bTarget)}</span>
                                            </div>
                                            <div className="shrink-0 text-end" style={{ minWidth: 56 }}>
                                                <span className={`text-[11px] font-medium ${bOk ? (isLight ? 'text-green-600' : 'text-green-400') : (isLight ? 'text-amber-600' : 'text-amber-400')}`} dir="ltr">
                                                    {bOk ? '+' : ''}{fmt(bGap)}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}

                                {/* Calculator row */}
                                {required > 0 && (() => {
                                    const bGap = projected - required;
                                    const bPct = Math.min(Math.round(projected / required * 100), 100);
                                    const bOk  = bGap >= 0;
                                    return (
                                        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 border ${isLight ? 'bg-purple-50 border-purple-100' : 'bg-purple-500/10 border-purple-500/20'}`}>
                                            <div className="shrink-0" style={{ minWidth: 72 }}>
                                                <span className={`text-[11px] font-bold ${isLight ? 'text-purple-600' : 'text-purple-400'}`}>
                                                    {isHe ? 'מחשבון' : 'Calc.'}
                                                </span>
                                            </div>
                                            <div className="flex-1">
                                                <div className={`w-full h-1.5 rounded-full ${isLight ? 'bg-purple-100' : 'bg-purple-900/30'}`}>
                                                    <div className={`h-full rounded-full ${bOk ? 'bg-purple-500' : 'bg-purple-400'}`} style={{ width: `${bPct}%` }} />
                                                </div>
                                            </div>
                                            <div className="shrink-0" style={{ minWidth: 68 }}>
                                                <span className={`text-[11px] font-semibold ${isLight ? 'text-purple-600' : 'text-purple-400'}`} dir="ltr">{fmt(required)}</span>
                                            </div>
                                            <div className="shrink-0 text-end" style={{ minWidth: 56 }}>
                                                <span className={`text-[11px] font-medium ${bOk ? (isLight ? 'text-green-600' : 'text-green-400') : (isLight ? 'text-amber-600' : 'text-amber-400')}`} dir="ltr">
                                                    {bOk ? '+' : ''}{fmt(bGap)}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>

                            <p className={`text-[10px] mt-3 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {(() => {
                                    const inf = parseFloat(inputs?.inflationRate) || 0;
                                    if (inf > 0 && isNominalModel(inputs)) {
                                        return isHe
                                            ? `* משיכה חודשית נטו: ${currency}${net.toLocaleString()} · ${results?.valueView === 'today' ? `כוח קנייה של היום (אינפלציה ${inf}%, הערכה)` : 'הסכומים שיופיעו בחשבון'}`
                                            : `* Net monthly withdrawal: ${currency}${net.toLocaleString()}/mo · ${results?.valueView === 'today' ? `today's purchasing power (${inf}% inflation, estimate)` : 'amounts as they will show in the account'}`;
                                    }
                                    if (inf > 0) {
                                        return isHe
                                            ? `* משיכה חודשית נטו: ${currency}${net.toLocaleString()} · ערכים ריאליים (כוח קנייה של היום, מנוכה אינפלציה ${inf}%)`
                                            : `* Net monthly withdrawal: ${currency}${net.toLocaleString()}/mo · Real values (today's purchasing power, ${inf}% inflation)`;
                                    }
                                    return isHe
                                        ? `* משיכה חודשית נטו: ${currency}${net.toLocaleString()} · ערכים נומינליים (אינפלציה 0%, גיל ${inputs?.retirementStartAge})`
                                        : `* Net monthly withdrawal: ${currency}${net.toLocaleString()}/mo · Nominal values (0% inflation, age ${inputs?.retirementStartAge})`;
                                })()}
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
