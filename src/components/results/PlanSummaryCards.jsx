import { useMemo } from 'react';
import { calculateRetirementProjection } from '../../utils/calculator';
import { applyChartScenarioInput } from '../../utils/chartScenarioInputs';
import { getProjectedYear } from '../../utils/dateUtils';
import { isPlanFunded } from '../../utils/calculators/helpers';
import { summarizeAccumulation } from '../../utils/accumulationSummary';
import { MonthlyBreakEven } from '../MonthlyBreakEven';
import { Table2, ReceiptText } from 'lucide-react';
import { SummaryCard } from './SummaryCard';

export function PlanSummaryCards({
    activeResults, inputs, language, formatCurrency, t, setShowRetirementTargetModal, isLight,
    setShowAccumulationBreakdownModal, explain, setShowTaxEfficiencyModal, startYear,
}) {
    const {
        averageGrossWithdrawal, initialGrossWithdrawal, balanceAtRetirement, requiredCapitalAtRetirement,
        requiredCapitalForPerpetuity, surplus, pvOfDeficit, averageNetWithdrawal, initialNetWithdrawal,
    } = activeResults;
    // Growth split (deposits / interest / life events) from the engine's own month-by-month accumulation
    const accumulationSummary = useMemo(
        () => (activeResults ? summarizeAccumulation(activeResults, inputs) : null),
        [activeResults, inputs]
    );

    // CoastFIRE: today's amount that grows (no further deposits) to the required capital,
    // over the same months and per-year rates the projection uses.
    const coastFireNumber = useMemo(() => {
        const target = activeResults?.requiredCapitalAtRetirement;
        if (!target || !accumulationSummary || accumulationSummary.months <= 0) return null;
        if (!(accumulationSummary.growthFactor > 0)) return null;
        return target / accumulationSummary.growthFactor;
    }, [activeResults?.requiredCapitalAtRetirement, accumulationSummary]);

    const fiAgeInfo = useMemo(() => {
        const target = activeResults?.requiredCapitalAtRetirement;
        const hist = activeResults?.history;
        if (!target || target <= 0 || !Array.isArray(hist) || hist.length === 0) return null;
        const curAge = parseFloat(inputs?.currentAge) || 0;
        const curSav = parseFloat(inputs?.currentSavings) || 0;
        if (curSav >= target) return { reached: true, already: true, age: curAge };

        const accumPts = hist.filter((h) => h.phase === 'accumulation');
        for (let i = 1; i < accumPts.length; i++) {
            const prev = accumPts[i - 1];
            const curr = accumPts[i];
            if (prev.balance < target && curr.balance >= target) {
                const span = curr.balance - prev.balance;
                const frac = span > 0 ? (target - prev.balance) / span : 0;
                return { reached: true, already: false, age: prev.age + frac * (curr.age - prev.age) };
            }
        }
        return { reached: false };
    }, [activeResults?.requiredCapitalAtRetirement, activeResults?.history, inputs?.currentAge, inputs?.currentSavings]);

    // Break-even fixes when the plan depletes / ends at 0:
    // 1) Minimum monthly contribution to end with a positive balance
    // 2) Maximum sustainable monthly withdrawal to end with a positive balance
    const breakEvenFix = useMemo(() => {
        if (!activeResults) return null;
        const depleted = !isPlanFunded(activeResults) || (activeResults.balanceAtEnd ?? 0) <= 0;
        if (!depleted || !inputs) return null;

        const isBalanced = (modInputs) => {
            try {
                const res = calculateRetirementProjection(modInputs);
                return Boolean(res && !res.ranOutAtAge && (res.balanceAtEnd ?? 0) > 0);
            } catch {
                return false;
            }
        };

        const currentAge = parseFloat(inputs.currentAge) || 0;
        const retStartAge = parseFloat(inputs.retirementStartAge) || 0;
        const currentContrib = Math.max(0, parseFloat(inputs.monthlyContribution) || 0);
        const currentDesired = Math.max(0, parseFloat(inputs.monthlyNetIncomeDesired) || 0);

        let minContribution = null;
        if (retStartAge > currentAge + 0.05) {
            let lo = currentContrib;
            let hi = Math.max(currentContrib * 2, 10000);
            while (!isBalanced({ ...inputs, monthlyContribution: hi }) && hi < 500000) {
                hi *= 2;
            }
            if (isBalanced({ ...inputs, monthlyContribution: hi })) {
                for (let i = 0; i < 16; i++) {
                    const mid = (lo + hi) / 2;
                    if (isBalanced({ ...inputs, monthlyContribution: mid })) hi = mid;
                    else lo = mid;
                }
                minContribution = Math.ceil(hi / 50) * 50;
            }
        }

        let balancedWithdrawal = null;
        if (currentDesired > 0) {
            const testWithdraw = (m) => isBalanced({
                ...applyChartScenarioInput(inputs, 'monthlyNetIncomeDesired', m),
                withdrawalStrategy: 'fixed',
            });
            if (testWithdraw(1)) {
                let lo = 1;
                let hi = currentDesired;
                for (let i = 0; i < 16; i++) {
                    const mid = (lo + hi) / 2;
                    if (testWithdraw(mid)) lo = mid;
                    else hi = mid;
                }
                balancedWithdrawal = Math.floor(lo / 50) * 50;
            }
        }

        if (minContribution === null && balancedWithdrawal === null) return null;
        return {
            minContribution,
            contribDelta: minContribution !== null ? Math.max(0, minContribution - currentContrib) : null,
            balancedWithdrawal,
            withdrawalDelta: balancedWithdrawal !== null ? Math.max(0, currentDesired - balancedWithdrawal) : null,
        };
    }, [activeResults, inputs]);

    const grossMonthlyWithdrawal = averageGrossWithdrawal ?? initialGrossWithdrawal ?? 0;

    const zeroTarget = activeResults.withdrawalAtZero;
    const withdrawalTarget = zeroTarget?.averageNetWithdrawal;
    const withdrawalTargetHint = zeroTarget
        ? (language === 'he'
            ? `משיכה חודשית ממוצעת מהחיסכון לפי יעד אפס. יתרה צפויה בסוף התקופה: ${formatCurrency(zeroTarget.balanceAtEnd)}`
            : `Average monthly portfolio withdrawal for a zero target. Projected end balance: ${formatCurrency(zeroTarget.balanceAtEnd)}`)
        : (language === 'he' ? 'אין יעד חודשי שמאזן את התוכנית בהגדרות הנוכחיות' : 'No monthly target balances the plan with the current settings');

    const endYear = getProjectedYear(inputs.retirementEndAge, inputs.currentAge, inputs.birthdate, inputs.manualAge);

    return (
        <div
            className="grid grid-cols-2 lg:grid-cols-3 gap-2"
        >
            <SummaryCard
                label={(() => {
                    const yearsLeft = Math.max(0, parseFloat(inputs.retirementStartAge || 67) - parseFloat(inputs.currentAge || 30));
                    const formattedYears = Number.isInteger(yearsLeft) ? yearsLeft : Number(yearsLeft.toFixed(1));
                    return (
                        <span className="inline-flex items-baseline gap-1.5 max-w-full pe-5">
                            <span className="truncate">{t('balanceAtRetirement')}</span>
                            {yearsLeft > 0 && (
                                <span className="text-[10px] md:text-xs opacity-75 shrink-0">
                                    ({language === 'he'
                                        ? (formattedYears === 1 ? 'עוד שנה' : `עוד ${formattedYears} שנים`)
                                        : (formattedYears === 1 ? '1 yr' : `${formattedYears} yrs`)})
                                </span>
                            )}
                        </span>
                    );
                })()}
                value={formatCurrency(balanceAtRetirement)}
                subtext={t('projectedSavings')}
                color="text-blue-400"
                onInfoClick={() => setShowRetirementTargetModal(true)}
                extraContent={(() => {
                    const accumulatedFromToday = accumulationSummary?.accumulated ?? 0;
                    const totalContributions = accumulationSummary?.contributions ?? 0;
                    const interestEarned = accumulationSummary?.interest ?? 0;
                    const eventsNet = accumulationSummary?.events ?? 0;

                    return (
                        <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                            <div className="flex items-center justify-between gap-1">
                                <div className="flex items-baseline gap-1 flex-wrap min-w-0">
                                    <span className={`text-xs font-medium ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>{t('accumulatedFromToday') || 'נצבר מהיום'}:</span>
                                    <span className={`text-sm font-bold ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>{formatCurrency(accumulatedFromToday)}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowAccumulationBreakdownModal(true)}
                                    title={language === 'he' ? 'פירוט צבירה לפי שנים' : 'Yearly accumulation breakdown'}
                                    aria-label={language === 'he' ? 'פירוט צבירה לפי שנים' : 'Yearly accumulation breakdown'}
                                    className={`p-1 -me-1.5 rounded-md transition-colors shrink-0 ${isLight ? 'text-slate-300 hover:text-cyan-600 hover:bg-cyan-50' : 'text-white/25 hover:text-cyan-300 hover:bg-cyan-500/15'}`}
                                >
                                    <Table2 size={13} />
                                </button>
                            </div>
                            <div className="text-[9px] text-gray-400">
                                ({t('deposits') || 'הפקדות'}: {formatCurrency(totalContributions)} | {t('interest') || 'ריבית'}: {formatCurrency(interestEarned)}
                                {Math.abs(eventsNet) >= 1 && (
                                    <> | {language === 'he' ? 'אירועים' : 'Events'}: {formatCurrency(eventsNet)}</>
                                )})
                            </div>
                        </div>
                    );
                })()}
            />
            <SummaryCard
                assumptions={explain('requiredCapital')}
                label={t('requiredCapital')}
                value={formatCurrency(requiredCapitalAtRetirement)}
                subtext={t('toEndWithZero')}
                color="text-purple-400"
                extraContent={(coastFireNumber != null || fiAgeInfo != null) ? (
                    <div className="mt-1 pt-1 border-t border-white/10 flex items-end justify-between gap-2">
                        {coastFireNumber != null ? (
                            <div>
                                <span className={`text-xs font-medium block ${isLight ? 'text-teal-600' : 'text-teal-400'}`}>
                                    {language === 'he' ? 'CoastFIRE היום:' : 'CoastFIRE today:'}
                                </span>
                                <span className={`text-lg font-bold ${isLight ? 'text-teal-600' : 'text-teal-400'}`}>
                                    {formatCurrency(Math.round(coastFireNumber))}
                                </span>
                            </div>
                        ) : <div />}
                        {fiAgeInfo && (
                            <div className="text-end">
                                <span className={`text-[10px] font-medium block ${isLight ? 'text-purple-600' : 'text-purple-300'}`}>
                                    {language === 'he' ? 'עצמאות פיננסית:' : 'FI Age:'}
                                </span>
                                <span className={`text-xs font-bold tabular-nums ${fiAgeInfo.reached
                                    ? (isLight ? 'text-emerald-600' : 'text-emerald-400')
                                    : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                >
                                    {fiAgeInfo.reached
                                        ? (fiAgeInfo.already
                                            ? (language === 'he' ? '✓ הושג' : '✓ Reached')
                                            : (language === 'he' ? `גיל ${fiAgeInfo.age.toFixed(1)}` : `Age ${fiAgeInfo.age.toFixed(1)}`))
                                        : (language === 'he' ? 'לא עד פרישה' : 'After ret.')}
                                </span>
                            </div>
                        )}
                    </div>
                ) : null}
            />
            <SummaryCard
                assumptions={explain('capitalPreservation')}
                label={t('capitalPreservation')}
                value={formatCurrency(requiredCapitalForPerpetuity)}
                subtext={t('preservePrincipal')}
                color="text-emerald-400"
                extraContent={
                    <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        <span className={`text-xs font-medium block ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{t('neededToday')}:</span>
                        <span className={`text-lg font-bold ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{formatCurrency(activeResults.pvOfCapitalPreservation)}</span>
                    </div>
                }
            />
            <SummaryCard
                assumptions={explain('surplus')}
                label={surplus >= 0 ? t('surplus') : t('deficit')}
                value={formatCurrency(Math.abs(surplus))}
                subtext={surplus < 0 ? t('capitalNeeded') : null}
                color={surplus >= 0 ? "text-green-400" : "text-red-400"}
                extraContent={(surplus < 0 || activeResults.monthlyBreakEven || breakEvenFix) && (
                    <>
                        {surplus < 0 && !activeResults.monthlyBreakEven && (
                            <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                <span className={`text-xs font-medium block ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{t('neededToday')}:</span>
                                <div className="flex flex-wrap items-baseline gap-x-1">
                                    <bdi className={`text-base font-bold tabular-nums ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>
                                        {formatCurrency(pvOfDeficit)}
                                    </bdi>
                                    <span className={`text-xs ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        ({language === 'he' ? 'סה״כ היום' : 'Total today'}: <bdi>{formatCurrency((parseFloat(inputs.currentSavings) || 0) + pvOfDeficit)}</bdi>)
                                    </span>
                                </div>
                            </div>
                        )}
                        <MonthlyBreakEven
                            amounts={activeResults.monthlyBreakEven}
                            isHe={language === 'he'}
                            isLight={isLight}
                            formatCurrency={formatCurrency}
                        />
                        {breakEvenFix && (
                            <div className={`mt-1.5 pt-1.5 border-t space-y-1 text-xs tabular-nums ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                {breakEvenFix.minContribution !== null && (
                                    <div className="flex items-baseline justify-between gap-1.5 flex-wrap">
                                        <span className={`font-medium ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                            {language === 'he' ? 'הפקדה מינ׳ לאיזון:' : 'Min contrib. to balance:'}
                                        </span>
                                        <span className={`font-bold ${isLight ? 'text-cyan-800' : 'text-cyan-200'}`}>
                                            <bdi>{formatCurrency(breakEvenFix.minContribution)}</bdi>
                                            {breakEvenFix.contribDelta > 0 && (
                                                <span className={`text-[10px] font-normal ms-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                    (+<bdi>{formatCurrency(breakEvenFix.contribDelta)}</bdi>)
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                )}
                                {breakEvenFix.balancedWithdrawal !== null && (
                                    <div className="flex items-baseline justify-between gap-1.5 flex-wrap">
                                        <span className={`font-medium ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                            {language === 'he' ? 'משיכה מקס׳ לאיזון:' : 'Max balanced draw:'}
                                        </span>
                                        <span className={`font-bold ${isLight ? 'text-amber-800' : 'text-amber-200'}`}>
                                            <bdi>{formatCurrency(breakEvenFix.balancedWithdrawal)}</bdi>
                                            {breakEvenFix.withdrawalDelta > 0 && (
                                                <span className={`text-[10px] font-normal ms-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                    (-<bdi>{formatCurrency(breakEvenFix.withdrawalDelta)}</bdi>)
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                )}
                            </div>
                        )}
                    </>
                )}
            />
            <SummaryCard
                assumptions={explain('estGrossWithdrawal')}
                label={t('estGrossWithdrawal')}
                value={formatCurrency(grossMonthlyWithdrawal)}
                color="text-yellow-400"
                extraContent={
                    <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        {balanceAtRetirement > 0 && (
                            <div className="flex items-center justify-between gap-1">
                                <div className="flex items-baseline gap-1 flex-wrap">
                                    <span className={`text-xs font-medium ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                        {t('withdrawalRateFromPortfolio')}:
                                    </span>
                                    <span className={`text-sm font-bold ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                        {((grossMonthlyWithdrawal * 12 / balanceAtRetirement) * 100).toFixed(1)}%
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowTaxEfficiencyModal(true)}
                                    className={`p-0.5 rounded transition-colors shrink-0 ${isLight ? 'text-slate-400 hover:text-amber-600 hover:bg-amber-50' : 'text-gray-400 hover:text-amber-300 hover:bg-white/10'}`}
                                    title={language === 'he' ? 'דוח מס מצטבר ויעילות משיכות' : 'Cumulative Tax & Withdrawal Efficiency'}
                                >
                                    <ReceiptText size={13} />
                                </button>
                            </div>
                        )}
                        <div className="flex items-baseline gap-1 flex-wrap">
                            <span className={`text-xs font-medium ${isLight ? 'text-emerald-700' : 'text-green-300'}`}>
                                {t('netWithdrawal')} {language === 'he' ? '(ממוצע)' : '(Avg)'}:
                            </span>
                            <span className={`text-sm font-bold ${isLight ? 'text-emerald-700' : 'text-green-300'}`}>{formatCurrency(averageNetWithdrawal ?? initialNetWithdrawal ?? 0)}</span>
                        </div>
                        {zeroTarget !== undefined && (
                            <div className={`flex items-baseline gap-1 flex-wrap ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`} title={withdrawalTargetHint}>
                                <span className="text-xs font-medium">{t('maxSustainableWithdrawal')}:</span>
                                <span className="text-sm font-bold">
                                    {withdrawalTarget == null ? (language === 'he' ? 'לא זמין' : 'Unavailable') : formatCurrency(withdrawalTarget)}
                                </span>
                            </div>
                        )}
                    </div>
                }
            />
            <SummaryCard
                assumptions={explain('timeHorizon')}
                label={t('timeHorizon')}
                value={`${(inputs.retirementStartAge - inputs.currentAge).toFixed(1)} / ${(inputs.retirementEndAge - inputs.retirementStartAge).toFixed(1)}`}
                subtext={`${t('yearsUntilRetirement')} / ${t('yearsOfRetirement')}`}
                color="text-orange-400"
                extraContent={
                    <div className="mt-1 pt-1 border-t border-white/10">
                        <span className="text-xs text-orange-300 font-medium block">{t('years')}:</span>
                        <span className="text-lg font-bold text-orange-300">{startYear} - {endYear}</span>
                    </div>
                }
            />
        </div>
    );
}
