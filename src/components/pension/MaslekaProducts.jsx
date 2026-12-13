import { useMemo } from 'react';
import { CustomSelect } from '../common/CustomSelect';
import { formatPercentValue } from './pensionSourceUtils';
import { formatMaslekaCurrency, MASLEKA_RATE_OPTIONS, getMaslekaCompanyFilterOption, projectMaslekaProductAtCustomRate } from './maslekaDisplayUtils';
import { CompanyLogo } from './CompanyLogo';

export function MaslekaProducts({
    maslekaDisplaySummary, language, isLight, filters,
}) {
    const {
        maslekaProductRateFilter, maslekaProductTypeFilter, maslekaCompanyFilter, maslekaStatusFilter,
        setMaslekaProductTypeFilter, setMaslekaCompanyFilter, setMaslekaProductRateFilter,
        setMaslekaStatusFilter,
    } = filters;

    const maslekaCompanies = useMemo(() => {
        if (!maslekaDisplaySummary) return [];
        const optionsByValue = new Map();
        maslekaDisplaySummary.products
            .map(product => getMaslekaCompanyFilterOption(product.company, language))
            .filter(option => option.label)
            .forEach(option => {
                if (!optionsByValue.has(option.value)) optionsByValue.set(option.value, option);
            });
        return [...optionsByValue.values()].sort((a, b) => a.label.localeCompare(b.label, language === 'he' ? 'he' : 'en'));
    }, [maslekaDisplaySummary, language]);
    const filteredMaslekaProducts = useMemo(() => {
        if (!maslekaDisplaySummary) return [];
        const categoryOrder = Object.fromEntries(maslekaDisplaySummary.categories.map((c, i) => [c.key, i]));
        const customRate = maslekaProductRateFilter === 'masleka' ? null : Number(maslekaProductRateFilter);
        return maslekaDisplaySummary.products
            .filter(product => {
                if (maslekaProductTypeFilter !== 'all' && product.categoryKey !== maslekaProductTypeFilter) return false;
                if (maslekaCompanyFilter !== 'all' && getMaslekaCompanyFilterOption(product.company, language).value !== maslekaCompanyFilter) return false;
                if (maslekaStatusFilter === 'active' && product.status !== 'פעיל') return false;
                if (maslekaStatusFilter === 'inactive' && product.status === 'פעיל') return false;
                return true;
            })
            .map(product => customRate === null
                ? product
                : projectMaslekaProductAtCustomRate(
                    product,
                    customRate,
                    product.targetYearsToRetirement ?? maslekaDisplaySummary.yearsToRetirement,
                    product.selectedDepositYears ?? maslekaDisplaySummary.selectedDepositYears ?? maslekaDisplaySummary.selectedYearsToRetirement ?? maslekaDisplaySummary.yearsToRetirement
                ))
            .sort((a, b) => (categoryOrder[a.categoryKey] ?? 99) - (categoryOrder[b.categoryKey] ?? 99));
    }, [maslekaDisplaySummary, maslekaProductTypeFilter, maslekaCompanyFilter, maslekaProductRateFilter, maslekaStatusFilter, language]);

    return (
        <details className={`rounded-lg border ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/5'}`}>
            <summary className={`relative cursor-pointer px-3 py-2 text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                {language === 'he' ? 'פירוט מוצרים' : 'Product details'}
                <span className={`ms-2 font-normal ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                    {(maslekaProductTypeFilter !== 'all' || maslekaCompanyFilter !== 'all' || maslekaProductRateFilter !== 'masleka' || maslekaStatusFilter !== 'all')
                        ? `(${filteredMaslekaProducts.length}/${maslekaDisplaySummary.products.length})`
                        : `(${maslekaDisplaySummary.products.length})`}
                </span>
                {filteredMaslekaProducts.length > 0 && (
                    <span className="absolute inset-y-0 end-3 flex items-center gap-3 tabular-nums pointer-events-none">
                        <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {language === 'he' ? 'צבור נוכחי' : 'Current'}:{' '}
                            <span className="font-semibold">{formatMaslekaCurrency(filteredMaslekaProducts.reduce((s, p) => s + p.currentBalance, 0), language)}</span>
                        </span>
                        <span className={`text-[10px] ${isLight ? 'text-sky-600' : 'text-sky-300'}`}>
                            {language === 'he' ? 'ללא הפקדות' : 'No dep'}:{' '}
                            <span className="font-semibold">{formatMaslekaCurrency(filteredMaslekaProducts.reduce((s, p) => s + p.projectedNoContribBalance, 0), language)}</span>
                        </span>
                        <span className={`text-[10px] ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>
                            {language === 'he' ? 'עם הפקדות' : 'With dep'}:{' '}
                            <span className="font-semibold">{formatMaslekaCurrency(filteredMaslekaProducts.reduce((s, p) => s + p.projectedWithContribBalance, 0), language)}</span>
                        </span>
                    </span>
                )}
            </summary>
            <div className={`flex items-end gap-2 px-3 pt-2 pb-2 text-xs ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                <label className="flex flex-col gap-1 flex-1 min-w-0">
                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'סוג' : 'Type'}</span>
                    <CustomSelect
                        value={maslekaProductTypeFilter}
                        onChange={setMaslekaProductTypeFilter}
                        options={[
                            { value: 'all', label: language === 'he' ? 'הכל' : 'All' },
                            ...maslekaDisplaySummary.categories.map(category => ({
                                value: category.key,
                                label: language === 'he' ? category.labelHe : category.labelEn
                            }))
                        ]}
                    />
                </label>
                <label className="flex flex-col gap-1 flex-1 min-w-0">
                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'חברה' : 'Company'}</span>
                    <CustomSelect
                        value={maslekaCompanyFilter}
                        onChange={setMaslekaCompanyFilter}
                        options={[
                            { value: 'all', label: language === 'he' ? 'הכל' : 'All' },
                            ...maslekaCompanies
                        ]}
                    />
                </label>
                <label className="flex flex-col gap-1 w-28 shrink-0">
                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'ריבית' : 'Rate'}</span>
                    <CustomSelect
                        value={maslekaProductRateFilter}
                        onChange={setMaslekaProductRateFilter}
                        options={[
                            { value: 'masleka', label: language === 'he' ? 'מסלקה' : 'Masleka' },
                            ...MASLEKA_RATE_OPTIONS.map(rate => ({
                                value: rate,
                                label: `${rate}%`
                            }))
                        ]}
                    />
                </label>
                <div className="flex flex-col gap-1 shrink-0">
                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'סטטוס' : 'Status'}</span>
                    <div className={`flex gap-1 rounded-lg p-0.5 ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                        {[
                            { value: 'all', label: language === 'he' ? 'הכל' : 'All' },
                            { value: 'active', label: language === 'he' ? 'פעיל' : 'Active' },
                            { value: 'inactive', label: language === 'he' ? 'לא פעיל' : 'Inactive' }
                        ].map(opt => (
                            <button
                                key={opt.value}
                                type="button"
                                onClick={() => setMaslekaStatusFilter(opt.value)}
                                className={`px-2.5 py-1 rounded-md text-[10px] font-medium transition-colors ${maslekaStatusFilter === opt.value
                                    ? opt.value === 'active'
                                        ? 'bg-emerald-500 text-white shadow-sm'
                                        : opt.value === 'inactive'
                                            ? (isLight ? 'bg-slate-400 text-white shadow-sm' : 'bg-slate-600 text-white shadow-sm')
                                            : (isLight ? 'bg-white text-slate-700 shadow-sm' : 'bg-white/20 text-white shadow-sm')
                                    : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')
                                }`}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                </div>
                {(() => {
                    const hasFilter = maslekaProductTypeFilter !== 'all' || maslekaCompanyFilter !== 'all' || maslekaProductRateFilter !== 'masleka' || maslekaStatusFilter !== 'all';
                    return (
                        <button
                            disabled={!hasFilter}
                            onClick={() => { setMaslekaProductTypeFilter('all'); setMaslekaCompanyFilter('all'); setMaslekaProductRateFilter('masleka'); setMaslekaStatusFilter('all'); }}
                            className={`self-end shrink-0 rounded-lg px-2 py-1.5 text-[10px] font-medium transition-colors ${hasFilter
                                ? (isLight ? 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-100' : 'bg-white/10 text-gray-300 hover:bg-white/15')
                                : (isLight ? 'border border-slate-200 text-slate-300 cursor-default' : 'border border-white/10 text-gray-600 cursor-default')
                            }`}
                        >
                            {language === 'he' ? 'נקה' : 'Clear'}
                        </button>
                    );
                })()}
            </div>
            <table className={`w-full text-[10px] table-fixed ${isLight ? 'text-slate-500 bg-slate-100' : 'text-gray-400 bg-black/40'}`}>
                <colgroup>
                    <col style={{ width: '30%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '11%' }} />
                    <col style={{ width: '7%' }} />
                </colgroup>
                <thead>
                    <tr>
                        <th className="px-3 py-2 text-start">{language === 'he' ? 'מוצר' : 'Product'}</th>
                        <th className="px-3 py-2 text-start">{language === 'he' ? 'סוג' : 'Type'}</th>
                        <th className="px-3 py-2 text-end">{language === 'he' ? 'נוכחי' : 'Current'}</th>
                        <th className="px-3 py-2 text-end">{language === 'he' ? 'ללא הפקדות' : 'No dep.'}</th>
                        <th className="px-3 py-2 text-end">{language === 'he' ? 'עם הפקדות' : 'With dep.'}</th>
                        <th className="px-3 py-2 text-end">{language === 'he' ? 'קצבה' : 'Annuity'}</th>
                        <th className="px-3 py-2 text-end">{language === 'he' ? 'ריבית' : 'Rate'}</th>
                    </tr>
                </thead>
            </table>
            <div className="max-h-64 overflow-auto custom-scrollbar scrollbar-right">
                <table className="w-full text-[10px] table-fixed">
                    <colgroup>
                        <col style={{ width: '30%' }} />
                        <col style={{ width: '14%' }} />
                        <col style={{ width: '12%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '11%' }} />
                        <col style={{ width: '7%' }} />
                    </colgroup>
                    <tbody>
                        {filteredMaslekaProducts.map(product => (
                            <tr key={product.id} className={`border-t ${isLight ? 'border-slate-200 text-slate-700' : 'border-white/10 text-gray-200'}`}>
                                <td className="px-3 py-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <CompanyLogo company={product.company} className="w-6 h-6 shrink-0" />
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <span className="font-medium truncate">{product.productName}</span>
                                                <span className={`shrink-0 inline-flex items-center px-1 py-0.5 rounded text-[9px] font-semibold leading-none ${product.status === 'פעיל' ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300') : (isLight ? 'bg-slate-200 text-slate-500' : 'bg-white/10 text-gray-400')}`}>
                                                    {product.status === 'פעיל' ? (language === 'he' ? 'פעיל' : 'Active') : (language === 'he' ? 'לא פעיל' : 'Inactive')}
                                                </span>
                                            </div>
                                            <div className={`truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`} title={product.company}>{product.company}</div>
                                        </div>
                                    </div>
                                </td>
                                <td className="px-3 py-2">
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ backgroundColor: maslekaDisplaySummary.categories.find(c => c.key === product.categoryKey)?.color || '#64748B' }} />
                                        <span>{maslekaDisplaySummary.categories.find(c => c.key === product.categoryKey)?.[language === 'he' ? 'labelHe' : 'labelEn'] || product.categoryKey}</span>
                                    </span>
                                </td>
                                <td className="px-3 py-2 text-end tabular-nums">{formatMaslekaCurrency(product.currentBalance, language)}</td>
                                <td className="px-3 py-2 text-end tabular-nums">{formatMaslekaCurrency(product.projectedNoContribBalance, language)}</td>
                                <td className="px-3 py-2 text-end tabular-nums">{formatMaslekaCurrency(product.projectedWithContribBalance, language)}</td>
                                <td className="px-3 py-2 text-end">
                                    <div className="tabular-nums">{formatMaslekaCurrency(product.projectedNoContribAnnuity, language)}</div>
                                    {product.projectedWithContribAnnuity > 0 && product.projectedWithContribAnnuity !== product.projectedNoContribAnnuity && (
                                        <div className={`tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatMaslekaCurrency(product.projectedWithContribAnnuity, language)}</div>
                                    )}
                                </td>
                                <td className="px-3 py-2 text-end">
                                    <div className="tabular-nums">{formatPercentValue(product.impliedNoDepositRate)}</div>
                                    {product.impliedWithDepositRate !== null && product.monthlyDeposits > 0 && product.impliedWithDepositRate !== product.impliedNoDepositRate && (
                                        <div className={`tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatPercentValue(product.impliedWithDepositRate)}</div>
                                    )}
                                </td>
                            </tr>
                        ))}
                        {filteredMaslekaProducts.length === 0 && (
                            <tr className={`border-t ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-gray-400'}`}>
                                <td colSpan={7} className="px-3 py-4 text-center">
                                    {language === 'he' ? 'אין מוצרים התואמים לסינון' : 'No products match the filters'}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </details>
    );
}
