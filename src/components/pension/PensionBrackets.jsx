import { useMemo } from 'react';
import { X, TrendingUp, Shield } from 'lucide-react';
import { calculateNationalInsurance, PENSION_TAX_BRACKETS, resolveContributionYears } from '../../utils/pensionCalculator';

export function PensionBrackets({
    pensionOfficialRetirementAge, inputs, fiscalParameters, familyStatus, setShowBracketTable, isLight,
    language, formatCurrency,
}) {
    // NI calculation for summary display (at official retirement age, using inputs.contributionYears)
    const niCalc = useMemo(() => {
        const officialAge = parseFloat(pensionOfficialRetirementAge) || 67;
        const contribYears = resolveContributionYears(inputs.contributionYears);
        return calculateNationalInsurance(officialAge, contribYears, { ...(fiscalParameters || {}), officialRetirementAge: officialAge }, familyStatus, 0);
    }, [fiscalParameters, familyStatus, inputs.contributionYears, pensionOfficialRetirementAge]);

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setShowBracketTable(false)} />
            <div className={`relative w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden border ${isLight ? 'bg-white border-slate-200' : 'border-white/30'}`}>
                {!isLight && (
                    <>
                        <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                        <div className="absolute inset-0 bg-white/10" />
                    </>
                )}
                <div className={`relative z-10 p-4 border-b flex justify-between items-center ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                    <h3 className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {language === 'he' ? 'מדרגות מס ופטור פנסיוני 2026' : 'Tax Brackets & Exemptions 2026'}
                    </h3>
                    <button onClick={() => setShowBracketTable(false)} className="p-1 hover:bg-black/10 rounded-full transition-colors">
                        <X size={20} className={isLight ? 'text-slate-500' : 'text-gray-400'} />
                    </button>
                </div>
                <div className="relative z-10 p-6 overflow-y-auto max-h-[85vh] custom-scrollbar scrollbar-right">
                    <div className="space-y-4">
                        {/* Income Tax Brackets */}
                        <div>
                            <h4 className="text-sm font-bold mb-3 flex items-center gap-2 text-indigo-500">
                                <TrendingUp size={14} />
                                {language === 'he' ? 'מדרגות מס הכנסה (חודשי)' : 'Income Tax Brackets (Monthly)'}
                            </h4>
                            <table className="w-full text-xs text-left">
                                <thead>
                                    <tr className={isLight ? 'text-slate-500' : 'text-gray-400'}>
                                        <th className="pb-2 font-medium">{language === 'he' ? 'עד הכנסה' : 'Limit'}</th>
                                        <th className="pb-2 font-medium text-center">{language === 'he' ? 'שיעור מס' : 'Rate'}</th>
                                    </tr>
                                </thead>
                                <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                                    {(fiscalParameters?.taxBrackets || PENSION_TAX_BRACKETS).map((b, i) => (
                                        <tr key={i} className={isLight ? 'text-slate-700' : 'text-gray-300'}>
                                            <td className="py-2">{(b.limit === Infinity || b.limit === null) ? (language === 'he' ? 'ומעלה' : 'and above') : formatCurrency(b.limit)}</td>
                                            <td className="py-2 text-center font-bold">{Math.round(b.rate * 100)}%</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* NI Rates */}
                        <div>
                            <h4 className="text-sm font-bold mb-3 flex items-center gap-2 text-blue-500">
                                <Shield size={14} />
                                {language === 'he' ? 'קצבת זקנה - ביטוח לאומי' : 'National Insurance - Old Age'}
                            </h4>
                            <div className={`p-3 rounded-lg text-xs ${isLight ? 'bg-blue-50 text-blue-800' : 'bg-blue-500/10 text-blue-300'}`}>
                                <div className="flex justify-between mb-1">
                                    <span>{language === 'he' ? 'סטטוס נוכחי:' : 'Current Status:'}</span>
                                    <span className="font-bold">
                                        {(!familyStatus || familyStatus === 'single') ? (language === 'he' ? 'יחיד/ה' : 'Single') :
                                            familyStatus === 'single_child' ? (language === 'he' ? 'יחיד/ה + ילד' : 'Single + Child') :
                                                familyStatus === 'couple' ? (language === 'he' ? 'זוג' : 'Couple') :
                                                    familyStatus === 'couple_child' ? (language === 'he' ? 'זוג + ילד' : 'Couple + Child') : familyStatus}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span>{language === 'he' ? 'סכום בסיס:' : 'Base Amount:'}</span>
                                    <span className="font-bold">{formatCurrency(niCalc.basePension)}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span>{language === 'he' ? 'תוספת ותק:' : 'Seniority Bonus:'}</span>
                                    <span dir="ltr" className="font-bold flex items-center gap-1.5">
                                        <span>{Math.round(niCalc.seniorityBonusPercent)}%</span>
                                        <span className="opacity-70 text-[10px] font-normal">({formatCurrency(niCalc.seniorityBonus)})</span>
                                    </span>
                                </div>

                                {/* Deferral Bonus - Only show if deferred to 70 */}
                                {niCalc.deferralBonusPercent > 0 && (
                                    <div className="flex justify-between text-blue-600 font-medium">
                                        <span>{language === 'he' ? 'תוספת דחייה (גיל 70):' : 'Deferral Bonus (Age 70):'}</span>
                                        <span dir="ltr" className="font-bold flex items-center gap-1.5">
                                            <span>{Math.round(niCalc.deferralBonusPercent)}%</span>
                                            <span className="opacity-70 text-[10px] font-normal">({formatCurrency(niCalc.deferralBonus)})</span>
                                        </span>
                                    </div>
                                )}

                                <div className={`flex justify-between border-t mt-1 pt-1 font-bold ${isLight ? 'border-blue-200' : 'border-blue-500/30'}`}>
                                    <span>
                                        {language === 'he'
                                            ? (niCalc.age >= 70 ? 'סה"כ קצבה (מגיל 70):' : 'סה"כ קצבה (מגיל 67):')
                                            : (niCalc.age >= 70 ? 'Total (from age 70):' : 'Total (from age 67):')}
                                    </span>
                                    <span>
                                        {formatCurrency(niCalc.totalMonthly || calculateNationalInsurance(70, resolveContributionYears(inputs.contributionYears), fiscalParameters, familyStatus).totalMonthly)}
                                    </span>
                                </div>

                                {/* Income Test Status - HIDDEN as per user request (Step 4469) */}

                                {/* Informational only: the non-work income test is not modelled in the projection */}
                                {(() => {
                                    const isCouple = familyStatus === 'couple' || familyStatus === 'couple_child';
                                    const fullBelow = isCouple ? 40452 : 30339;
                                    const noneAbove = isCouple ? 47050 : 34627;
                                    return (
                                        <p className={`mt-2 pt-2 border-t text-[11px] leading-relaxed ${isLight ? 'border-blue-200 text-blue-700' : 'border-blue-500/30 text-blue-300/90'}`}>
                                            {language === 'he'
                                                ? `ℹ️ מבחן הכנסות שלא מעבודה (מגיל הזכאות ועד 70): הכנסה פסיבית כמו שכירות, ריבית ודיבידנדים מעל ${formatCurrency(fullBelow)} לחודש מקטינה את הקצבה, ומעל ${formatCurrency(noneAbove)} הקצבה לא משולמת. קצבאות פנסיה לא נספרות. המחשבון לא מחשב את המבחן הזה.`
                                                : `ℹ️ Non-work income test (from eligibility age to 70): passive income such as rent, interest and dividends above ${formatCurrency(fullBelow)}/month reduces the pension, and above ${formatCurrency(noneAbove)} it is not paid. Pension annuities don't count. The calculator does not model this test.`}
                                            {' '}
                                            <a
                                                href="https://www.btl.gov.il/benefits/old_age/Conditions_of_eligibility/Pages/hachnasotLoMewavoda.aspx"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="underline"
                                            >
                                                {language === 'he' ? 'ביטוח לאומי' : 'Source'}
                                            </a>
                                        </p>
                                    );
                                })()}
                            </div>
                        </div>
                    </div>

                    {/* Ptor Mezake Exemption */}
                    {(() => {
                        const exRatePct = Math.round((fiscalParameters?.pensionExemption?.rate ?? 0.575) * 1000) / 10;
                        const exMaxMonthly = fiscalParameters?.pensionExemption?.maxMonthly ?? 5422;
                        return (
                            <div className="mt-2">
                                <h4 className="text-sm font-bold mb-3 flex items-center gap-2 text-emerald-500">
                                    <Shield size={14} />
                                    {language === 'he' ? 'פטור מזכה (מעודכן 2026)' : 'Qualified Exemption (2026)'}
                                </h4>
                                <div className={`p-3 rounded-lg text-xs ${isLight ? 'bg-emerald-50 text-emerald-800' : 'bg-emerald-500/10 text-emerald-300'}`}>
                                    <p className="mb-2">
                                        {language === 'he'
                                            ? `החל מגיל פרישה, ${exRatePct}% מקצבת הפנסיה פטורים ממס, עד לתקרה חודשית.`
                                            : `Starting at retirement age, ${exRatePct}% of pension income is tax-exempt, up to a monthly cap.`}
                                    </p>
                                    <div className="flex justify-between mb-1">
                                        <span>{language === 'he' ? 'שיעור פטור:' : 'Exemption Rate:'}</span>
                                        <span className="font-bold">{exRatePct}%</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span>{language === 'he' ? 'תקרת פטור חודשית:' : 'Monthly Cap:'}</span>
                                        <span className="font-bold">{formatCurrency(exMaxMonthly)}</span>
                                    </div>
                                    {exRatePct < 67 && (
                                        <p className="mt-2">
                                            {language === 'he'
                                                ? 'לפי החוק השיעור עולה ל-62.5% ב-2027 ול-67% מ-2028. החישוב משתמש בשיעור של השנה שבה הקצבה משולמת.'
                                                : 'By law the rate rises to 62.5% in 2027 and 67% from 2028. Calculations use the rate of the year the pension is paid.'}
                                        </p>
                                    )}
                                </div>
                            </div>
                        );
                    })()}
                </div>
            </div>
        </div>
    );
}
