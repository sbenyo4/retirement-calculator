import { formatCurrency as formatCurrencyUtil } from '../../utils/formatters';
import { X, Check, TrendingUp, Coins } from 'lucide-react';
import { getCurrentAssetLabel, getTodayDateString, formatCurrentAssetDate } from './pensionSourceUtils';

export function CurrentAssetForm({ source, projectedSource, currentAge, defaultReturnRate, canSave, onUpdate, onAdd, onCancel, maslekaCategories, maslekaAsOfDate, language, isLight }) {
    const isPension = source.currentAsset.kind === 'pension';
    const isProvident = source.currentAsset.kind === 'provident';
    const label = getCurrentAssetLabel(source.currentAsset.kind, language);
    const numberValue = (value) => value === null || value === undefined ? '' : value;
    const updateAsset = (updates) => onUpdate({
        currentAsset: { ...source.currentAsset, ...updates }
    });
    const updateNumber = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            onUpdate({ [field]: value });
        }
    };
    const updateAssetNumber = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            updateAsset({ [field]: value });
        }
    };
    const updateAssetInteger = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*$/.test(value)) {
            updateAsset({ [field]: value });
        }
    };
    const getSteppedNumber = (value, step, direction) => {
        const currentValue = parseFloat(value);
        const startValue = Number.isFinite(currentValue) ? currentValue : 0;
        const precision = String(step).split('.')[1]?.length || 0;
        const nextValue = Math.max(0, startValue + (step * direction));

        if (!precision) return String(Math.round(nextValue));

        return nextValue.toFixed(precision).replace(/\.?0+$/, '');
    };
    const handleNumberStep = (value, step, update) => (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

        e.preventDefault();
        update(getSteppedNumber(value, step, e.key === 'ArrowUp' ? 1 : -1));
    };
    const formatCurrency = (val) => formatCurrencyUtil(val, language);
    const setAssetDateToToday = () => updateAsset({
        asOfDate: getTodayDateString(),
        ageAtDate: currentAge ?? ''
    });
    const canSubmit = Boolean(projectedSource.amount || projectedSource.providentAnnuityAmount) && canSave;

    return (
        <div className={`rounded-lg border p-2.5 space-y-2 ${isLight ? 'bg-white border-slate-200' : 'bg-black/10 border-white/10'}`}>
            <div className="flex items-center gap-2">
                <div className={`p-1.5 rounded ${isPension ? (isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400') : (isLight ? 'bg-indigo-100 text-indigo-600' : 'bg-indigo-500/20 text-indigo-400')}`}>
                    {isPension ? <TrendingUp size={14} /> : <Coins size={14} />}
                </div>
                <input
                    type="text"
                    value={source.name}
                    onChange={(e) => onUpdate({ name: e.target.value })}
                    className={`min-w-0 flex-1 px-2 py-1.5 rounded text-sm border ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                    aria-label={language === 'he' ? 'שם נתון פנסיוני' : 'Pension asset name'}
                />
                <span className={`text-[10px] px-1.5 py-1 rounded ${isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/10 text-gray-300'}`}>{label}</span>
                <button
                    onClick={onCancel}
                    title={language === 'he' ? 'מחק' : 'Delete'}
                    className={`p-1.5 rounded ${isLight ? 'text-red-500 hover:bg-red-50' : 'text-red-400 hover:bg-red-500/20'}`}
                >
                    <X size={13} />
                </button>
            </div>

            <div className={`flex flex-wrap items-center justify-between gap-2 rounded px-2 py-1.5 text-[11px] ${isLight ? 'bg-slate-50 text-slate-500' : 'bg-white/5 text-gray-400'}`}>
                <span>
                    {language === 'he' ? 'תאריך נתונים' : 'Data date'}: <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{formatCurrentAssetDate(source.currentAsset.asOfDate, language)}</strong>
                </span>
                <button
                    type="button"
                    onClick={setAssetDateToToday}
                    disabled={source.currentAsset.asOfDate === getTodayDateString()}
                    className={`px-2 py-1 rounded transition-colors ${source.currentAsset.asOfDate === getTodayDateString()
                        ? (isLight ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white/5 text-gray-500 cursor-not-allowed')
                        : (isLight ? 'bg-blue-100 text-blue-700 hover:bg-blue-200' : 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30')}`}
                >
                    {language === 'he' ? 'עדכן להיום' : 'Set to today'}
                </button>
            </div>

            {maslekaCategories?.length > 0 && (
                <div className={`rounded px-2 py-1.5 space-y-1 ${isLight ? 'bg-indigo-50 border border-indigo-100' : 'bg-indigo-500/10 border border-indigo-500/20'}`}>
                    <div className={`text-[10px] font-medium ${isLight ? 'text-indigo-600' : 'text-indigo-300'}`}>
                        {language === 'he' ? 'בחר יתרה מהמסלקה' : 'Pick balance from Masleka'}
                    </div>
                    <div className="flex flex-wrap gap-1">
                        {maslekaCategories.map(cat => (
                            <button
                                key={cat.key}
                                type="button"
                                onClick={() => updateAsset({
                                    balance: String(Math.round(cat.currentBalance)),
                                    ...(maslekaAsOfDate ? { asOfDate: maslekaAsOfDate } : {}),
                                    ...(cat.impliedNoDepositRate != null ? { returnRate: String(Math.round(cat.impliedNoDepositRate)) } : {}),
                                    ...(isPension && cat.projectedNoContribAnnuity > 0 ? { coefficient: String(Math.round(cat.projectedNoContribBalance / cat.projectedNoContribAnnuity)) } : {})
                                })}
                                className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] transition-colors ${isLight ? 'bg-white border border-slate-200 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50' : 'bg-white/10 border border-white/10 text-gray-200 hover:bg-white/15'}`}
                            >
                                <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                                <span className="font-medium">{language === 'he' ? cat.labelHe : cat.labelEn}</span>
                                <span className={`tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{formatCurrency(cat.currentBalance)}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <div className={`grid gap-2 ${isPension || isProvident ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-3'}`}>
                <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span className="block mb-1">{language === 'he' ? 'יתרה בתאריך' : 'Balance at date'}</span>
                    <input
                        type="text"
                        inputMode="numeric"
                        value={numberValue(source.currentAsset.balance)}
                        onChange={updateAssetNumber('balance')}
                        className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                    />
                </label>
                <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span className="block mb-1">{isPension ? (language === 'he' ? 'גיל תחילת קצבה' : 'Annuity age') : (language === 'he' ? 'גיל קבלה' : 'Access age')}</span>
                    <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={numberValue(source.startAge)}
                        onChange={updateNumber('startAge')}
                        onKeyDown={handleNumberStep(source.startAge, 1, (value) => onUpdate({ startAge: value }))}
                        className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                    />
                </label>
                <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span className="block mb-1">{language === 'he' ? 'ריבית למקור' : 'Source return'}</span>
                    <div className="relative">
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={numberValue(source.currentAsset.returnRate)}
                            onChange={updateAssetInteger('returnRate')}
                            onKeyDown={handleNumberStep(source.currentAsset.returnRate, 1, (value) => updateAsset({ returnRate: value }))}
                            placeholder={String(defaultReturnRate)}
                            className={`w-full px-2 py-1.5 pe-5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                        <span className={`absolute end-2 top-1.5 text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>%</span>
                    </div>
                </label>
                {(isPension || isProvident) && (
                    <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <span className="block mb-1">{language === 'he' ? 'גיל סיום' : 'End age'}</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={numberValue(source.endAge)}
                            onChange={updateNumber('endAge')}
                            onKeyDown={handleNumberStep(source.endAge, 1, (value) => onUpdate({ endAge: value }))}
                            className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                    </label>
                )}
                {isProvident && (
                    <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <span className="block mb-1">{language === 'he' ? 'קצבת יעד' : 'Target annuity'}</span>
                        <input
                            type="text"
                            inputMode="numeric"
                            value={numberValue(source.currentAsset.targetAnnuity)}
                            onChange={updateAssetNumber('targetAnnuity')}
                            className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                    </label>
                )}
                {(isPension || isProvident) && (
                    <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <span className="block mb-1">{language === 'he' ? 'מקדם, לפי גיל' : 'Coefficient, by age'}</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={numberValue(source.currentAsset.coefficient)}
                            onChange={updateAssetNumber('coefficient')}
                            onKeyDown={handleNumberStep(source.currentAsset.coefficient, 1, (value) => updateAsset({ coefficient: value }))}
                            placeholder={projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient
                                ? String(projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient)
                                : ''}
                            className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                    </label>
                )}
            </div>

            <div className={`flex flex-wrap gap-x-3 gap-y-1 text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                <span>{language === 'he' ? 'ערך מחושב בגיל היעד' : 'Projected value at target age'}: <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{formatCurrency(projectedSource.projectedBalance || 0)}</strong></span>
                {isPension && (
                    <span>
                        {language === 'he' ? 'קצבה מחושבת' : 'Calculated annuity'}: <strong className={isLight ? 'text-emerald-700' : 'text-emerald-300'}>{formatCurrency(projectedSource.amount || 0)}</strong>
                        {projectedSource.appliedCoefficient ? ` / ${language === 'he' ? 'מקדם' : 'coefficient'} ${projectedSource.appliedCoefficient}` : ''}
                    </span>
                )}
                {isProvident && projectedSource.providentAnnuityAmount > 0 && (
                    <>
                        <span>
                            {language === 'he' ? 'קצבה מהגמל' : 'Provident annuity'}: <strong className={isLight ? 'text-emerald-700' : 'text-emerald-300'}>{formatCurrency(projectedSource.providentAnnuityAmount)}</strong>
                            {projectedSource.providentAnnuityCoefficient ? ` / ${language === 'he' ? 'מקדם' : 'coefficient'} ${projectedSource.providentAnnuityCoefficient}` : ''}
                        </span>
                        <span>{language === 'he' ? 'הון שהוקצה לקצבה' : 'Capital allocated to annuity'}: <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{formatCurrency(projectedSource.providentAnnuityCapitalUsed || 0)}</strong></span>
                    </>
                )}
                {!isPension && <span>{language === 'he' ? 'יתרה שנשארת כהון' : 'Capital left invested'}: <strong className={isLight ? 'text-indigo-700' : 'text-indigo-300'}>{formatCurrency(projectedSource.amount || 0)}</strong></span>}
                <span>{language === 'he' ? 'ריבית בחישוב' : 'Return used'}: {projectedSource.appliedReturnRate ?? defaultReturnRate}%</span>
            </div>
            <div className="flex justify-end gap-2">
                <button onClick={onCancel} className={`px-2.5 py-1.5 rounded text-xs ${isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/10 text-gray-200 hover:bg-white/20'}`}>
                    {language === 'he' ? 'בטל' : 'Cancel'}
                </button>
                <button
                    onClick={onAdd}
                    disabled={!canSubmit}
                    className={`px-2.5 py-1.5 rounded text-xs flex items-center gap-1 ${canSubmit
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : (isLight ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white/5 text-gray-500 cursor-not-allowed')}`}
                >
                    <Check size={12} />
                    {source.id.startsWith('current_asset_')
                        ? (language === 'he' ? 'הוסף לרשימה' : 'Add to list')
                        : (language === 'he' ? 'עדכן מקור' : 'Update source')}
                </button>
            </div>
        </div>
    );
}
