import { Clock } from 'lucide-react';

export function DeferralPanel({
    isLight, language, deferralYears, setDeferralYears, niSourceSettings, niQualifiedDeferralYears,
    updateIncomeSource, niHealthInsuranceDeduction, formatCurrency, deferralCalc,
}) {
    return (
        <div className={`rounded-xl border transition-all duration-300 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
            <div
                className={`w-full flex items-center justify-between gap-3 p-3 border-b ${isLight ? 'border-slate-200' : 'border-white/10'}`}
            >
                <div className="flex flex-wrap items-center gap-2">
                    <div className={`p-1 rounded ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-400'}`}>
                        <Clock size={14} />
                    </div>
                    <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {language === 'he' ? 'דחיית ביטוח לאומי' : 'NI Deferral Analysis'}
                    </h3>
                    {deferralYears > 0 && (
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-400'}`}>
                            {deferralYears === 1 ? (language === 'he' ? 'שנה 1' : '1 year') : (language === 'he' ? `${deferralYears} שנים` : `${deferralYears} years`)}
                        </span>
                    )}
                </div>
            </div>

            <div className="p-3 space-y-3" dir={language === 'he' ? 'rtl' : 'ltr'}>
                    {/* Slider */}
                    <div className="space-y-1">
                        <div className="flex items-center justify-between">
                            <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {language === 'he' ? 'שנות דחייה' : 'Deferral years'}
                            </span>
                            <span className={`text-sm font-bold ${isLight ? 'text-blue-600' : 'text-blue-400'}`}>
                                {deferralYears === 0
                                    ? (language === 'he' ? 'ללא דחייה' : 'No deferral')
                                    : (language === 'he' ? `${deferralYears} שנים` : `${deferralYears} years`)}
                            </span>
                        </div>
                        <input
                            type="range"
                            min="0"
                            max="5"
                            step="1"
                            value={language === 'he' ? 5 - deferralYears : deferralYears}
                            onChange={e => setDeferralYears(language === 'he' ? 5 - parseInt(e.target.value) : parseInt(e.target.value))}
                            className="w-full accent-blue-500"
                            style={language === 'he' ? { transform: 'scaleX(-1)' } : {}}
                        />
                        <div dir="ltr" className={`flex justify-between text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                            {language === 'he'
                                ? <><span>5</span><span>4</span><span>3</span><span>2</span><span>1</span><span>0</span></>
                                : <><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span></>
                            }
                        </div>
                    </div>

                    {niSourceSettings?.autoCalculated && (
                        <div className="grid gap-2 sm:grid-cols-2">
                            <label className="flex flex-col gap-1 text-xs">
                                {language === 'he' ? 'שנות דחייה המזכות בתוספת עקב הכנסה מעבודה' : 'Deferral years qualifying due to earned income'}
                                <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    className={`rounded border px-2 py-1 ${isLight ? 'border-slate-300 bg-white' : 'border-white/20 bg-slate-900'}`}
                                    value={niQualifiedDeferralYears ?? ''}
                                    placeholder="0"
                                    onChange={e => updateIncomeSource(niSourceSettings.id, { niQualifiedDeferralYears: e.target.value })}
                                />
                            </label>
                            <label className="flex flex-col gap-1 text-xs">
                                {language === 'he' ? 'ניכוי חודשי בפועל לביטוח בריאות (₪)' : 'Actual monthly health insurance deduction (₪)'}
                                <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    className={`rounded border px-2 py-1 ${isLight ? 'border-slate-300 bg-white' : 'border-white/20 bg-slate-900'}`}
                                    value={niHealthInsuranceDeduction ?? ''}
                                    placeholder={language === 'he' ? 'ברירת מחדל לפי הרכב משפחתי' : 'Household default'}
                                    onChange={e => updateIncomeSource(niSourceSettings.id, { niHealthInsuranceDeduction: e.target.value })}
                                />
                            </label>
                        </div>
                    )}

                    {/* Comparison Table */}
                    <div className={`rounded-lg overflow-hidden border ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        <div className={`grid grid-cols-3 text-[10px] font-semibold uppercase tracking-wide px-3 py-2 ${isLight ? 'bg-slate-100 text-slate-500' : 'bg-white/5 text-gray-400'}`}>
                            <span>{language === 'he' ? 'פרמטר' : 'Parameter'}</span>
                            <span className="text-center">{language === 'he' ? 'ללא דחייה' : 'No deferral'}</span>
                            <span className="text-center">{language === 'he' ? 'עם דחייה' : 'With deferral'}</span>
                        </div>
                        <div className={`divide-y text-xs ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                            <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'קצבה חודשית (נטו)' : 'Monthly net'}</span>
                                <span className={`text-center font-medium ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(Math.round(deferralCalc.baseNet))}</span>
                                <span className={`text-center font-medium ${deferralYears > 0 ? (isLight ? 'text-emerald-600' : 'text-emerald-400') : (isLight ? 'text-slate-900' : 'text-white')}`}>
                                    {formatCurrency(Math.round(deferralCalc.deferredNet))}
                                    {deferralYears > 0 && deferralCalc.deltaNet > 0 && (
                                        <span className="text-[10px] ms-1 opacity-70">(+{formatCurrency(Math.round(deferralCalc.deltaNet))})</span>
                                    )}
                                </span>
                            </div>
                            <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'עלות מימון' : 'Funding cost'}</span>
                                <span className={`text-center font-medium ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>—</span>
                                <span className={`text-center font-medium ${deferralYears > 0 ? (isLight ? 'text-red-600' : 'text-red-400') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                    {deferralYears > 0 ? formatCurrency(Math.round(deferralCalc.fundingCost)) : '—'}
                                </span>
                            </div>
                            <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'יתרת תיק בתחילת קצבה' : 'Portfolio at pension start'}</span>
                                <span className={`text-center font-medium ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(Math.round(deferralCalc.balAtNiAge))}</span>
                                <span className={`text-center font-medium ${isLight ? 'text-indigo-600' : 'text-indigo-400'}`}>
                                    {deferralYears > 0 ? formatCurrency(Math.round(deferralCalc.projectedBalance)) : '—'}
                                </span>
                            </div>
                            <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'גיל החזר השקעה' : 'Break-even age'}</span>
                                <span className={`text-center font-medium ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>—</span>
                                <span className={`text-center font-bold ${deferralCalc.breakEvenAge ? (isLight ? 'text-amber-600' : 'text-amber-400') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                    {deferralYears > 0
                                        ? (deferralCalc.breakEvenAge ? `${language === 'he' ? 'גיל' : 'Age'} ${deferralCalc.breakEvenAge}` : '—')
                                        : '—'}
                                </span>
                            </div>
                        </div>
                    </div>

                    {deferralYears > 0 && deferralCalc.breakEvenAge && (
                        <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {language === 'he'
                                ? `דחייה כדאית אם תחיה מעבר לגיל ${deferralCalc.breakEvenAge}.`
                                : `Deferral pays off if you live past age ${deferralCalc.breakEvenAge}.`}
                        </p>
                    )}
            </div>
        </div>
    );
}
