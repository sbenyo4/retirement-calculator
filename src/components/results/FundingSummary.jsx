import { isPlanFunded } from '../../utils/calculators/helpers';
import { getDisplayedRangeMin } from '../../utils/endBalanceRange';
import { RetirementIncomeCoverageStatus } from '../RetirementIncomeCoverageStatus';
import { TrendingUp, ArrowUpDown, Activity, ShieldCheck } from 'lucide-react';
import { ValueViewToggle } from '../common/ValueViewToggle';

export function FundingSummary({
    activeResults, isLight, language, t, isAiMode, isSimMode, explain, inputs, formatCurrency,
    setShowEndBalanceTargetModal, purchasingPowerView, rawResults, variableRatesBounds, availableRangeModes,
    toggleEndBalanceRangeMode,
}) {
    const { ranOutAtAge, balanceAtEnd, simulationRange } = activeResults;
    const planFunded = isPlanFunded(activeResults);

    return (
        <div className={`mx-1 md:mx-0 px-3 md:px-4 py-3 rounded-xl border shadow-lg min-h-[72px] flex items-center ${planFunded ? 'bg-green-500/20 border-green-500/50' : 'bg-red-500/20 border-red-500/50'}`}>
            <div className="flex justify-between items-center w-full gap-4">
                <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                        <span className={`text-sm md:text-lg font-bold ${planFunded ? (isLight ? 'text-green-700' : 'text-green-200') : (isLight ? 'text-red-700' : 'text-red-200')}`}>
                            {planFunded
                                ? (language === 'he' ? '✓ המשיכות לפי האסטרטגיה מכוסות' : '✓ Strategy withdrawals are funded')
                                : `⚠️ ${t('warningFundingShortfall')}${ranOutAtAge == null ? '' : ` ${t('age')} ${ranOutAtAge.toFixed(1)}`}`}
                        </span>
                        {(isAiMode || isSimMode) && (
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full border ${isAiMode ? 'bg-purple-500/20 border-purple-500/50 text-purple-200' : 'bg-pink-500/20 border-pink-500/50 text-pink-200'}`}>
                                {isAiMode ? 'AI' : 'SIM'}
                            </span>
                        )}
                        {explain('funding')}
                        <ValueViewToggle inputs={inputs} language={language} isLight={isLight} />
                    </div>
                    <RetirementIncomeCoverageStatus
                        coverage={activeResults.retirementIncomeCoverage}
                        isHe={language === 'he'}
                        isLight={isLight}
                        formatCurrency={formatCurrency}
                    />
                </div>
                <div className={`relative px-4 py-2 rounded-lg border ${isLight ? 'bg-white/50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                    {parseFloat(inputs.targetEndBalance) > 0 && (
                        <button
                            onClick={() => setShowEndBalanceTargetModal(true)}
                            className={`absolute top-1 end-1 p-0.5 rounded transition-colors ${isLight ? 'text-slate-300 hover:text-emerald-500 hover:bg-emerald-50' : 'text-white/20 hover:text-emerald-400 hover:bg-emerald-500/15'}`}
                            title={language === 'he' ? 'איך להגיע ליעד' : 'How to reach the target'}
                        >
                            <TrendingUp size={12} />
                        </button>
                    )}
                    <div className="flex items-baseline gap-2">
                        {explain('balanceAtEnd')}
                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('balanceAtEnd')}:</span>
                        <span
                            className={`text-2xl font-bold ${!planFunded ? (isLight ? 'text-red-600' : 'text-red-300') : purchasingPowerView ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-slate-900' : 'text-white')}`}
                            title={purchasingPowerView ? (language === 'he' ? `בכוח קנייה של היום (אינפלציה ${inputs.inflationRate}%, הערכה). בחשבון: ${formatCurrency(rawResults?.balanceAtEnd)}` : `In today's purchasing power (${inputs.inflationRate}% inflation, estimate). In the account: ${formatCurrency(rawResults?.balanceAtEnd)}`) : undefined}
                        >
                            {formatCurrency(balanceAtEnd)}
                        </span>
                    </div>
                    {!simulationRange && variableRatesBounds ? (() => {
                        const isMarketMode = variableRatesBounds.mode === 'market';
                        const isBucketMode = variableRatesBounds.mode === 'bucket';
                        const canCycleModes = availableRangeModes.length > 1;
                        const dispMin = getDisplayedRangeMin(variableRatesBounds, balanceAtEnd);
                        const dispMax = isMarketMode
                            ? variableRatesBounds.maxBal
                            : Math.max(variableRatesBounds.maxBal, balanceAtEnd ?? variableRatesBounds.maxBal);
                        const avgLabel = `${(variableRatesBounds.avgRate ?? 0).toFixed(1)}%`;
                        const fmtYrs = (y) => (Number.isInteger(y) ? String(y) : Number(y || 0).toFixed(1));

                        const modeLabel = (m) => {
                            if (m === 'bucket') return language === 'he' ? 'טווח דלי בטוח (0 עד מקסימום)' : 'Safe Bucket range (0 to Max)';
                            if (m === 'market') return language === 'he' ? 'טווח שוק מלא (רע מול אידיאלי)' : 'Market volatility range';
                            return language === 'he' ? 'טווח סדר הריביות שלך' : 'Your rates order range';
                        };
                        const nextMode = canCycleModes
                            ? availableRangeModes[(availableRangeModes.indexOf(variableRatesBounds.mode) + 1) % availableRangeModes.length]
                            : null;

                        const rangeTooltip = isBucketMode
                            ? (() => {
                                const scNote = variableRatesBounds.isScenarioActive
                                    ? (language === 'he' ? ' (כולל תרחיש פעיל)' : ' (incl. active scenario)')
                                    : '';
                                return language === 'he'
                                    ? `טווח דלי בטוח (0 עד מקסימום)${scNote}\n• 0 שנים: ${formatCurrency(variableRatesBounds.zeroBal)}\n• שיא (${fmtYrs(variableRatesBounds.maxYears)} שנים): ${formatCurrency(variableRatesBounds.maxBal)}\n• מקסימום נדרש (${fmtYrs(variableRatesBounds.autoYears)} שנים): ${formatCurrency(variableRatesBounds.autoBal)}\nלחץ לפתיחת הגדרות הדלי הבטוח`
                                    : `Safe Bucket range (0 to Max)${scNote}\n• 0 yrs: ${formatCurrency(variableRatesBounds.zeroBal)}\n• Peak (${fmtYrs(variableRatesBounds.maxYears)} yrs): ${formatCurrency(variableRatesBounds.maxBal)}\n• Max required (${fmtYrs(variableRatesBounds.autoYears)} yrs): ${formatCurrency(variableRatesBounds.autoBal)}\nClick to open Safe Bucket settings`;
                            })()
                            : isMarketMode
                                ? (language === 'he'
                                    ? `טווח שוק בתנודתיות מלאה בממוצע ${avgLabel}: כתום = רצף שוק רע בתחילת הפרישה ותיקון בסוף, תכלת = רצף אידיאלי בתחילת הפרישה וירידות בסוף${inputs.enableBuckets ? ' (הדלי הבטוח ללא שינוי)' : ''}\nלחץ לפתיחת הגדרות הריבית המשתנה`
                                    : `Full market-volatility sequence range at ${avgLabel} avg: amber = bad early years + late rally, cyan = ideal early rally + late drop${inputs.enableBuckets ? ' (safe bucket unchanged)' : ''}\nClick to open Variable Rates settings`)
                                : (language === 'he'
                                    ? `טווח סדר הריביות שלך (ממוצע ${avgLabel}): אדום = הריביות הנמוכות שלך בהתחלה, ירוק = הריביות הגבוהות שלך בהתחלה\nלחץ לפתיחת הגדרות הריבית המשתנה`
                                    : `Your variable rates order range (${avgLabel} avg): red = your lowest rates first, green = your highest rates first\nClick to open Variable Rates settings`);

                        const toggleTooltip = canCycleModes
                            ? (language === 'he'
                                ? `מוצג: ${modeLabel(variableRatesBounds.mode)} · לחץ להחלפה ל${modeLabel(nextMode)}`
                                : `Showing: ${modeLabel(variableRatesBounds.mode)} · Click to switch to ${modeLabel(nextMode)}`)
                            : (language === 'he' ? `טווח שוק מלא בממוצע ${avgLabel} (מצב רע מול אידיאלי)` : `Full market volatility range at ${avgLabel} avg`);

                        const minColorCls = isBucketMode
                            ? (isLight ? 'text-slate-600' : 'text-slate-300')
                            : isMarketMode
                                ? (isLight ? 'text-amber-600' : 'text-amber-400')
                                : (isLight ? 'text-red-600' : 'text-red-400');
                        const maxColorCls = isBucketMode
                            ? (isLight ? 'text-emerald-600 font-semibold' : 'text-emerald-400 font-semibold')
                            : isMarketMode
                                ? (isLight ? 'text-cyan-600' : 'text-cyan-400')
                                : (isLight ? 'text-emerald-600' : 'text-green-400');
                        const toggleBtnCls = isBucketMode
                            ? (isLight ? 'text-emerald-600 hover:bg-emerald-100' : 'text-emerald-400 hover:bg-emerald-500/20')
                            : isMarketMode
                                ? (isLight ? 'text-cyan-600 hover:bg-cyan-100' : 'text-cyan-400 hover:bg-cyan-500/20')
                                : (isLight ? 'text-slate-500 hover:bg-slate-200' : 'text-gray-400 hover:bg-white/10');

                        return (
                            <div className="text-[10px] font-mono mt-0.5 flex items-center gap-1" dir="ltr">
                                {canCycleModes ? (
                                    <button
                                        type="button"
                                        onClick={toggleEndBalanceRangeMode}
                                        title={toggleTooltip}
                                        aria-label={toggleTooltip}
                                        className={`p-0.5 rounded transition-colors ${toggleBtnCls}`}
                                    >
                                        {isBucketMode ? <ShieldCheck size={11} /> : isMarketMode ? <Activity size={11} /> : <ArrowUpDown size={11} />}
                                    </button>
                                ) : (
                                    <span
                                        title={toggleTooltip}
                                        className={`p-0.5 ${isLight ? 'text-cyan-600/80' : 'text-cyan-400/80'}`}
                                    >
                                        <Activity size={11} />
                                    </span>
                                )}
                                <button
                                    type="button"
                                    onClick={() => window.dispatchEvent(new CustomEvent(isBucketMode ? 'rc-open-safe-bucket-modal' : 'rc-open-variable-rates-modal'))}
                                    title={rangeTooltip}
                                    className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                                >
                                    <bdi className={minColorCls}>{formatCurrency(dispMin)}</bdi>
                                    <span className="opacity-40">–</span>
                                    <bdi className={maxColorCls}>{formatCurrency(dispMax)}</bdi>
                                </button>
                            </div>
                        );
                    })() : (
                        <div className={`text-[10px] text-gray-400 mt-0.5 ${!simulationRange ? 'invisible' : ''}`}>
                            {simulationRange
                                ? `${t('range')}: ${formatCurrency(simulationRange.p25Balance)} - ${formatCurrency(simulationRange.p75Balance)}`
                                : '\u00A0'
                            }
                            {activeResults.simulationFundingRatePct != null && (
                                <div className={isLight ? 'text-slate-600' : 'text-slate-300'}>
                                    {language === 'he' ? 'מימון משיכות' : 'Withdrawals funded'} <bdi>{activeResults.simulationFundingRatePct}%</bdi>
                                    {activeResults.simulationIncomeTargetCoverageRatePct != null && (
                                        <> · {language === 'he' ? 'כיסוי יעד הכנסה' : 'Income target covered'} <bdi>{activeResults.simulationIncomeTargetCoverageRatePct}%</bdi></>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
