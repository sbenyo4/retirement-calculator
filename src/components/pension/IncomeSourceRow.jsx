import { useState } from 'react';
import { formatCurrency as formatCurrencyUtil } from '../../utils/formatters';
import { X, Trash2, Edit3, Check, Coins, ChevronDown, ChevronUp, ArrowDownToLine, BarChart3, Minus, Plus, RotateCcw } from 'lucide-react';
import {
    projectCurrentPensionSource,
    adjustPensionSourceStartAge,
    showSourceInView,
    isAnnuityPensionSource,
    MIN_LEGAL_ANNUITY_AGE,
    MAX_ANNUITY_AGE,
} from '../../utils/pensionCalculator';
import { INCOME_TYPE_ICONS, formatCurrentAssetDate, getDisplayedPensionCoefficient } from './pensionSourceUtils';

/**
 * Income Source Editor Row
 */
export function IncomeSourceRow({ source, currentAge, defaultStartAge, defaultReturnRate, inflationRate = 0, pensionView, onUpdate, onEditCalculated, onDelete, onOpenStats, onSyncFromMasleka, matchedMaslekaItem, isMaslekaUpdated, t, language, isLight }) {
    const [isEditing, setIsEditing] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);
    const [editValues, setEditValues] = useState(source);
    const Icon = INCOME_TYPE_ICONS[source.type] || Coins;
    const displayedCoefficient = getDisplayedPensionCoefficient(source);
    const projectedSource = source.currentAsset
        ? showSourceInView(projectCurrentPensionSource(source, currentAge, defaultStartAge, defaultReturnRate), pensionView)
        : null;
    // Display only: editing and saving always use the stored amounts
    const shownSource = showSourceInView(source, pensionView);

    const isAnnuitySource = isAnnuityPensionSource(source) && source.isEditable !== false;
    const numericStartAge = parseFloat(source.startAge);
    const baseAnchorAge = parseFloat(source.currentAsset?.baseStartAge ?? source.baseStartAge);
    const isAgeShifted = isAnnuitySource && Number.isFinite(baseAnchorAge) && Number.isFinite(numericStartAge) && Math.round(baseAnchorAge) !== Math.round(numericStartAge);
    const isClaimedEarly = isAgeShifted && numericStartAge < baseAnchorAge;
    const earlyClaimPct = Math.round(((parseFloat(source.earlyClaimFraction) || 1) * 100));

    const handleStepStartAge = (targetAge, nextFraction = undefined, nextDeferredAge = undefined) => {
        const updated = adjustPensionSourceStartAge(source, targetAge, {
            currentAge,
            defaultReturnRate,
            inflationRate,
            officialAge: defaultStartAge,
            ...(nextFraction !== undefined ? { earlyClaimFraction: nextFraction } : {}),
            ...(nextDeferredAge !== undefined ? { deferredStartAge: nextDeferredAge } : {}),
        });
        onUpdate(source.id, updated);
    };

    const handleSave = () => {
        // Convert string values to numbers when saving
        const rawAge = parseFloat(editValues.startAge) || 0;
        const clampedAge = isAnnuitySource ? Math.max(MIN_LEGAL_ANNUITY_AGE, Math.min(MAX_ANNUITY_AGE, rawAge)) : rawAge;
        onUpdate(source.id, {
            ...editValues,
            amount: parseFloat(editValues.amount) || 0,
            startAge: clampedAge
        });
        setIsEditing(false);
    };

    const displayName = language === 'he' ? source.name : (source.nameEn || source.name);
    const formatCurrency = (val) => formatCurrencyUtil(val, language);
    const providentAnnuityAmount = source.currentAsset?.kind === 'provident'
        ? parseFloat(shownSource.providentAnnuityAmount) || 0
        : 0;

    // Handle numeric input - allow empty string and valid numbers
    const handleNumberChange = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            setEditValues(prev => ({ ...prev, [field]: value }));
        }
    };

    if (isEditing) {
        return (
            <div className={`p-2 rounded-lg border ${isLight ? 'bg-white border-slate-200' : 'bg-white/5 border-white/10'}`}>
                <div className="flex flex-wrap gap-2 items-center">
                    <input
                        type="text"
                        value={editValues.name}
                        onChange={(e) => setEditValues(prev => ({ ...prev, name: e.target.value }))}
                        className={`flex-1 min-w-[100px] px-2 py-1.5 rounded text-sm ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'} border`}
                        placeholder={t('description') || 'Description'}
                    />
                    <div className="flex items-center gap-1">
                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? '₪' : '$'}</span>
                        <input
                            type="text"
                            inputMode="numeric"
                            value={editValues.amount}
                            onChange={handleNumberChange('amount')}
                            className={`w-24 px-2 py-1.5 rounded text-sm no-spinner ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'} border text-end`}
                            placeholder="0"
                        />
                    </div>
                    <div className="flex items-center gap-1">
                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('startAge') || 'מגיל'}</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={editValues.startAge}
                            onChange={handleNumberChange('startAge')}
                            className={`w-14 px-2 py-1.5 rounded text-sm no-spinner ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'} border text-center`}
                        />
                    </div>
                    <button onClick={handleSave} className="p-1.5 rounded bg-emerald-500 text-white hover:bg-emerald-600">
                        <Check size={14} />
                    </button>
                    <button onClick={() => setIsEditing(false)} className={`p-1.5 rounded ${isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/10 text-gray-300 hover:bg-white/20'}`}>
                        <X size={14} />
                    </button>
                </div>
            </div>
        );
    }

    return (
        <>
        <div className={`flex items-center gap-2 p-2 rounded-lg ${source.enabled !== false ? '' : 'opacity-50'} ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'} transition-colors group`}>
            <div className={`p-1.5 rounded ${isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}>
                <Icon size={14} />
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex min-w-0 items-center gap-1">
                    <span className={`min-w-0 truncate text-sm font-medium ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {displayName}
                    </span>
                    {source.deferredClaim?.amount > 0 && (
                        <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}>
                            {language === 'he' ? `${earlyClaimPct}% מוקדם` : `${earlyClaimPct}% early`}
                        </span>
                    )}
                    {(source.autoCalculated || source.calculated) && (
                        <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
                            {language === 'he' ? 'מחושב' : 'Calculated'}
                        </span>
                    )}
                    {displayedCoefficient && (
                        <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'}`}>
                            {language === 'he' ? 'מקדם' : 'Coef.'} {displayedCoefficient}
                        </span>
                    )}
                    {providentAnnuityAmount > 0 && (
                        <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300'}`}>
                            {language === 'he' ? 'קצבה' : 'Annuity'} {formatCurrency(providentAnnuityAmount)}
                        </span>
                    )}
                    {source.includedInSavings && (
                        <span
                            className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium ${isLight ? 'bg-slate-200 text-slate-700' : 'bg-white/15 text-gray-300'}`}
                            title={language === 'he' ? 'מסומן ככלול כבר בחיסכון — לא ייספר שוב כקצבה או כסכום חד-פעמי' : 'Marked as already included in savings — not counted again as a pension or a lump sum'}
                        >
                            {language === 'he' ? 'כלול בחיסכון' : 'In savings'}
                        </span>
                    )}
                </div>
                <div className={`flex flex-wrap items-center gap-1.5 text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span>
                        {t('fromAge') || 'מגיל'} <strong className={isAgeShifted ? (isLight ? 'text-amber-700' : 'text-amber-300') : ''}>{source.startAge}</strong>
                    </span>
                    {isAnnuitySource && (
                        <span className="inline-flex items-center gap-0.5" title={language === 'he' ? `שנה גיל תחילת קצבה (מינימום חוקי ${MIN_LEGAL_ANNUITY_AGE}) — המקדם והקצבה מתעדכנים אקטוארית אוטומטית` : `Adjust annuity start age (legal min ${MIN_LEGAL_ANNUITY_AGE}) — coefficient & annuity update actuarially`}>
                            <button
                                type="button"
                                disabled={!Number.isFinite(numericStartAge) || numericStartAge <= MIN_LEGAL_ANNUITY_AGE}
                                onClick={(e) => { e.stopPropagation(); handleStepStartAge(numericStartAge - 1); }}
                                aria-label={language === 'he' ? 'הקדם בשנה' : 'Earlier by 1 year'}
                                className={`p-0.5 rounded border transition-colors ${!Number.isFinite(numericStartAge) || numericStartAge <= MIN_LEGAL_ANNUITY_AGE
                                    ? (isLight ? 'border-slate-200 text-slate-300 cursor-not-allowed' : 'border-white/10 text-gray-600 cursor-not-allowed')
                                    : (isLight ? 'border-slate-300 bg-white text-slate-700 hover:bg-indigo-50 hover:border-indigo-300' : 'border-white/15 bg-white/5 text-gray-200 hover:bg-indigo-500/20 hover:border-indigo-400/40')}`}
                            >
                                <Minus size={10} />
                            </button>
                            <button
                                type="button"
                                disabled={!Number.isFinite(numericStartAge) || numericStartAge >= MAX_ANNUITY_AGE}
                                onClick={(e) => { e.stopPropagation(); handleStepStartAge(numericStartAge + 1); }}
                                aria-label={language === 'he' ? 'דחה בשנה' : 'Later by 1 year'}
                                className={`p-0.5 rounded border transition-colors ${!Number.isFinite(numericStartAge) || numericStartAge >= MAX_ANNUITY_AGE
                                    ? (isLight ? 'border-slate-200 text-slate-300 cursor-not-allowed' : 'border-white/10 text-gray-600 cursor-not-allowed')
                                    : (isLight ? 'border-slate-300 bg-white text-slate-700 hover:bg-indigo-50 hover:border-indigo-300' : 'border-white/15 bg-white/5 text-gray-200 hover:bg-indigo-500/20 hover:border-indigo-400/40')}`}
                            >
                                <Plus size={10} />
                            </button>
                            {isAgeShifted && (
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); handleStepStartAge(baseAnchorAge, 1); }}
                                    title={language === 'he' ? `החזר לגיל הבסיס (${baseAnchorAge})` : `Reset to base age (${baseAnchorAge})`}
                                    className={`ms-0.5 inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[10px] transition-colors ${isLight ? 'bg-amber-100 text-amber-800 hover:bg-amber-200' : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'}`}
                                >
                                    <RotateCcw size={9} />
                                    <span>{baseAnchorAge}</span>
                                </button>
                            )}
                        </span>
                    )}
                    {isClaimedEarly && (
                        <span className="inline-flex items-center gap-0.5" title={language === 'he' ? 'אחוז מהמקור שמתחיל מוקדם (היתרה ממשיכה לצבור עד גיל הבסיס)' : 'Percentage claimed early (remainder keeps compounding to base age)'}>
                            {[25, 50, 75, 100].map((pct) => {
                                const active = earlyClaimPct === pct;
                                return (
                                    <button
                                        key={pct}
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); handleStepStartAge(numericStartAge, pct / 100); }}
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${active
                                            ? (isLight ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-500 text-white border-indigo-400')
                                            : (isLight ? 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50' : 'bg-white/5 text-gray-300 border-white/10 hover:bg-white/15')}`}
                                    >
                                        {pct}%
                                    </button>
                                );
                            })}
                        </span>
                    )}
                    {source.endAge && <span>{t('toAge') || 'עד'} {source.endAge}</span>}
                </div>
            </div>
            <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                {source.currentAsset && (
                    <button onClick={() => onOpenStats(source)} className={`p-1 rounded ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-400'}`} title={language === 'he' ? 'סטטיסטיקה' : 'Statistics'}>
                        <BarChart3 size={12} />
                    </button>
                )}
                {source.isEditable !== false && (
                    <>
                        <button onClick={() => source.currentAsset || source.calculated ? onEditCalculated(source) : setIsEditing(true)} className={`p-1 rounded ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-400'}`}>
                            <Edit3 size={12} />
                        </button>
                        <button onClick={() => onDelete(source.id)} className={`p-1 rounded ${isLight ? 'hover:bg-red-100 text-red-500' : 'hover:bg-red-500/20 text-red-400'}`}>
                            <Trash2 size={12} />
                        </button>
                    </>
                )}
            </div>
            {onSyncFromMasleka && source.type !== 'nationalInsurance' && (() => {
                const isSyncedWithMasleka = (() => {
                    if (!matchedMaslekaItem || !source.currentAsset) return false;
                    const curBal = Math.round(parseFloat(source.currentAsset.balance) || 0);
                    const maslekaBal = Math.round(matchedMaslekaItem.currentBalance || 0);
                    if (Math.abs(curBal - maslekaBal) > 1) return false;

                    const isPension = source.type === 'pension';
                    if (isPension && matchedMaslekaItem.projectedNoContribAnnuity > 0) {
                        const expectedCoeff = Math.round(matchedMaslekaItem.projectedNoContribBalance / matchedMaslekaItem.projectedNoContribAnnuity);
                        const curCoeff = Math.round(parseFloat(source.currentAsset.coefficient) || 0);
                        if (curCoeff !== expectedCoeff) return false;
                    }

                    if (matchedMaslekaItem.impliedNoDepositRate != null) {
                        const expectedRate = Math.round(matchedMaslekaItem.impliedNoDepositRate * 10) / 10;
                        const curRate = parseFloat(source.currentAsset.returnRate);
                        if (!Number.isFinite(curRate) || Math.abs(curRate - expectedRate) >= 0.05) return false;
                    }

                    return true;
                })();
                const isDisabled = isSyncedWithMasleka && !isMaslekaUpdated;

                return (
                    <button
                        type="button"
                        disabled={isDisabled}
                        onClick={() => onSyncFromMasleka(source)}
                        className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium tabular-nums transition-colors ${isMaslekaUpdated
                            ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/25 text-emerald-300')
                            : isDisabled
                                ? (isLight ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-70' : 'bg-white/5 text-gray-500 border border-white/10 cursor-not-allowed opacity-70')
                                : (isLight ? 'bg-cyan-50 text-cyan-700 border border-cyan-200 hover:bg-cyan-100' : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 hover:bg-cyan-500/25')
                            }`}
                        title={isDisabled
                            ? (language === 'he'
                                ? `תואם לנתוני המסלקה (${matchedMaslekaItem.nameHe}) — אין הבדל לעדכן`
                                : `Matches Masleka (${matchedMaslekaItem.nameEn}) — already up to date`)
                            : matchedMaslekaItem
                                ? (language === 'he'
                                    ? `מסלקה (${matchedMaslekaItem.nameHe}): ${formatCurrency(matchedMaslekaItem.currentBalance)} — לחץ לעדכון`
                                    : `Masleka (${matchedMaslekaItem.nameEn}): ${formatCurrency(matchedMaslekaItem.currentBalance)} — click to update`)
                                : (language === 'he' ? 'עדכן מקור זה מנתוני המסלקה' : 'Update this source from Masleka')}
                    >
                        {isMaslekaUpdated || isDisabled ? <Check size={11} /> : <ArrowDownToLine size={11} />}
                        <span>
                            {isMaslekaUpdated
                                ? (language === 'he' ? 'עודכן' : 'Updated')
                                : matchedMaslekaItem
                                    ? `${language === 'he' ? 'מסלקה' : 'Masleka'}: ${formatCurrency(matchedMaslekaItem.currentBalance)}`
                                    : (language === 'he' ? 'מסלקה' : 'Masleka')}
                        </span>
                    </button>
                );
            })()}
            <div className={`shrink-0 text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {formatCurrency(shownSource.amount)}
                <span className="text-[10px] font-normal ms-1 opacity-60">
                    {source.isTaxable !== false ? (language === 'he' ? '(ברוטו)' : '(Gross)') : ''}
                </span>
            </div>
            <button
                onClick={() => projectedSource && setIsExpanded(prev => !prev)}
                disabled={!projectedSource}
                title={language === 'he' ? 'פרטי מקור' : 'Source details'}
                className={`p-1 rounded ${projectedSource ? (isLight ? 'text-slate-500 hover:bg-slate-200' : 'text-gray-400 hover:bg-white/10') : 'text-transparent cursor-default'}`}
            >
                {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
        </div>
        {isExpanded && projectedSource && (
            <div className={`mx-2 mb-2 grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md p-2 text-[11px] ${isLight ? 'bg-white border border-slate-200 text-slate-600' : 'bg-black/20 border border-white/10 text-gray-300'}`}>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'סכום נוכחי' : 'Current'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(projectedSource.currentAsset.balance)}</div>
                </div>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'נכון לתאריך' : 'As of'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrentAssetDate(projectedSource.currentAsset.asOfDate, language) || '—'}</div>
                </div>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final, no deposits'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(projectedSource.projectedBalance || 0)}</div>
                </div>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'ריבית' : 'Return'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{projectedSource.appliedReturnRate ?? 0}%</div>
                </div>
                {(projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient) && (
                    <div>
                        <div className="opacity-70">{language === 'he' ? 'מקדם' : 'Coefficient'}</div>
                        <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient}</div>
                    </div>
                )}
                {projectedSource.amount > 0 && !projectedSource.isLumpSum && (
                    <div>
                        <div className="opacity-70">{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</div>
                        <div className={`font-semibold ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatCurrency(projectedSource.amount)}</div>
                    </div>
                )}
                {source.isEditable !== false && (
                    <label className={`col-span-2 sm:col-span-4 flex items-center gap-2 pt-1.5 mt-0.5 border-t cursor-pointer select-none ${isLight ? 'border-slate-200 text-slate-700' : 'border-white/10 text-gray-300'}`}>
                        <input
                            type="checkbox"
                            checked={Boolean(source.includedInSavings)}
                            onChange={(e) => onUpdate(source.id, { includedInSavings: e.target.checked })}
                            className="rounded border-slate-400 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span>
                            {language === 'he'
                                ? 'כלול כבר בחיסכון (לא ייספר שוב כקצבה או כסכום חד-פעמי)'
                                : 'Already included in savings (not counted again as a pension or a lump sum)'}
                        </span>
                    </label>
                )}
            </div>
        )}
        {source.deferredClaim?.amount > 0 && (() => {
            const def = shownSource.deferredClaim;
            const defAge = parseFloat(def.startAge);
            const defPct = Math.round((def.fraction || 0) * 100);
            const minDefAge = Math.max(MIN_LEGAL_ANNUITY_AGE, (Number.isFinite(numericStartAge) ? numericStartAge : MIN_LEGAL_ANNUITY_AGE) + 1);
            const isDefShifted = Number.isFinite(baseAnchorAge) && Number.isFinite(defAge) && Math.round(defAge) !== Math.round(baseAnchorAge);
            return (
                <div className={`ms-5 ps-2.5 pe-2 py-2 flex items-center gap-2 rounded-lg border-s-2 ${isLight ? 'border-indigo-400 bg-indigo-50/40' : 'border-indigo-400/60 bg-indigo-500/[0.06]'}`}>
                    <div className={`p-1.5 rounded ${isLight ? 'bg-indigo-100 text-indigo-600' : 'bg-indigo-500/20 text-indigo-300'}`}>
                        <Icon size={13} />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex min-w-0 items-center gap-1">
                            <span className={`min-w-0 truncate text-xs font-medium ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                                {displayName}
                            </span>
                            <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/25 text-indigo-200'}`}>
                                {language === 'he' ? `${defPct}% יתרה` : `${defPct}% remaining`}
                            </span>
                            {def.coefficient && (
                                <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-slate-200/80 text-slate-700' : 'bg-white/10 text-gray-300'}`}>
                                    {language === 'he' ? 'מקדם' : 'Coef.'} {def.coefficient}
                                </span>
                            )}
                        </div>
                        <div className={`flex flex-wrap items-center gap-1.5 text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span>
                                {t('fromAge') || 'מגיל'} <strong className={isDefShifted ? (isLight ? 'text-indigo-700' : 'text-indigo-300') : ''}>{def.startAge}</strong>
                            </span>
                            <span className="inline-flex items-center gap-0.5" title={language === 'he' ? 'שנה את גיל המשיכה של החלק שנותר — המקדם מתעדכן אקטוארית אוטומטית' : 'Adjust start age of the remaining slice — coefficient updates actuarially'}>
                                <button
                                    type="button"
                                    disabled={!Number.isFinite(defAge) || defAge <= minDefAge}
                                    onClick={(e) => { e.stopPropagation(); handleStepStartAge(numericStartAge, earlyClaimPct / 100, defAge - 1); }}
                                    aria-label={language === 'he' ? 'הקדם יתרה בשנה' : 'Earlier remaining by 1 year'}
                                    className={`p-0.5 rounded border transition-colors ${!Number.isFinite(defAge) || defAge <= minDefAge
                                        ? (isLight ? 'border-slate-200 text-slate-300 cursor-not-allowed' : 'border-white/10 text-gray-600 cursor-not-allowed')
                                        : (isLight ? 'border-slate-300 bg-white text-slate-700 hover:bg-indigo-50 hover:border-indigo-300' : 'border-white/15 bg-white/5 text-gray-200 hover:bg-indigo-500/20 hover:border-indigo-400/40')}`}
                                >
                                    <Minus size={10} />
                                </button>
                                <button
                                    type="button"
                                    disabled={!Number.isFinite(defAge) || defAge >= MAX_ANNUITY_AGE}
                                    onClick={(e) => { e.stopPropagation(); handleStepStartAge(numericStartAge, earlyClaimPct / 100, defAge + 1); }}
                                    aria-label={language === 'he' ? 'דחה יתרה בשנה' : 'Later remaining by 1 year'}
                                    className={`p-0.5 rounded border transition-colors ${!Number.isFinite(defAge) || defAge >= MAX_ANNUITY_AGE
                                        ? (isLight ? 'border-slate-200 text-slate-300 cursor-not-allowed' : 'border-white/10 text-gray-600 cursor-not-allowed')
                                        : (isLight ? 'border-slate-300 bg-white text-slate-700 hover:bg-indigo-50 hover:border-indigo-300' : 'border-white/15 bg-white/5 text-gray-200 hover:bg-indigo-500/20 hover:border-indigo-400/40')}`}
                                >
                                    <Plus size={10} />
                                </button>
                                {isDefShifted && (
                                    <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); handleStepStartAge(numericStartAge, earlyClaimPct / 100, baseAnchorAge); }}
                                        title={language === 'he' ? `החזר לגיל הבסיס (${baseAnchorAge})` : `Reset to base age (${baseAnchorAge})`}
                                        className={`ms-0.5 inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[10px] transition-colors ${isLight ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-200' : 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30'}`}
                                    >
                                        <RotateCcw size={9} />
                                        <span>{baseAnchorAge}</span>
                                    </button>
                                )}
                            </span>
                        </div>
                    </div>
                    <div className={`shrink-0 text-sm font-bold ${isLight ? 'text-indigo-900' : 'text-indigo-200'}`}>
                        {formatCurrency(def.amount)}
                        <span className="text-[10px] font-normal ms-1 opacity-60">
                            {source.isTaxable !== false ? (language === 'he' ? '(ברוטו)' : '(Gross)') : ''}
                        </span>
                    </div>
                    <span className="p-1 w-[21px]" aria-hidden="true" />
                </div>
            );
        })()}
        </>
    );
}
