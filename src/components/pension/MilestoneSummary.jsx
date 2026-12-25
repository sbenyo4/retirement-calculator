import { formatCurrency as formatCurrencyUtil } from '../../utils/formatters';

/**
 * Age Milestone Summary Card
 */
/** One small line under a number: the part from plan savings and the part from pension capital sources (never cut) */
// wrap: when the line does not fit its cell, the second part moves to a line of its own (nothing is cut)
function SplitLines({ savings, sources, language, isLight, formatCurrency, testId, wrap = false }) {
    const muted = isLight ? 'text-slate-500' : 'text-gray-400';
    const strong = isLight ? 'text-slate-700' : 'text-gray-200';
    const part = (label, value) => (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span>{label}</span>
            <bdi className={`font-semibold ${strong}`}>{formatCurrency(value)}</bdi>
        </span>
    );
    return (
        <div data-testid={testId} className={`mt-0.5 flex items-baseline ${wrap ? 'flex-wrap gap-x-2' : 'gap-1 whitespace-nowrap'} text-[9px] leading-3 tabular-nums ${muted}`}>
            {part(language === 'he' ? 'צבירה' : 'Savings', savings)}
            {!wrap && <span aria-hidden="true">·</span>}
            {part(language === 'he' ? 'מקורות' : 'Sources', sources)}
        </div>
    );
}

export function MilestoneSummary({ milestone, range161d = null, reserveRangeSpace = false, showCapitalSplit = false, t, language, isLight, pensionInterestRate }) {
    const formatCurrency = (val) => formatCurrencyUtil(val, language);

    const { age, income, accumulatedCapital, capitalFromSavings = accumulatedCapital || 0, capitalFromSources = 0, capitalBreakdown = [], monthlyDeficit, monthlySurplus, savingsDraw = null, targetMonthly = 0, ageAtDepletion, avgAdditionalIncomeMonthly = 0 } = milestone;
    const isPositive = monthlySurplus > 0 || monthlyDeficit === 0;
    const incomeSourcesByAmount = [...income.sources].sort((a, b) =>
        (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0)
    );
    const interestOnlyMonthly = Math.round((accumulatedCapital || 0) * (pensionInterestRate / 100) / 12);
    const totalCombinedMonthly = (income.totalNet || 0) + interestOnlyMonthly + (avgAdditionalIncomeMonthly || 0);
    // Split of the capital / interest: savings accumulated in the plan vs pension capital sources
    const interestFromSavings = Math.round((capitalFromSavings || 0) * (pensionInterestRate / 100) / 12);
    const interestFromSources = interestOnlyMonthly - interestFromSavings;

    const fmtCompact = (val) => {
        const n = Math.round(val || 0);
        const abs = Math.abs(n);
        if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
        if (abs >= 100_000) return `${Math.round(n / 1_000)}K`;
        return n.toLocaleString();
    };
    const currencySym = language === 'he' ? '₪' : '$';

    // reserve=false: no empty placeholder line (used where the savings/sources split sits right under the number)
    const renderRange = (minVal, maxVal, reserve = reserveRangeSpace) => {
        const hasRange = range161d && minVal != null && maxVal != null && Math.abs(maxVal - minVal) >= 2;
        if (!hasRange && !reserve) return null;
        const lo = hasRange ? Math.min(minVal, maxVal) : 0;
        const hi = hasRange ? Math.max(minVal, maxVal) : 0;
        return (
            <div
                dir="ltr"
                title={hasRange ? `${formatCurrency(lo)} – ${formatCurrency(hi)}` : undefined}
                className={`text-[9.5px] leading-3 h-3 mt-0.5 truncate tabular-nums ${language === 'he' ? 'text-right' : 'text-left'} ${hasRange ? (isLight ? 'text-slate-400' : 'text-gray-400/80') : 'invisible select-none'}`}
            >
                {hasRange ? `${currencySym}${fmtCompact(lo)}–${fmtCompact(hi)}` : '\u00A0'}
            </div>
        );
    };

    return (
        <div className={`h-full flex flex-col rounded-xl border overflow-hidden ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
            {/* Card Header */}
            <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 border-b ${isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                <div className="flex items-center gap-2">
                    <span className={`text-base font-bold tabular-nums ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {t('age') || 'גיל'} {age}
                    </span>
                </div>
                <div className={`px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${isPositive
                    ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                    : (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                    }`}>
                    {isPositive
                        ? (monthlySurplus > 0 ? `+${formatCurrency(monthlySurplus)}${t('perMonth') || '/חו׳'}` : t('balanced') || 'מאוזן')
                        : `-${formatCurrency(monthlyDeficit)}${t('perMonth') || '/חו׳'}`
                    }
                </div>
            </div>

            {/* Card Body */}
            <div className={`flex-1 flex flex-col p-3.5 ${isLight ? 'bg-white' : 'bg-black/15'}`}>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-3 text-sm tabular-nums">
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('accumulatedCapitalAtAge') || 'הון צבור'}</div>
                        <div className={`font-bold ${isLight ? 'text-indigo-700' : 'text-indigo-400'}`}>{formatCurrency(accumulatedCapital || 0)}</div>
                        {renderRange(range161d?.minCap, range161d?.maxCap, reserveRangeSpace && !showCapitalSplit)}
                        {showCapitalSplit && (
                            <SplitLines testId="capital-split" savings={capitalFromSavings} sources={capitalFromSources} language={language} isLight={isLight} formatCurrency={formatCurrency} />
                        )}
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('totalGrossPension') || 'ברוטו'}</div>
                        <div className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatCurrency(income.totalGross)}</div>
                        {renderRange(range161d?.minGross, range161d?.maxGross)}
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-purple-600' : 'text-purple-400'}`}>{t('totalNetPension') || 'נטו'}</div>
                        <div className={`text-base font-bold leading-tight ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>{formatCurrency(income.totalNet)}</div>
                        {renderRange(range161d?.minNet, range161d?.maxNet)}
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('effectiveTaxRate') || 'מס אפקטיבי'}</div>
                        <div className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{income.effectiveTaxRate}%</div>
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('capitalLastsUntil') || 'הון יספיק עד גיל'}</div>
                        <div className={`font-bold ${ageAtDepletion ? (isLight ? 'text-orange-600' : 'text-orange-400') : (isLight ? 'text-emerald-600' : 'text-emerald-400')}`}>
                            {ageAtDepletion ? ageAtDepletion : '∞'}
                        </div>
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('interestOnlyIncome') || 'קצבה מריבית בלבד'}</div>
                        <div className={`font-semibold ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                            {formatCurrency(interestOnlyMonthly)}
                            <span className="text-[10px] opacity-70 ms-1">({pensionInterestRate}%)</span>
                        </div>
                        {renderRange(range161d?.minInt, range161d?.maxInt, reserveRangeSpace && !showCapitalSplit)}
                        {showCapitalSplit && (
                            <SplitLines wrap testId="interest-split" savings={interestFromSavings} sources={interestFromSources} language={language} isLight={isLight} formatCurrency={formatCurrency} />
                        )}
                    </div>
                </div>

                {/* Combined Total Monthly Income (Net Pension + Interest-Only from Capital) */}
                <div
                    title={language === 'he'
                        ? [`קצבה נטו: ${formatCurrency(income.totalNet)}`, ...(showCapitalSplit
                            ? [`ריבית מהצבירה: ${formatCurrency(interestFromSavings)}`, `ריבית ממקורות הוניים: ${formatCurrency(interestFromSources)}`]
                            : [`ריבית מההון: ${formatCurrency(interestOnlyMonthly)}`])].join('\n')
                        : [`Net pension: ${formatCurrency(income.totalNet)}`, ...(showCapitalSplit
                            ? [`Interest on savings: ${formatCurrency(interestFromSavings)}`, `Interest on capital sources: ${formatCurrency(interestFromSources)}`]
                            : [`Interest on capital: ${formatCurrency(interestOnlyMonthly)}`])].join('\n')}
                    className={`mt-2.5 px-3 py-1.5 min-h-[44px] rounded-lg border flex items-center justify-between gap-2 tabular-nums ${isLight
                    ? 'bg-cyan-50/70 border-cyan-200/80 text-cyan-950'
                    : 'bg-cyan-500/10 border-cyan-400/25 text-cyan-100'}`}>
                    <div className="min-w-0">
                        <div className={`text-[11px] font-medium truncate ${isLight ? 'text-cyan-800' : 'text-cyan-300'}`}>
                            {language === 'he' ? 'סה״כ קצבאות (נטו + מריבית)' : 'Total monthly (net + interest)'}
                        </div>
                        {range161d && Math.abs(range161d.maxCombined - range161d.minCombined) >= 2 && (
                            <div className={`text-[9.5px] leading-3 truncate ${isLight ? 'text-cyan-700/80' : 'text-cyan-300/75'}`}>
                                {formatCurrency(range161d.minCombined)}–{formatCurrency(range161d.maxCombined)}
                            </div>
                        )}
                    </div>
                    <div className={`text-base font-bold shrink-0 ${isLight ? 'text-cyan-900' : 'text-white'}`}>
                        {formatCurrency(totalCombinedMonthly)}
                        <span className="text-[10px] font-normal opacity-75 ms-0.5">{t('perMonth') || '/חו׳'}</span>
                    </div>
                </div>

                {savingsDraw && targetMonthly > 0 && (
                    <div data-testid="milestone-savings-draw" className={`mt-2 px-3 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums ${isLight ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-amber-500/10 border-amber-400/25 text-amber-100'}`}>
                        {monthlyDeficit > 0 ? (
                            <>
                                <span>
                                    {language === 'he' ? `השלמה מהחיסכון ליעד של ${formatCurrency(targetMonthly)}` : `From savings to reach the ${formatCurrency(targetMonthly)} target`}
                                    {savingsDraw.tax > 0 && (language === 'he' ? ` (ועוד ${formatCurrency(savingsDraw.tax)} מס)` : ` (plus ${formatCurrency(savingsDraw.tax)} tax)`)}
                                </span>
                                <span className="font-bold">{formatCurrency(savingsDraw.net)}{t('perMonth') || '/חו׳'}</span>
                            </>
                        ) : (
                            <span>
                                {language === 'he' ? `היעד של ${formatCurrency(targetMonthly)} מכוסה` : `The ${formatCurrency(targetMonthly)} target is covered`}
                                {monthlySurplus > 0 && (language === 'he' ? ' · העודף נוסף לחיסכון' : ' · the surplus is added to savings')}
                            </span>
                        )}
                    </div>
                )}

                {avgAdditionalIncomeMonthly > 0 && (
                    <div className={`mt-2 px-3 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-xs tabular-nums ${isLight ? 'bg-sky-50 border-sky-200 text-sky-900' : 'bg-sky-500/10 border-sky-400/25 text-sky-200'}`}>
                        <span>{language === 'he' ? 'הכנסה נוספת מוגדרת (ממוצע)' : 'Additional configured income (avg)'}</span>
                        <span className="font-bold">+{formatCurrency(avgAdditionalIncomeMonthly)}{t('perMonth') || '/חו׳'}</span>
                    </div>
                )}

                {/* Income Test Warning - HIDDEN as per user request */}

                {income.sources.length > 0 && (
                    <div className={`mt-3.5 pt-3 border-t ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                        <div className={`text-[11px] font-medium mb-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {t('activeIncomeSources') || 'מקורות הכנסה פעילים'}:
                        </div>
                        <div className="flex flex-wrap gap-1.5" dir={language === 'he' ? 'rtl' : 'ltr'}>
                            {incomeSourcesByAmount.map(source => (
                                <span key={source.id} className={`text-xs px-2 py-1 rounded-md tabular-nums ${isLight ? 'bg-slate-100 text-slate-700 border border-slate-200/80' : 'bg-white/10 text-gray-200'}`}>
                                    {language === 'he' ? source.name : (source.nameEn || source.name)}: <span className="font-semibold">{formatCurrency(source.amount)}</span>
                                </span>
                            ))}
                        </div>
                    </div>
                )}

                {capitalBreakdown.length > 0 && (
                    <div className={`mt-3 pt-3 border-t ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                        <div className={`text-[11px] font-medium mb-2 ${isLight ? 'text-amber-700' : 'text-amber-400/90'}`}>
                            {language === 'he'
                                ? `פירוט קצבה מריבית בלבד (${pensionInterestRate}% מהון צבור):`
                                : `Interest-only breakdown (${pensionInterestRate}% of capital):`}
                        </div>
                        <div className="space-y-1 text-xs tabular-nums" dir={language === 'he' ? 'rtl' : 'ltr'}>
                            {capitalBreakdown.map(item => {
                                const monthlyInterest = Math.round((item.amount || 0) * (pensionInterestRate / 100) / 12);
                                return (
                                    <div key={item.id} className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md ${isLight ? 'bg-amber-50/70 text-slate-700 border border-amber-100' : 'bg-amber-500/10 text-gray-200 border border-amber-500/15'}`}>
                                        <span className="truncate font-medium">
                                            {language === 'he' ? item.name : (item.nameEn || item.name)}
                                            <span className={`ms-1.5 text-[10px] font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                ({formatCurrency(item.amount)})
                                            </span>
                                        </span>
                                        <span className={`shrink-0 font-bold ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                            {formatCurrency(monthlyInterest)}{t('perMonth') || '/חו׳'}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
