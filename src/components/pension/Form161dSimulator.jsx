import React, { useMemo, useState } from 'react';
import { Scale, CheckCircle2, Coins, CalendarClock, Info, RotateCcw } from 'lucide-react';
import { calculateForm161dOptimization, resolvePensionExemption } from '../../utils/pensionCalculator';
import { formatCurrency as formatCurrencyUtil } from '../../utils/formatters';

export function Form161dSimulator({
    defaultMonthlyGrossPension = 0,
    officialRetirementAge = 67,
    defaultYearsInRetirement = 23,
    realReturnPctOver = () => 4,
    form161d = null,
    onChangeForm161d = null,
    fiscalParameters,
    familyStatus,
    isLight,
    language,
}) {
    const isHe = language === 'he';
    const fmt = (val) => formatCurrencyUtil(Math.round(val || 0), language);

    const [customGrossPension, setCustomGrossPension] = useState(null);
    const [localPastSeverance, setLocalPastSeverance] = useState(0);
    const [localCommutationAmount, setLocalCommutationAmount] = useState(0);
    const [localCommutationSource, setLocalCommutationSource] = useState('provident');
    const [yearsInRetirement, setYearsInRetirement] = useState(() => Math.max(15, Math.min(35, Math.round(defaultYearsInRetirement || 23))));

    const pastSeverance = onChangeForm161d ? (parseFloat(form161d?.pastExemptSeverance) || 0) : localPastSeverance;
    const commutationAmount = onChangeForm161d ? (parseFloat(form161d?.commutationAmount) || 0) : localCommutationAmount;
    const commutationSource = onChangeForm161d ? (form161d?.commutationSource === 'pension' ? 'pension' : 'provident') : localCommutationSource;

    const maxMonthlyExemption = resolvePensionExemption(fiscalParameters, officialRetirementAge).maxMonthly;
    const totalExemptBasket = maxMonthlyExemption * 180;

    const setPastSeverance = (val) => {
        const next = Math.max(0, parseFloat(val) || 0);
        const maxCommutation = Math.max(0, totalExemptBasket - next * 1.35);
        const clampedCommutation = Math.min(commutationAmount, maxCommutation);
        if (onChangeForm161d) {
            onChangeForm161d({ pastExemptSeverance: next, commutationAmount: clampedCommutation, commutationSource });
        } else {
            setLocalPastSeverance(next);
            if (clampedCommutation !== localCommutationAmount) {
                setLocalCommutationAmount(clampedCommutation);
            }
        }
    };
    const setCommutationAmount = (val) => {
        const next = Math.max(0, parseFloat(val) || 0);
        if (onChangeForm161d) {
            onChangeForm161d({ pastExemptSeverance: pastSeverance, commutationAmount: next, commutationSource });
        } else {
            setLocalCommutationAmount(next);
        }
    };
    const setCommutationSource = (src) => {
        const next = src === 'pension' ? 'pension' : 'provident';
        if (onChangeForm161d) {
            onChangeForm161d({ pastExemptSeverance: pastSeverance, commutationAmount, commutationSource: next });
        } else {
            setLocalCommutationSource(next);
        }
    };

    const activeGrossPension = customGrossPension !== null ? customGrossPension : Math.round(defaultMonthlyGrossPension || 0);

    const params = useMemo(() => ({
        ...(fiscalParameters || {}),
        familyStatus: familyStatus || 'single',
        retirementAge: officialRetirementAge,
        officialRetirementAge,
    }), [fiscalParameters, familyStatus, officialRetirementAge]);

    const portfolioRealReturnPct = realReturnPctOver(yearsInRetirement);
    const result = useMemo(() => calculateForm161dOptimization({
        monthlyGrossPension: activeGrossPension,
        pastExemptSeverance: pastSeverance,
        commutationAmount,
        commutationSource,
        portfolioRealReturnPct,
        yearsInRetirement,
        parameters: params,
    }), [activeGrossPension, pastSeverance, commutationAmount, commutationSource, portfolioRealReturnPct, yearsInRetirement, params]);

    const basket = result.totalBasket || 1;
    const sevPct = Math.min(100, (result.severanceImpact / basket) * 100);
    const commPct = Math.min(100 - sevPct, (result.effectiveCommutation / basket) * 100);
    const penPct = Math.max(0, 100 - sevPct - commPct);
    const breakEvenAge = Number.isFinite(result.breakEvenYears) && result.breakEvenYears > 0
        ? Math.round(officialRetirementAge + result.breakEvenYears)
        : null;

    return (
        <div className={`rounded-xl border p-4 space-y-4 ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                    <div className={`p-2 rounded-xl ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'}`}>
                        <Scale size={16} />
                    </div>
                    <div>
                        <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {isHe ? 'סימולטור קיבוע זכויות (טופס 161ד)' : 'Form 161d Tax Rights Fixation Simulator'}
                        </h3>
                        <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {isHe
                                ? `סל הון פטור כולל (2026): ${fmt(result.totalBasket)} (180 × ${fmt(result.totalBasket / 180)}/חו׳) — חלוקה בין קצבה פטורה להיוון חד-פעמי`
                                : `Total 2026 exempt capital basket: ${fmt(result.totalBasket)} — split between monthly pension exemption and lump-sum commutation`}
                        </p>
                    </div>
                </div>
                {(customGrossPension !== null || pastSeverance > 0 || commutationAmount > 0) && (
                    <button
                        type="button"
                        onClick={() => {
                            setCustomGrossPension(null);
                            setPastSeverance(0);
                            setCommutationAmount(0);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${isLight
                            ? 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                            : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'}`}
                    >
                        <RotateCcw size={11} />
                        {isHe ? 'איפוס' : 'Reset'}
                    </button>
                )}
            </div>

            {/* Exempt Capital Basket Bar */}
            <div className="space-y-1.5">
                <div className="h-3 w-full rounded-full overflow-hidden flex bg-slate-200/70 dark:bg-white/10">
                    {sevPct > 0 && (
                        <div style={{ width: `${sevPct}%` }} className="bg-rose-500 transition-all" title={isHe ? `קיזוז פיצויים (×1.35): ${fmt(result.severanceImpact)}` : `Severance offset (×1.35): ${fmt(result.severanceImpact)}`} />
                    )}
                    {commPct > 0 && (
                        <div style={{ width: `${commPct}%` }} className="bg-amber-500 transition-all" title={isHe ? `היוון חד-פעמי פטור: ${fmt(result.effectiveCommutation)}` : `Tax-free commutation: ${fmt(result.effectiveCommutation)}`} />
                    )}
                    {penPct > 0 && (
                        <div style={{ width: `${penPct}%` }} className="bg-emerald-500 transition-all" title={isHe ? `יתרת סל לפטור קצבה: ${fmt(result.remainingBasket)}` : `Remaining basket for pension: ${fmt(result.remainingBasket)}`} />
                    )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        <span className={isLight ? 'text-slate-600' : 'text-gray-300'}>
                            {isHe ? 'פטור לקצבה:' : 'Pension exemption:'} <strong>{fmt(result.remainingBasket)}</strong> ({Math.round(penPct)}%)
                        </span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        <span className={isLight ? 'text-slate-600' : 'text-gray-300'}>
                            {isHe ? 'היוון חד-פעמי:' : 'Commutation:'} <strong>{fmt(result.effectiveCommutation)}</strong> ({Math.round(commPct)}%)
                        </span>
                    </span>
                    {result.severanceImpact > 0 && (
                        <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-rose-500" />
                            <span className={isLight ? 'text-rose-700' : 'text-rose-300'}>
                                {isHe ? 'קיזוז פיצויים (×1.35):' : 'Severance (×1.35):'} <strong>{fmt(result.severanceImpact)}</strong>
                            </span>
                        </span>
                    )}
                </div>
            </div>

            {/* Interactive Controls */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Gross Monthly Pension */}
                <div className={`rounded-lg p-3 border space-y-1.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <label className={`block text-[11px] font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? `קצבה חודשית ברוטו בגיל ${officialRetirementAge}` : `Monthly Gross Pension at ${officialRetirementAge}`}
                    </label>
                    <input
                        type="number"
                        min="0"
                        step="500"
                        value={activeGrossPension}
                        onChange={(e) => setCustomGrossPension(Math.max(0, parseFloat(e.target.value) || 0))}
                        className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums border ${isLight
                            ? 'bg-white border-slate-300 text-slate-900'
                            : 'bg-black/30 border-white/20 text-white'}`}
                    />
                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {isHe ? `מדרגת מס שולית: ${Math.round(result.marginalRate * 100)}%` : `Marginal tax bracket: ${Math.round(result.marginalRate * 100)}%`}
                    </div>
                </div>

                {/* Past Exempt Severance */}
                <div className={`rounded-lg p-3 border space-y-1.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <label className={`block text-[11px] font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? 'פיצויים פטורים שנמשכו (32 שנים)' : 'Past Exempt Severance (32 yrs)'}
                    </label>
                    <input
                        type="number"
                        min="0"
                        step="10000"
                        value={pastSeverance}
                        onChange={(e) => setPastSeverance(Math.max(0, parseFloat(e.target.value) || 0))}
                        className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums border ${isLight
                            ? 'bg-white border-slate-300 text-slate-900'
                            : 'bg-black/30 border-white/20 text-white'}`}
                    />
                    <div className={`text-[10px] ${isLight ? 'text-rose-600/80' : 'text-rose-300/80'}`}>
                        {pastSeverance > 0
                            ? (isHe ? `מקזז ${fmt(result.severanceImpact)} מהסל (×1.35)` : `Reduces basket by ${fmt(result.severanceImpact)} (×1.35)`)
                            : (isHe ? 'משיכת פיצויים פטורים מקזזת ×1.35 מהסל' : 'Tax-exempt severance reduces basket by 1.35×')}
                    </div>
                </div>

                {/* Years of Pension Payout */}
                <div className={`rounded-lg p-3 border space-y-1.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <label className={`block text-[11px] font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? 'שנות קבלת קצבה (לחישוב כולל)' : 'Years of Pension Payout'}
                    </label>
                    <div className="flex items-center gap-1.5">
                        {[15, 20, 23, 28].map(y => (
                            <button
                                key={y}
                                type="button"
                                onClick={() => setYearsInRetirement(y)}
                                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold tabular-nums border transition-colors ${yearsInRetirement === y
                                    ? (isLight ? 'bg-indigo-100 border-indigo-400 text-indigo-800' : 'bg-indigo-500/25 border-indigo-400/60 text-indigo-200')
                                    : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                            >
                                {y}
                            </button>
                        ))}
                    </div>
                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {isHe ? `עד גיל ${Math.round(officialRetirementAge + yearsInRetirement)}` : `Up to age ${Math.round(officialRetirementAge + yearsInRetirement)}`}
                    </div>
                </div>
            </div>

            {/* Commutation Source + Slider */}
            <div className={`rounded-xl p-3.5 border space-y-2.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                {/* Source toggle: Separate Provident vs Out of Pension Fund */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? 'מקור כספי ההיוון:' : 'Commutation source:'}
                    </span>
                    <div className={`inline-flex rounded-lg p-0.5 border text-[11px] ${isLight ? 'bg-slate-200/70 border-slate-300' : 'bg-black/30 border-white/10'}`}>
                        <button
                            type="button"
                            onClick={() => setCommutationSource('provident')}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${commutationSource === 'provident'
                                ? (isLight ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'bg-white/15 text-white font-semibold')
                                : (isLight ? 'text-slate-600 hover:text-slate-900' : 'text-gray-400 hover:text-gray-200')}`}
                        >
                            {isHe ? 'קופת גמל נפרדת (הקצבה לא יורדת)' : 'Separate provident (annuity unchanged)'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setCommutationSource('pension')}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${commutationSource === 'pension'
                                ? (isLight ? 'bg-white text-amber-800 shadow-sm font-semibold' : 'bg-amber-500/25 text-amber-200 font-semibold')
                                : (isLight ? 'text-slate-600 hover:text-slate-900' : 'text-gray-400 hover:text-gray-200')}`}
                        >
                            {isHe ? 'מתוך צבירת הפנסיה (מקטין קצבה ÷200)' : 'From pension fund (reduces annuity ÷200)'}
                        </button>
                    </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`text-xs font-semibold ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                        {isHe ? 'היוון חד-פעמי פטור ממס (נכנס לתיק הנזיל בגיל ' + officialRetirementAge + '):' : `Tax-free lump-sum commutation (added to portfolio at ${officialRetirementAge}):`}
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}>
                        {fmt(result.effectiveCommutation)}
                    </span>
                </div>
                <input
                    type="range"
                    min={0}
                    max={Math.max(0, result.basketAfterSeverance)}
                    step={10000}
                    value={result.effectiveCommutation}
                    onChange={(e) => setCommutationAmount(parseInt(e.target.value, 10) || 0)}
                    className="w-full accent-amber-500 cursor-pointer"
                />
                <div className="flex flex-wrap gap-1.5">
                    {[
                        { label: isHe ? '0% (מקסימום לקצבה)' : '0% (Max pension)', val: 0 },
                        { label: '25%', val: Math.round(result.basketAfterSeverance * 0.25) },
                        { label: '50%', val: Math.round(result.basketAfterSeverance * 0.5) },
                        { label: isHe ? '100% (מקסימום היוון)' : '100% (Max lump-sum)', val: result.basketAfterSeverance },
                    ].map(btn => (
                        <button
                            key={btn.label}
                            type="button"
                            onClick={() => setCommutationAmount(btn.val)}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${Math.abs(result.effectiveCommutation - btn.val) < 5000
                                ? (isLight ? 'bg-amber-100 border-amber-400 text-amber-900 font-semibold' : 'bg-amber-500/25 border-amber-400/60 text-amber-200 font-semibold')
                                : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                        >
                            {btn.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* 4 KPI Result Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className={`rounded-xl p-3 border ${isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-500/30'}`}>
                    <div className={`text-[10px] font-medium ${isLight ? 'text-emerald-800' : 'text-emerald-300'}`}>
                        {isHe ? 'פטור חודשי לקצבה' : 'Monthly Exempt Pension'}
                    </div>
                    <div className={`text-base font-bold tabular-nums mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                        {fmt(result.chosenMonthlyExemption)}
                    </div>
                    <div className={`text-[10px] tabular-nums mt-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {isHe ? `מתוך מקס׳ ${fmt(result.fullMonthlyExemption)}` : `of max ${fmt(result.fullMonthlyExemption)}`}
                    </div>
                </div>

                <div className={`rounded-xl p-3 border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <div className={`text-[10px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <CheckCircle2 size={11} className="text-indigo-500" />
                        {isHe ? 'קצבה נטו חודשית' : 'Monthly Net Pension'}
                    </div>
                    <div className={`text-base font-bold tabular-nums mt-0.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {fmt(result.monthlyNetWithSplit)}
                    </div>
                    <div className={`text-[10px] tabular-nums mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                        +{fmt(result.monthlyTaxSaving)}{isHe ? '/חו׳ חיסכון מס' : '/mo tax saved'}
                    </div>
                </div>

                <div className={`rounded-xl p-3 border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <div className={`text-[10px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <Coins size={11} className="text-amber-500" />
                        {isHe ? 'חיסכון מס בהיוון היום' : 'Lump-Sum Tax Saved'}
                    </div>
                    <div className={`text-base font-bold tabular-nums mt-0.5 ${result.lumpSumTaxSavedToday > 0 ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                        {fmt(result.lumpSumTaxSavedToday)}
                    </div>
                    <div className={`text-[10px] tabular-nums mt-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {result.monthlyLossVsFullPension > 0
                            ? (isHe ? `עלות: -${fmt(result.monthlyLossVsFullPension)}/חו׳ בקצבה` : `Cost: -${fmt(result.monthlyLossVsFullPension)}/mo`)
                            : (isHe ? 'ללא פגיעה בקצבה' : 'No monthly loss')}
                    </div>
                </div>

                <div className={`rounded-xl p-3 border ${isLight ? 'bg-white border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    <div className={`text-[10px] font-medium flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <CalendarClock size={11} className="text-cyan-500" />
                        {isHe ? 'נקודת איזון (Break-Even)' : 'Break-Even Point'}
                    </div>
                    <div className={`text-base font-bold tabular-nums mt-0.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {breakEvenAge
                            ? (isHe ? `גיל ${breakEvenAge}` : `Age ${breakEvenAge}`)
                            : (result.effectiveCommutation === 0
                                ? (isHe ? 'מקס׳ קצבה' : 'Max pension')
                                : (isHe ? 'היוון עדיף' : 'Lump-sum wins'))}
                    </div>
                    <div className={`text-[10px] tabular-nums mt-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        {breakEvenAge
                            ? (isHe ? `אחרי ${result.breakEvenYears.toFixed(1)} שנות קצבה` : `After ${result.breakEvenYears.toFixed(1)} yrs`)
                            : (isHe ? `סה״כ הטבה: ${fmt(result.totalTaxBenefitWithSplit)}` : `Total benefit: ${fmt(result.totalTaxBenefitWithSplit)}`)}
                    </div>
                </div>
            </div>

            {/* Liquid Portfolio Compounding & 4% Draw Impact Strip */}
            {result.effectiveCommutation > 0 && (
                <div className={`rounded-xl px-3.5 py-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums ${isLight ? 'bg-cyan-50/70 border-cyan-200 text-cyan-900' : 'bg-cyan-500/10 border-cyan-400/25 text-cyan-200'}`}>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span>
                            {isHe ? `הפקדה לתיק הנזיל בגיל ${officialRetirementAge}:` : `Added to liquid portfolio at ${officialRetirementAge}:`}{' '}
                            <strong>+{fmt(result.effectiveCommutation)}</strong>
                        </span>
                        <span>
                            {isHe ? 'תוספת משיכת 4%:' : '+4% draw:'}{' '}
                            <strong className={isLight ? 'text-emerald-700' : 'text-emerald-300'}>+{fmt(result.lumpSumMonthly4Pct)}{isHe ? '/חו׳' : '/mo'}</strong>
                        </span>
                        <span>
                            {isHe ? `צבירה עתידית (${yearsInRetirement} שנים ב-${portfolioRealReturnPct.toFixed(1)}% מעל המדד):` : `Future value (${yearsInRetirement}y @ ${portfolioRealReturnPct.toFixed(1)}% above inflation):`}{' '}
                            <strong>{fmt(result.lumpSumFutureValue)}</strong>
                        </span>
                        {result.pensionAnnuityReductionGross > 0 && (
                            <span className={isLight ? 'text-rose-700' : 'text-rose-300'}>
                                {isHe ? 'הפחתת קצבה ברוטו:' : 'Gross annuity cut:'}{' '}
                                <strong>-{fmt(result.pensionAnnuityReductionGross)}{isHe ? '/חו׳' : '/mo'}</strong>
                            </span>
                        )}
                    </div>
                </div>
            )}

            {/* Bottom-line Comparison Note */}
            <div className={`flex items-start gap-2 rounded-xl px-3.5 py-2.5 border text-xs ${isLight ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900' : 'bg-indigo-500/10 border-indigo-400/25 text-indigo-200'}`}>
                <Info size={14} className="shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                    {result.effectiveCommutation === 0 ? (
                        isHe
                            ? `בהשארת כל הפטור לקצבה, תחסוך כ-${fmt(result.monthlyTaxSaving)}/חו׳ (${fmt(result.lifetimeFullPensionTaxSaved)} לאורך ${yearsInRetirement} שנים). גרור את סליידר ההיוון כדי לבדוק כמה מס תחסוך היום מול הפגיעה בקצבה החודשית.`
                            : `Keeping the full exemption for monthly pension saves ~${fmt(result.monthlyTaxSaving)}/mo (${fmt(result.lifetimeFullPensionTaxSaved)} over ${yearsInRetirement} years). Drag the commutation slider to compare lump-sum tax savings.`
                    ) : result.totalTaxBenefitWithSplit >= result.lifetimeFullPensionTaxSaved ? (
                        isHe
                            ? `בפיצול הנבחר סה״כ הטבת המס (${fmt(result.totalTaxBenefitWithSplit)} = ${fmt(result.lumpSumTaxSavedToday)} היוון + ${fmt(result.lifetimePensionTaxSaved)} קצבה) גבוהה או שווה למסלול קצבה בלבד (${fmt(result.lifetimeFullPensionTaxSaved)}) לאורך ${yearsInRetirement} שנים.`
                            : `With this split, total tax benefit (${fmt(result.totalTaxBenefitWithSplit)}) meets or beats full-pension exemption (${fmt(result.lifetimeFullPensionTaxSaved)}) over ${yearsInRetirement} years.`
                    ) : (
                        isHe
                            ? `לאורך ${yearsInRetirement} שנים, מסלול פטור מלא לקצבה (${fmt(result.lifetimeFullPensionTaxSaved)}) מניב ${fmt(result.lifetimeFullPensionTaxSaved - result.totalTaxBenefitWithSplit)} יותר חיסכון מס מאשר הפיצול הנבחר (${fmt(result.totalTaxBenefitWithSplit)})${breakEvenAge ? ` — נקודת האיזון היא בגיל ${breakEvenAge}` : ''}.`
                            : `Over ${yearsInRetirement} years, full-pension exemption (${fmt(result.lifetimeFullPensionTaxSaved)}) saves ${fmt(result.lifetimeFullPensionTaxSaved - result.totalTaxBenefitWithSplit)} more in tax than this split${breakEvenAge ? ` (break-even at age ${breakEvenAge})` : ''}.`
                    )}
                </div>
            </div>
        </div>
    );
}
