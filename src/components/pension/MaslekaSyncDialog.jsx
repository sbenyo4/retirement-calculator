import { createPortal } from 'react-dom';
import { X, Check, ArrowDownToLine } from 'lucide-react';
import { CustomSelect } from '../common/CustomSelect';
import { formatPercentValue } from './pensionSourceUtils';
import { formatMaslekaCurrency } from './maslekaDisplayUtils';

export function MaslekaSyncDialog({
    maslekaSelectableItems, maslekaApplyTarget, setMaslekaApplyTarget, language, isLight,
    confirmMaslekaApplySingle,
}) {
    const selectedItem = maslekaSelectableItems.find(i => i.key === maslekaApplyTarget.selectedItemKey) || maslekaSelectableItems[0];
    const targetSource = maslekaApplyTarget.source;
    return createPortal(
    <div
        className="fixed inset-0 z-[150000] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-in fade-in duration-150"
        onClick={() => setMaslekaApplyTarget(null)}
    >
        <div
            role="dialog"
            aria-modal="true"
            dir={language === 'he' ? 'rtl' : 'ltr'}
            onClick={e => e.stopPropagation()}
            className={`relative w-full max-w-md rounded-2xl shadow-2xl overflow-visible ${isLight ? 'bg-white ring-1 ring-slate-200 text-slate-900' : 'bg-slate-900 ring-1 ring-white/15 text-white'}`}
        >
            <div className={`flex items-center justify-between gap-2 px-5 py-3.5 rounded-t-2xl border-b ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                <div className="flex items-center gap-2 min-w-0">
                    <div className={`p-1.5 rounded-lg ${isLight ? 'bg-cyan-100 text-cyan-700' : 'bg-cyan-500/20 text-cyan-300'}`}>
                        <ArrowDownToLine size={16} />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-sm font-bold truncate">
                            {language === 'he' ? 'עדכון מקור מהמסלקה' : 'Update source from Masleka'}
                        </h3>
                        <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {language === 'he' ? targetSource.name : (targetSource.nameEn || targetSource.name)}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => setMaslekaApplyTarget(null)}
                    className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-gray-400'}`}
                >
                    <X size={16} />
                </button>
            </div>

            <div className="p-5 space-y-4">
                <div className="space-y-1.5">
                    <label className={`block text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {language === 'he' ? 'בחר קטגוריה או מוצר מהמסלקה:' : 'Select Masleka category or product:'}
                    </label>
                    <CustomSelect
                        value={selectedItem?.key || ''}
                        onChange={(val) => setMaslekaApplyTarget(prev => prev ? { ...prev, selectedItemKey: val } : null)}
                        options={maslekaSelectableItems.map(item => ({
                            value: item.key,
                            label: `${item.isCategory ? (language === 'he' ? '[קטגוריה] ' : '[Category] ') : ''}${language === 'he' ? item.nameHe : item.nameEn} — ${formatMaslekaCurrency(item.currentBalance, language)}`
                        }))}
                    />
                </div>

                {selectedItem && (
                    <div className={`rounded-xl p-3 border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <div className="text-xs font-bold mb-1.5">
                            {language === 'he' ? 'נתונים שיעודכנו:' : 'Values to apply:'}
                        </div>
                        <div className={`flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                            <span>
                                {language === 'he' ? 'יתרה נוכחית' : 'Current balance'}:{' '}
                                <span className="font-bold">{formatMaslekaCurrency(selectedItem.currentBalance, language)}</span>
                            </span>
                            {selectedItem.impliedNoDepositRate != null && (
                                <span>
                                    {language === 'he' ? 'ריבית משתמעת' : 'Implied rate'}:{' '}
                                    <span className="font-semibold">{formatPercentValue(selectedItem.impliedNoDepositRate)}</span>
                                </span>
                            )}
                        </div>
                    </div>
                )}
            </div>

            <div className={`flex justify-end gap-2 px-5 py-3.5 rounded-b-2xl border-t ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                <button
                    type="button"
                    onClick={() => setMaslekaApplyTarget(null)}
                    className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors ${isLight ? 'bg-slate-200 text-slate-700 hover:bg-slate-300' : 'bg-white/10 text-gray-200 hover:bg-white/20'}`}
                >
                    {language === 'he' ? 'ביטול' : 'Cancel'}
                </button>
                <button
                    type="button"
                    onClick={confirmMaslekaApplySingle}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-colors flex items-center gap-1.5"
                >
                    <Check size={14} />
                    {language === 'he' ? 'אשר ועדכן' : 'Confirm & Update'}
                </button>
            </div>
        </div>
    </div>,
    document.body
    );
}
