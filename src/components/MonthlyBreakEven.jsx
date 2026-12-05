export function MonthlyBreakEven({ amounts, isHe, isLight, formatCurrency }) {
    if (!amounts) return null;

    const { additionalMonthlyIncome, savingsTopUp, totalSavingsAfterTopUp } = amounts;
    const showIncome = additionalMonthlyIncome !== 0;
    const showSavings = savingsTopUp === null || savingsTopUp > 0;
    if (!showIncome && !showSavings) return null;

    const detail = isHe ? 'תוספת הכנסה חודשית נטו מינימלית לאיזון' : 'Minimum extra net monthly income to break even';

    return (
        <dl className={`mt-1 border-t pt-1 ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
            {showIncome && (
                <div className={`flex items-baseline gap-1 ${isLight ? 'text-emerald-700' : 'text-green-300'}`}>
                    <dt className="min-w-0 truncate text-xs font-medium" title={detail}>
                        {isHe ? 'תוספת הכנסה לחודש' : 'Extra income/mo'}
                    </dt>
                    <dd className="shrink-0 text-sm font-bold tabular-nums">
                        {additionalMonthlyIncome == null ? <span className="text-xs">{isHe ? 'לא זמין' : 'Unavailable'}</span> : <bdi>{formatCurrency(additionalMonthlyIncome)}</bdi>}
                    </dd>
                </div>
            )}
            {showSavings && (
                <div className={`flex flex-wrap items-baseline gap-x-1 ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>
                    <dt className="text-xs font-medium" title={isHe ? 'תוספת חד־פעמית לחיסכון היום כדי לאזן את התוכנית' : 'One-time addition to savings today to break even'}>
                        {isHe ? 'תוספת לחיסכון היום' : 'Extra savings today'}
                    </dt>
                    <dd className="flex flex-wrap items-baseline gap-x-1 tabular-nums">
                        {savingsTopUp === null ? <span className="text-xs font-bold">{isHe ? 'לא זמין' : 'Unavailable'}</span> : (
                            <>
                                <bdi className="text-sm font-bold">{formatCurrency(savingsTopUp)}</bdi>
                                <span className={`text-xs ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                    ({isHe ? 'סה״כ' : 'Total'} <bdi>{formatCurrency(totalSavingsAfterTopUp)}</bdi>)
                                </span>
                            </>
                        )}
                    </dd>
                </div>
            )}
        </dl>
    );
}
