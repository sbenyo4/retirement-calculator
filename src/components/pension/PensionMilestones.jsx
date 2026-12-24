import { useMemo } from 'react';
import { Info, Scale } from 'lucide-react';
import { calculateRetirementIncomeSummary } from '../../utils/pensionCalculator';
import { MilestoneSummary } from './MilestoneSummary';

export function PensionMilestones({
    pensionOfficialRetirementAge, fiscalParameters, pensionForm161d, inputs, retirementEndAge, incomeSources,
    retirementStartAge, capitalAtRetirement, monthlyExpenses, capitalReturnRate, familyStatus,
    pensionInterestRate, isLight, t, language, setPensionForm161d, formatCurrency, summary,
}) {
    // Calculate Form 161d min/max endpoints (0% vs 100% commutation) when viewing Milestones tab
    const milestone161dRange = useMemo(() => {
        const officialAge = parseFloat(pensionOfficialRetirementAge) || 67;
        const maxMonthlyCap = Number(fiscalParameters?.pensionExemption?.maxMonthly) || 5422;
        const totalBasket = Math.round(maxMonthlyCap * 180);
        const pastSev = Math.max(0, parseFloat(pensionForm161d?.pastExemptSeverance) || 0);
        const basketAfterSev = Math.max(0, totalBasket - Math.round(pastSev * 1.35));
        const commSource = pensionForm161d?.commutationSource === 'pension' ? 'pension' : 'provident';
        // This range compares hypothetical commutation amounts, so start from capital WITHOUT the
        // actual commutation when the main projection already injected it ('pension' source).
        const actualCommInCapital = inputs?.includePensionInProjection && commSource === 'pension' &&
            officialAge <= (parseFloat(retirementEndAge) || 0)
            ? Math.min(Math.max(0, parseFloat(pensionForm161d?.commutationAmount) || 0), basketAfterSev)
            : 0;
        const makeSummary = (commAmt) => calculateRetirementIncomeSummary({
            currentAge: parseFloat(inputs?.currentAge),
            incomeSources,
            retirementStartAge,
            retirementEndAge,
            capital: Math.max(0, capitalAtRetirement - actualCommInCapital),
            monthlyExpenses,
            capitalReturnRate,
            capitalGainsTaxRate: parseFloat(inputs?.taxRate) || 0,
            parameters: fiscalParameters
                ? { ...fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest: true, form161d: { pastExemptSeverance: pastSev, commutationAmount: commAmt, commutationSource: commSource } }
                : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest: true, form161d: { pastExemptSeverance: pastSev, commutationAmount: commAmt, commutationSource: commSource } }
        });
        const minCommSum = makeSummary(0);
        const maxCommSum = makeSummary(basketAfterSev);
        const byAge = new Map();
        const maxByAge = new Map(maxCommSum.milestones.map(m => [m.age, m]));
        const minByAge = new Map(minCommSum.milestones.map(m => [m.age, m]));
        const allAges = new Set([...minByAge.keys(), ...maxByAge.keys()]);
        allAges.forEach((age) => {
            const a = minByAge.get(age);
            const b = maxByAge.get(age);
            if (!a || !b) return;
            const intA = Math.round((a.accumulatedCapital || 0) * (pensionInterestRate / 100) / 12);
            const intB = Math.round((b.accumulatedCapital || 0) * (pensionInterestRate / 100) / 12);
            const combA = (a.income?.totalNet || 0) + intA;
            const combB = (b.income?.totalNet || 0) + intB;
            byAge.set(age, {
                minCap: Math.min(a.accumulatedCapital || 0, b.accumulatedCapital || 0),
                maxCap: Math.max(a.accumulatedCapital || 0, b.accumulatedCapital || 0),
                minGross: Math.min(a.income?.totalGross || 0, b.income?.totalGross || 0),
                maxGross: Math.max(a.income?.totalGross || 0, b.income?.totalGross || 0),
                minNet: Math.min(a.income?.totalNet || 0, b.income?.totalNet || 0),
                maxNet: Math.max(a.income?.totalNet || 0, b.income?.totalNet || 0),
                minInt: Math.min(intA, intB),
                maxInt: Math.max(intA, intB),
                minCombined: Math.min(combA, combB),
                maxCombined: Math.max(combA, combB),
            });
        });
        const pickOfficial = (s) => s.milestones.find(m => m.age >= officialAge) || s.milestones[s.milestones.length - 1];
        const maxPensionMs = pickOfficial(minCommSum);
        const maxCapitalMs = pickOfficial(maxCommSum);
        return {
            officialAge,
            basketAfterSev,
            byAge,
            maxPensionNet: maxPensionMs?.income?.totalNet || 0,
            maxPensionCapital: maxPensionMs?.accumulatedCapital || 0,
            maxCapitalNet: maxCapitalMs?.income?.totalNet || 0,
            maxCapitalAmount: maxCapitalMs?.accumulatedCapital || 0,
        };
    }, [incomeSources, retirementStartAge, retirementEndAge, capitalAtRetirement, monthlyExpenses, capitalReturnRate, pensionInterestRate, fiscalParameters, familyStatus, pensionOfficialRetirementAge, pensionForm161d?.pastExemptSeverance, pensionForm161d?.commutationSource, pensionForm161d?.commutationAmount, inputs?.includePensionInProjection, inputs?.currentAge, inputs?.taxRate]);

    return (
        <div className="space-y-2.5">
            <div className="flex items-center justify-between">
                <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {t('incomeByAge') || 'הכנסה לפי גיל'}
                </h3>
                <div className={`flex items-center gap-1.5 text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                    <Info size={12} />
                    <span>{t('pensionDisclaimer') || 'הערכה בלבד (2026)'}</span>
                </div>
            </div>

            {/* Live Form 161d Split Bar + Min/Max Endpoints */}
            {milestone161dRange && milestone161dRange.basketAfterSev > 0 && (
                <div className={`rounded-xl px-3 py-2.5 border space-y-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.04] border-white/10'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2">
                            <span className={`font-bold flex items-center gap-1 ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                <Scale size={12} />
                                {language === 'he' ? `קיבוע 161ד (גיל ${milestone161dRange.officialAge}):` : `Form 161d (age ${milestone161dRange.officialAge}):`}
                            </span>
                            <div className={`inline-flex rounded-md p-0.5 border text-[10px] ${isLight ? 'bg-slate-200/70 border-slate-300' : 'bg-black/30 border-white/10'}`}>
                                <button
                                    type="button"
                                    onClick={() => setPensionForm161d(prev => ({ ...prev, commutationSource: 'provident' }))}
                                    className={`px-1.5 py-0.5 rounded font-medium transition-colors ${pensionForm161d.commutationSource !== 'pension'
                                        ? (isLight ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'bg-white/15 text-white font-semibold')
                                        : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                    title={language === 'he' ? 'היוון מקופת גמל נפרדת (הקצבה ברוטו לא יורדת)' : 'Commutation from separate provident fund'}
                                >
                                    {language === 'he' ? 'גמל נפרד' : 'Provident'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPensionForm161d(prev => ({ ...prev, commutationSource: 'pension' }))}
                                    className={`px-1.5 py-0.5 rounded font-medium transition-colors ${pensionForm161d.commutationSource === 'pension'
                                        ? (isLight ? 'bg-white text-amber-800 shadow-sm font-semibold' : 'bg-amber-500/25 text-amber-200 font-semibold')
                                        : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                    title={language === 'he' ? 'היוון מתוך צבירת הפנסיה (מקטין קצבה ברוטו ÷200)' : 'Commutation from pension fund (reduces annuity ÷200)'}
                                >
                                    {language === 'he' ? 'מתוך פנסיה' : 'From pension'}
                                </button>
                            </div>
                        </div>

                        <div className="flex items-center gap-1">
                            {[0, 0.25, 0.5, 1].map((frac) => {
                                const val = Math.round(milestone161dRange.basketAfterSev * frac);
                                const active = Math.abs((pensionForm161d.commutationAmount || 0) - val) < 5000;
                                return (
                                    <button
                                        key={frac}
                                        type="button"
                                        onClick={() => setPensionForm161d(prev => ({ ...prev, commutationAmount: val }))}
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums border transition-colors ${active
                                            ? (isLight ? 'bg-amber-100 border-amber-400 text-amber-900' : 'bg-amber-500/25 border-amber-400/60 text-amber-200')
                                            : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/15')}`}
                                    >
                                        {Math.round(frac * 100)}%
                                    </button>
                                );
                            })}
                            <span className={`ms-1 px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${isLight ? 'bg-amber-50 text-amber-800' : 'bg-amber-500/15 text-amber-300'}`}>
                                {formatCurrency(pensionForm161d.commutationAmount || 0)}
                            </span>
                        </div>
                    </div>

                    <input
                        type="range"
                        min={0}
                        max={milestone161dRange.basketAfterSev}
                        step={10000}
                        value={Math.min(milestone161dRange.basketAfterSev, pensionForm161d.commutationAmount || 0)}
                        onChange={(e) => setPensionForm161d(prev => ({ ...prev, commutationAmount: parseInt(e.target.value, 10) || 0 }))}
                        className="w-full h-1.5 accent-amber-500 cursor-pointer"
                    />

                    {/* Min/Max Endpoints Comparison */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] tabular-nums">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${isLight ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800' : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'}`}>
                            <span className="font-semibold">{language === 'he' ? 'מקס׳ קצבה (0%):' : 'Max pension (0%):'}</span>
                            <span>{formatCurrency(milestone161dRange.maxPensionNet)}{language === 'he' ? '/חו׳' : '/mo'}</span>
                            <span className="opacity-50">|</span>
                            <span>{language === 'he' ? 'הון' : 'Cap'} {formatCurrency(milestone161dRange.maxPensionCapital)}</span>
                        </span>
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${isLight ? 'bg-amber-50/80 border-amber-200 text-amber-900' : 'bg-amber-500/10 border-amber-500/25 text-amber-300'}`}>
                            <span className="font-semibold">{language === 'he' ? 'מקס׳ הון (100%):' : 'Max capital (100%):'}</span>
                            <span>{formatCurrency(milestone161dRange.maxCapitalNet)}{language === 'he' ? '/חו׳' : '/mo'}</span>
                            <span className="opacity-50">|</span>
                            <span>{language === 'he' ? 'הון' : 'Cap'} {formatCurrency(milestone161dRange.maxCapitalAmount)}</span>
                        </span>
                    </div>
                </div>
            )}

            {/* Early Pension Milestones (sources starting before retirementEndAge, independent of bridge end age) */}
            {summary.earlyMilestones?.length > 0 && (
                <div className={`rounded-xl border p-3 space-y-2.5 ${isLight ? 'bg-amber-50/50 border-amber-200' : 'bg-amber-500/[0.06] border-amber-400/25'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className={`text-xs font-bold ${isLight ? 'text-amber-900' : 'text-amber-200'}`}>
                            {language === 'he'
                                ? `קצבה מוקדמת (לפני גיל סיום הפרישה ${retirementEndAge})`
                                : `Early Pension Income (before plan end age ${retirementEndAge})`}
                        </h4>
                        <span className={`text-[10px] ${isLight ? 'text-amber-700' : 'text-amber-300/80'}`}>
                            {language === 'he'
                                ? 'קצבה ישירה מהקרנות ללא תלות בתיק · מפחיתה משיכה מהתיק'
                                : 'Direct pension annuity independent of portfolio · reduces portfolio draw'}
                        </span>
                    </div>
                    <div className={`grid gap-2.5 ${summary.earlyMilestones.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
                        {summary.earlyMilestones.map((em) => {
                            const officialAgeNum = parseFloat(pensionOfficialRetirementAge) || 67;
                            const isBeforeOfficial = em.age < officialAgeNum;
                            return (
                                <div
                                    key={`early_${em.age}`}
                                    className={`rounded-lg border p-3 space-y-2 ${isLight ? 'bg-white border-amber-200/80' : 'bg-slate-900/50 border-white/10'}`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5">
                                            <span className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                                {language === 'he' ? `גיל ${em.age}` : `Age ${em.age}`}
                                            </span>
                                            {isBeforeOfficial && (
                                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}>
                                                    {language === 'he' ? 'לפני 161ד · כולל ניכוי ב״ל ובריאות' : 'Pre-161d · Incl. NI & Health'}
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-end">
                                            <div className="text-base font-bold text-emerald-400 tabular-nums">
                                                <bdi dir="ltr">{formatCurrency(em.income?.totalNet || 0)}</bdi>
                                                <span className="text-[11px] font-normal opacity-80">{language === 'he' ? '/ח׳ נטו' : '/mo net'}</span>
                                            </div>
                                            <div className={`text-[10px] tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                {language === 'he'
                                                    ? `ברוטו ${formatCurrency(em.income?.totalGross || 0)} · מס ${formatCurrency(em.income?.tax || 0)}${(em.income?.earlyPensionNIDeduction || 0) > 0 ? ` · ב״ל ובריאות ${formatCurrency(em.income.earlyPensionNIDeduction)}` : ''}`
                                                    : `Gross ${formatCurrency(em.income?.totalGross || 0)} · Tax ${formatCurrency(em.income?.tax || 0)}${(em.income?.earlyPensionNIDeduction || 0) > 0 ? ` · NI & Health ${formatCurrency(em.income.earlyPensionNIDeduction)}` : ''}`}
                                            </div>
                                        </div>
                                    </div>

                                    {em.activeSources?.length > 0 && (
                                        <div className={`pt-1.5 border-t space-y-1 text-[11px] ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                                            {em.activeSources.map((src) => (
                                                <div key={src.id} className="flex items-center justify-between gap-2">
                                                    <span className={`truncate ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                        {language === 'he' ? src.name : (src.nameEn || src.name)}
                                                        {src.earlyFractionPct ? (
                                                            <span className={`ms-1 text-[10px] font-medium ${isLight ? 'text-indigo-600' : 'text-indigo-300'}`}>
                                                                ({src.earlyFractionPct}%)
                                                            </span>
                                                        ) : null}
                                                        {src.coefficient ? (
                                                            <span className={`ms-1 text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                                                ({language === 'he' ? `מקדם ${src.coefficient}` : `c. ${src.coefficient}`})
                                                            </span>
                                                        ) : null}
                                                    </span>
                                                    <span className={`font-semibold tabular-nums shrink-0 ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                                                        <bdi dir="ltr">{formatCurrency(src.grossMonthly)}</bdi>
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {em.avgOverlapTargetMonthly > 0 && (
                                        <div className={`pt-1.5 border-t space-y-1 text-[11px] ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                                            <div className={`flex items-center justify-between gap-2 ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>
                                                <span>
                                                    {language === 'he'
                                                        ? `הכנסה מתוכננת מהתיק (ממוצע גילאי ${em.age}–${em.overlapEndAge})`
                                                        : `Planned portfolio draw (avg ages ${em.age}–${em.overlapEndAge})`}
                                                </span>
                                                <span className="font-semibold tabular-nums shrink-0">
                                                    <bdi dir="ltr">+{formatCurrency(em.avgOverlapTargetMonthly)}/{language === 'he' ? 'ח׳' : 'mo'}</bdi>
                                                </span>
                                            </div>
                                            {em.avgAdditionalIncomeMonthly > 0 && (
                                                <div className={`flex items-center justify-between gap-2 ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                                    <span>
                                                        {language === 'he'
                                                            ? `הכנסה נוספת מוגדרת (ממוצע גילאי ${em.age}–${em.overlapEndAge})`
                                                            : `Additional income (avg ages ${em.age}–${em.overlapEndAge})`}
                                                    </span>
                                                    <span className="font-semibold tabular-nums shrink-0">
                                                        <bdi dir="ltr">+{formatCurrency(em.avgAdditionalIncomeMonthly)}/{language === 'he' ? 'ח׳' : 'mo'}</bdi>
                                                    </span>
                                                </div>
                                            )}
                                            <div className={`flex items-center justify-between gap-2 font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                                <span>
                                                    {language === 'he'
                                                        ? 'סה״כ ביחד (פנסיה + תיק)'
                                                        : 'Combined total (pension + portfolio)'}
                                                </span>
                                                <span className="tabular-nums shrink-0 text-cyan-400">
                                                    <bdi dir="ltr">{formatCurrency((em.totalCombinedNetMonthly || 0) + em.avgOverlapTargetMonthly)}/{language === 'he' ? 'ח׳' : 'mo'}</bdi>
                                                </span>
                                            </div>
                                        </div>
                                    )}

                                    {em.coveragePct != null && (
                                        <div className={`pt-1.5 border-t flex flex-wrap items-center justify-between gap-1 text-[11px] ${isLight ? 'border-slate-100 text-slate-600' : 'border-white/10 text-gray-300'}`}>
                                            <span>
                                                {language === 'he'
                                                    ? `מכסה ${em.coveragePct}% מהיעד (${formatCurrency(em.avgOverlapTargetMonthly)})`
                                                    : `Covers ${em.coveragePct}% of target (${formatCurrency(em.avgOverlapTargetMonthly)})`}
                                            </span>
                                            <span className={`font-semibold tabular-nums ${em.diffFromTargetMonthly >= 0 ? 'text-emerald-400' : (isLight ? 'text-indigo-700' : 'text-indigo-300')}`}>
                                                {em.diffFromTargetMonthly >= 0
                                                    ? (language === 'he'
                                                        ? `+${formatCurrency(em.diffFromTargetMonthly)}/ח׳ (עודף · ללא תלות בתיק)`
                                                        : `+${formatCurrency(em.diffFromTargetMonthly)}/mo (surplus · zero draw)`)
                                                    : (language === 'he'
                                                        ? `-${formatCurrency(Math.abs(em.diffFromTargetMonthly))}/ח׳ (נותר מהתיק)`
                                                        : `-${formatCurrency(Math.abs(em.diffFromTargetMonthly))}/mo (from portfolio)`)}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            <div className={`grid gap-3 ${summary.milestones.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
                {summary.milestones.map((milestone) => (
                    <MilestoneSummary
                        key={milestone.age}
                        milestone={milestone}
                        range161d={milestone161dRange?.byAge?.get(milestone.age) || null}
                        reserveRangeSpace={Boolean(milestone161dRange && milestone161dRange.basketAfterSev > 0)}
                        showCapitalSplit={summary.milestones.some(m => (m.capitalFromSources || 0) > 0)}
                        t={t}
                        language={language}
                        isLight={isLight}
                        pensionInterestRate={pensionInterestRate}
                    />
                ))}
            </div>
        </div>
    );
}
