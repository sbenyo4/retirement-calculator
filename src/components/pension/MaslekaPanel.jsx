import { useMemo, useRef } from 'react';
import { ChevronDown, Upload, BarChart3 } from 'lucide-react';
import { parseMaslekaWorkbook } from '../../utils/maslekaParser';
import { LocalizedDateInput } from '../common/LocalizedDateInput';
import { MaslekaFeeAnalyzerCard } from './MaslekaFeeAnalyzerCard';
import { formatDisplayDate } from '../../utils/dateUtils';
import { formatPercentValue, formatYearsValue } from './pensionSourceUtils';
import { formatMaslekaCurrency, getMaslekaDisplaySummaryByTargetAges } from './maslekaDisplayUtils';
import { CompanyLogo } from './CompanyLogo';
import { MaslekaProducts } from './MaslekaProducts';

export function MaslekaPanel({
    setMaslekaAsOfDate, setMaslekaSummary, setMaslekaError, maslekaAsOfDate, setActiveTab, language,
    maslekaSummary, inputs, effectiveOfficialRetirementAge, effectiveManagerInsuranceAge, maslekaTargetYears,
    isLight, maslekaDisplaySummary, maslekaError, setMaslekaProjectionYears, maslekaProjectionYears,
    maslekaOpenCategory, setMaslekaOpenCategory, maslekaOfficialYears, pensionInterestRate, filters,
}) {
    const maslekaFileInputRef = useRef(null);

    const updateMaslekaAsOfDate = (value) => {
        setMaslekaAsOfDate(value);
        setMaslekaSummary(prev => prev
            ? { ...prev, asOfDate: value || prev.fileDataDates?.[0] || '', manualAsOfDate: value }
            : prev);
    };

    const handleMaslekaFileChange = async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;

        try {
            setMaslekaError(null);
            const arrayBuffer = await file.arrayBuffer();
            const parsed = await parseMaslekaWorkbook(arrayBuffer, maslekaAsOfDate);
            setMaslekaSummary({ ...parsed, fileName: file.name });
            setActiveTab('masleka');
        } catch (err) {
            setMaslekaSummary(null);
            setMaslekaError(err?.message || (language === 'he' ? 'לא ניתן לקרוא את קובץ המסלקה' : 'Could not read Masleka file'));
        } finally {
            event.target.value = '';
        }
    };

    const maslekaFullDepositSummary = useMemo(
        () => getMaslekaDisplaySummaryByTargetAges(
            maslekaSummary,
            inputs.currentAge,
            effectiveOfficialRetirementAge,
            effectiveManagerInsuranceAge,
            maslekaTargetYears
        ),
        [maslekaSummary, inputs.currentAge, effectiveOfficialRetirementAge, effectiveManagerInsuranceAge, maslekaTargetYears]
    );

    return (
        <div className={`rounded-xl border ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
            <div
                className={`flex flex-wrap items-center justify-between gap-3 p-3 ${(maslekaDisplaySummary || maslekaError) ? (isLight ? 'border-b border-slate-200' : 'border-b border-white/10') : ''}`}
            >
                <div className="flex min-w-0 items-center gap-2">
                    <div className={`p-1 rounded ${isLight ? 'bg-cyan-100 text-cyan-700' : 'bg-cyan-500/20 text-cyan-300'}`}>
                        <BarChart3 size={14} />
                    </div>
                    <div>
                        <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {language === 'he' ? 'סיכום קובץ מסלקה' : 'Masleka file summary'}
                        </h3>
                        <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {language === 'he'
                                ? 'העלאת התמונה המלאה והצגת צבירה/קצבה לפי סוג מוצר'
                                : 'Upload the full picture file and summarize balances/annuities by product type'}
                        </p>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <label className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                        {language === 'he' ? 'נכון לתאריך' : 'As of'}
                    </label>
                    <LocalizedDateInput
                        value={maslekaAsOfDate}
                        onChange={(val) => updateMaslekaAsOfDate(val)}
                        language={language}
                        isLight={isLight}
                        className={`shrink-0 rounded-lg border px-2 py-1 text-xs ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-black/20 border-white/20 text-white'}`}
                    />
                    <input
                        ref={maslekaFileInputRef}
                        type="file"
                        accept=".xls,.xlsx,.csv"
                        onChange={handleMaslekaFileChange}
                        className="hidden"
                    />
                    <button
                        onClick={() => maslekaFileInputRef.current?.click()}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${isLight ? 'bg-cyan-600 text-white hover:bg-cyan-700' : 'bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30'}`}
                    >
                        <Upload size={14} />
                        {language === 'he' ? 'העלה קובץ' : 'Upload'}
                    </button>
                </div>
            </div>

            {maslekaError && (
                <div className={`m-3 rounded-lg border px-3 py-2 text-xs ${isLight ? 'bg-red-50 border-red-200 text-red-700' : 'bg-red-500/10 border-red-500/30 text-red-300'}`}>
                    {maslekaError}
                </div>
            )}

            {!maslekaDisplaySummary && !maslekaError && (
                <div className={`p-8 text-center text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    {language === 'he'
                        ? 'לא הועלה עדיין קובץ מסלקה. לחץ על "העלה קובץ" למעלה כדי לטעון קובץ אקסל או CSV מהמסלקה הפנסיונית.'
                        : 'No Masleka file uploaded yet. Click "Upload" above to load an Excel or CSV file.'}
                </div>
            )}

            {maslekaDisplaySummary && (
                    <div className="p-3 space-y-3">
                        {/* Meta info row */}
                        <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'קובץ' : 'File'}</div>
                                <div className="font-semibold truncate">{maslekaDisplaySummary.fileName}</div>
                            </div>
                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'נכונות' : 'As of'}</div>
                                <div className="font-semibold" dir="ltr">{maslekaDisplaySummary.asOfDate ? formatDisplayDate(maslekaDisplaySummary.asOfDate, language) : '—'}</div>
                            </div>
                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'מוצרים' : 'Products'}</div>
                                <div className="font-semibold">
                                    {maslekaDisplaySummary.total.productCount}
                                    {maslekaDisplaySummary.total.activeProductCount < maslekaDisplaySummary.total.productCount && (
                                        <span className={`ms-1 font-normal text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                            ({maslekaDisplaySummary.total.activeProductCount} {language === 'he' ? 'פעילים' : 'active'})
                                        </span>
                                    )}
                                </div>
                            </div>
                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'הפקדות חודשיות' : 'Monthly deposits'}</div>
                                <div className="font-semibold">{formatMaslekaCurrency(maslekaDisplaySummary.total.monthlyDeposits, language)}</div>
                            </div>
                        </div>

                        {/* Grand total summary card */}
                        <div className={`rounded-xl border overflow-hidden ${isLight ? 'border-indigo-200' : 'border-indigo-500/30'}`}>
                            {/* Header row: title + key balances */}
                            <div className={`flex items-center justify-between gap-4 px-4 py-2.5 ${isLight ? 'bg-indigo-50 border-b border-indigo-100' : 'bg-indigo-500/10 border-b border-indigo-500/20'}`}>
                                <span className={`text-sm font-bold ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                    {language === 'he' ? 'סיכום כולל' : 'Grand total'}
                                </span>
                                <span className="flex flex-wrap justify-end items-baseline gap-x-4 gap-y-1 tabular-nums">
                                    <span className="flex items-baseline gap-1.5">
                                        <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'נוכחי' : 'Current'}</span>
                                        <span className={`text-base font-bold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.currentBalance, language)}</span>
                                    </span>
                                    <span className="flex items-baseline gap-1.5">
                                        <span className={`text-[10px] ${isLight ? 'text-sky-600' : 'text-sky-300'}`}>{language === 'he' ? 'ללא הפקדות' : 'No dep'}</span>
                                        <span className={`text-base font-bold ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedNoContribBalance, language)}</span>
                                    </span>
                                    <span className="flex items-baseline gap-1.5">
                                        <span className={`text-[10px] ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>{language === 'he' ? 'עם הפקדות' : 'With dep'}</span>
                                        <span className={`text-base font-bold ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedWithContribBalance, language)}</span>
                                    </span>
                                </span>
                            </div>
                            {/* Two-column: no-dep | with-dep */}
                            <div className={`flex gap-2 p-2 ${isLight ? 'bg-white' : 'bg-indigo-500/5'}`}>
                                {/* No deposits */}
                                <div className={`flex-1 rounded-lg px-3 py-2.5 space-y-1.5 ${isLight ? 'bg-sky-50 border border-sky-100' : 'bg-sky-500/10 border border-sky-500/20'}`}>
                                    <div className="flex items-center justify-between gap-1">
                                        <div className={`text-[10px] font-semibold uppercase tracking-wide ${isLight ? 'text-sky-500' : 'text-sky-400'}`}>{language === 'he' ? 'ללא הפקדות' : 'No deposits'}</div>
                                        {maslekaDisplaySummary.asOfDate && <div className={`text-[9px] tabular-nums ${isLight ? 'text-slate-400' : 'text-gray-500'}`} dir="ltr">{formatDisplayDate(maslekaDisplaySummary.asOfDate, language)}</div>}
                                    </div>
                                    {maslekaDisplaySummary.total.projectedNoContribAnnuity > 0 ? (
                                        <div>
                                            <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</div>
                                            <div className="flex flex-wrap items-baseline gap-2 tabular-nums leading-tight">
                                                <span className={`text-2xl font-bold ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedNoContribAnnuity, language)}</span>
                                                {maslekaFullDepositSummary?.total.projectedWithContribAnnuity > 0 && (
                                                    <span className={`text-sm font-bold ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                        {formatMaslekaCurrency(maslekaFullDepositSummary.total.projectedWithContribAnnuity, language)}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    ) : null}
                                    <div className={`flex items-center gap-3 tabular-nums text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        <span>{language === 'he' ? 'צבירה' : 'Balance'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedNoContribBalance, language)}</span></span>
                                        {maslekaDisplaySummary.total.impliedNoDepositRate !== null && (
                                            <span>{language === 'he' ? 'ריבית' : 'Rate'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(maslekaDisplaySummary.total.impliedNoDepositRate)}</span></span>
                                        )}
                                    </div>
                                </div>
                                {/* With deposits */}
                                <div className={`relative flex-1 rounded-lg px-3 py-2.5 space-y-1.5 ${isLight ? 'bg-emerald-50 border border-emerald-100' : 'bg-emerald-500/10 border border-emerald-500/20'}`}>
                                    <div className={`absolute left-2 top-2 z-10 flex items-center gap-1 rounded-md px-1.5 py-0.5 ${isLight ? 'bg-white/80 border border-emerald-100 text-slate-600' : 'bg-black/15 border border-emerald-500/20 text-gray-300'}`}>
                                        <button
                                            type="button"
                                            onClick={() => setMaslekaProjectionYears(prev => Math.max(0, (prev ?? maslekaTargetYears) - 1))}
                                            className={`h-5 w-5 rounded text-xs font-bold leading-none ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-gray-200'}`}
                                            title={language === 'he' ? 'פחות שנת הפקדה' : 'Fewer deposit years'}
                                        >
                                            -
                                        </button>
                                        <input
                                            type="range"
                                            min="0"
                                            max={maslekaTargetYears}
                                            step="1"
                                            value={Math.min(maslekaProjectionYears ?? maslekaTargetYears, maslekaTargetYears)}
                                            onChange={(e) => setMaslekaProjectionYears(parseInt(e.target.value, 10) || 0)}
                                            className="w-16 accent-emerald-500"
                                            aria-label={language === 'he' ? 'שנות הפקדה נוספות במסלקה' : 'Additional Masleka deposit years'}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setMaslekaProjectionYears(prev => Math.min(maslekaTargetYears, (prev ?? maslekaTargetYears) + 1))}
                                            className={`h-5 w-5 rounded text-xs font-bold leading-none ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-gray-200'}`}
                                            title={language === 'he' ? 'עוד שנת הפקדה' : 'More deposit years'}
                                        >
                                            +
                                        </button>
                                        <span className="w-12 text-center text-[10px] font-semibold tabular-nums">
                                            {language === 'he'
                                                ? `${formatYearsValue(Math.min(maslekaProjectionYears ?? maslekaTargetYears, maslekaTargetYears))} שנים`
                                                : `${formatYearsValue(Math.min(maslekaProjectionYears ?? maslekaTargetYears, maslekaTargetYears))}y`}
                                        </span>
                                    </div>
                                    <div className={`text-[10px] font-semibold uppercase tracking-wide ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>{language === 'he' ? 'עם הפקדות' : 'With deposits'}</div>
                                    {maslekaDisplaySummary.total.projectedWithContribAnnuity > 0 ? (
                                        <div>
                                            <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</div>
                                            <div className={`text-2xl font-bold tabular-nums leading-tight ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedWithContribAnnuity, language)}</div>
                                        </div>
                                    ) : null}
                                    <div className={`flex items-center gap-3 tabular-nums text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        <span>{language === 'he' ? 'צבירה' : 'Balance'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedWithContribBalance, language)}</span></span>
                                        {maslekaDisplaySummary.total.impliedWithDepositRate !== null && maslekaDisplaySummary.total.monthlyDeposits > 0 && (
                                            <span>{language === 'he' ? 'ריבית' : 'Rate'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(maslekaDisplaySummary.total.impliedWithDepositRate)}</span></span>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Category breakdown — accordion, one open at a time */}
                        <div className="space-y-1.5">
                            {maslekaDisplaySummary.categories.map(category => {
                                const isOpen = maslekaOpenCategory === category.key;
                                return (
                                    <div key={category.key} className={`rounded-lg border overflow-hidden ${isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-white/5'}`}>
                                        {/* Clickable header — always visible */}
                                        <button
                                            type="button"
                                            onClick={() => setMaslekaOpenCategory(isOpen ? null : category.key)}
                                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-start transition-colors ${isOpen ? (isLight ? 'border-b border-slate-100 bg-slate-50' : 'border-b border-white/10 bg-white/5') : ''} ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}
                                        >
                                            <div className="flex items-center gap-2 min-w-0">
                                                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: category.color }} />
                                                <span className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                                    {language === 'he' ? category.labelHe : category.labelEn}
                                                </span>
                                                <span className={`text-[10px] shrink-0 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                    {category.productCount} {language === 'he' ? 'מוצרים' : 'products'}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                {[...new Set(category.products.map(p => p.company))].slice(0, 4).map((company, i) => (
                                                    <CompanyLogo key={company} company={company} className={`w-6 h-6 ${i > 0 ? '-ms-1' : ''}`} />
                                                ))}
                                                {category.monthlyDeposits > 0 && (
                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
                                                        +{formatMaslekaCurrency(category.monthlyDeposits, language)}/{language === 'he' ? 'חו׳' : 'mo'}
                                                    </span>
                                                )}
                                                <span className={`text-xs font-semibold tabular-nums ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                    {formatMaslekaCurrency(category.currentBalance, language)}
                                                </span>
                                                <ChevronDown size={14} className={`shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''} ${isLight ? 'text-slate-400' : 'text-gray-500'}`} />
                                            </div>
                                        </button>

                                        {/* Expandable body */}
                                        {isOpen && (
                                            <>
                                                {/* 3-column data: current / no-dep / with-dep */}
                                                <div className={`grid grid-cols-3 text-xs divide-x ${isLight ? 'divide-slate-100' : 'divide-white/10'}`}>
                                                    <div className="px-3 py-2.5">
                                                        <div className={`text-[10px] mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'נוכחי' : 'Current'}</div>
                                                        <div className={`font-bold tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(category.currentBalance, language)}</div>
                                                    </div>
                                                    <div className="px-3 py-2.5">
                                                        <div className={`text-[10px] mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'ללא הפקדות' : 'No deposits'}</div>
                                                        <div className={`font-bold tabular-nums ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{formatMaslekaCurrency(category.projectedNoContribBalance, language)}</div>
                                                        {category.projectedNoContribAnnuity > 0 && (
                                                            <div className={`text-[10px] mt-0.5 flex items-center gap-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                <span>{language === 'he' ? 'קצבה' : 'Ann.'}: <span className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(category.projectedNoContribAnnuity, language)}</span></span>
                                                                {category.projectedNoContribBalance > 0 && <span className={`${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'מקדם' : 'coef.'}: <span className={`font-semibold tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>{Math.round(category.projectedNoContribBalance / category.projectedNoContribAnnuity)}</span></span>}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="px-3 py-2.5">
                                                        <div className={`text-[10px] mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'עם הפקדות' : 'With deposits'}</div>
                                                        <div className="font-bold tabular-nums" style={{ color: category.color }}>{formatMaslekaCurrency(category.projectedWithContribBalance, language)}</div>
                                                        {category.projectedWithContribAnnuity > 0 && (
                                                            <div className={`text-[10px] mt-0.5 flex items-center gap-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                <span>{language === 'he' ? 'קצבה' : 'Ann.'}: <span className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(category.projectedWithContribAnnuity, language)}</span></span>
                                                                {category.projectedWithContribBalance > 0 && <span className={`${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'מקדם' : 'coef.'}: <span className={`font-semibold tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>{Math.round(category.projectedWithContribBalance / category.projectedWithContribAnnuity)}</span></span>}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                                {/* Footer: rates & fees */}
                                                <div className={`px-3 py-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] border-t ${isLight ? 'border-slate-100 bg-slate-50/70 text-slate-500' : 'border-white/10 bg-black/10 text-gray-400'}`}>
                                                    {category.impliedNoDepositRate !== null && (
                                                        <span>{language === 'he' ? 'ריבית ללא הפקדות' : 'Rate (no dep.)'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.impliedNoDepositRate)}</span></span>
                                                    )}
                                                    {category.impliedWithDepositRate !== null && category.monthlyDeposits > 0 && (
                                                        <span>{language === 'he' ? 'עם הפקדות' : 'Rate (with dep.)'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.impliedWithDepositRate)}</span></span>
                                                    )}
                                                    {category.weightedYearlyReturn !== null && (
                                                        <span>{language === 'he' ? 'תשואה שנ"נ' : 'YTD'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.weightedYearlyReturn)}</span></span>
                                                    )}
                                                    {category.weightedFeesFromBalance !== null && (
                                                        <span>{language === 'he' ? 'דמי ניהול' : 'Mgmt fee'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.weightedFeesFromBalance)}</span></span>
                                                    )}
                                                </div>
                                            </>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Product details — expandable, with filters */}
                        <MaslekaProducts
                            maslekaDisplaySummary={maslekaDisplaySummary} language={language}
                            isLight={isLight} filters={filters}
                        />

                        <MaslekaFeeAnalyzerCard
                            products={maslekaDisplaySummary.products}
                            yearsToRetirement={maslekaOfficialYears}
                            depositYears={maslekaProjectionYears}
                            fallbackReturnRate={pensionInterestRate}
                            isLight={isLight}
                            language={language}
                        />

                        <p className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {language === 'he'
                                ? 'הקובץ מציג "תשואה מתחילת השנה"; אם קיימת הנחת ריבית פנימית אחרת לתחזית, היא אינה מופיעה כשדה נפרד בקובץ ולכן אינה ניתנת לחילוץ ודאי.'
                                : 'The file exposes YTD return; if a separate projection interest assumption exists internally, it is not present as a dedicated field and cannot be extracted reliably.'}
                        </p>
                    </div>
            )}
        </div>
    );
}
