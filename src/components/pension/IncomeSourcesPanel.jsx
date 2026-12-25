import { Wallet, Plus, ArrowDownToLine, BarChart3, Undo2, Redo2 } from 'lucide-react';
import { IncomeSourceRow } from './IncomeSourceRow';
import { CurrentAssetForm } from './CurrentAssetForm';

export function IncomeSourcesPanel({
    retirementEndAge, setIncomeSourcesTracked, isLight, t, incomeSources, undoSources, canUndoSources,
    redoSources, canRedoSources, maslekaSelectableItems, setShowMaslekaImportAllConfirm, language,
    setSourceStatsSource, sortedIncomeSources, inputs, pensionInterestRate, updateIncomeSource,
    openMaslekaSyncForSource, findMatchedMaslekaItem, maslekaAppliedKey, maslekaDisplaySummary, assetEditor, pensionView,
}) {
    const {
        editCurrentAssetSource, openCurrentAssetForm, currentAssetDraft, currentAssetPreview,
        currentAssetFormRef, currentAssetCanSave, setCurrentAssetDraft, addCalculatedCurrentAsset,
        setCurrentAssetEditBaseline,
    } = assetEditor;

    // Add new income source
    const addIncomeSource = (type = 'other') => {
        const getSourceName = () => {
            switch (type) {
                case 'pension': return { name: 'קצבה', nameEn: 'Annuity' };
                case 'capital': return { name: 'הון נוסף', nameEn: 'Capital Addition' };
                default: return { name: 'קצבה', nameEn: 'Annuity' };
            }
        };
        const names = getSourceName();
        const newSource = {
            id: `income_${Date.now()}`,
            type, // 'pension' acts as general annuity, 'capital' as lump sum
            name: names.name,
            nameEn: names.nameEn,
            amount: 0,
            startAge: retirementEndAge, // Default to pension age
            endAge: null,
            isTaxable: type !== 'capital', // Capital usually not taxed as income
            isLumpSum: type === 'capital', // Mark as lump sum (not monthly)
            enabled: true,
            isEditable: true
        };
        setIncomeSourcesTracked(prev => [...prev, newSource]);
    };

    // Delete income source
    const deleteIncomeSource = (id) => {
        setIncomeSourcesTracked(prev => prev.filter(s => s.id !== id));
    };

    return (
        <div className={`rounded-xl border transition-all duration-300 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
            <div
                className={`flex flex-wrap items-center justify-between gap-3 p-3 border-b ${isLight ? 'border-slate-200' : 'border-white/10'}`}
            >
                <div className="flex min-w-0 items-center gap-2">
                    <div className={`p-1 rounded ${isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}>
                        <Wallet size={14} />
                    </div>
                    <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {t('incomeSources') || 'מקורות הכנסה'}
                    </h3>
                    <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        ({incomeSources.length})
                    </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    <div className="flex gap-1 flex-wrap items-center">
                        <button
                            onClick={undoSources}
                            disabled={!canUndoSources}
                            title="Undo (Ctrl+Z)"
                            className={`p-1.5 rounded transition-colors ${canUndoSources ? (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10') : (isLight ? 'text-slate-300 cursor-not-allowed' : 'text-gray-600 cursor-not-allowed')}`}
                        >
                            <Undo2 size={14} />
                        </button>
                        <button
                            onClick={redoSources}
                            disabled={!canRedoSources}
                            title="Redo (Ctrl+Y)"
                            className={`p-1.5 rounded transition-colors ${canRedoSources ? (isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-gray-300 hover:bg-white/10') : (isLight ? 'text-slate-300 cursor-not-allowed' : 'text-gray-600 cursor-not-allowed')}`}
                        >
                            <Redo2 size={14} />
                        </button>
                        {maslekaSelectableItems.length > 0 && (
                            <button
                                type="button"
                                onClick={() => setShowMaslekaImportAllConfirm(true)}
                                className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors ${isLight ? 'bg-cyan-100 text-cyan-700 hover:bg-cyan-200' : 'bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30'}`}
                                title={language === 'he' ? 'החלף את כל מקורות ההכנסה לפי קובץ המסלקה' : 'Replace all income sources from Masleka file'}
                            >
                                <ArrowDownToLine size={14} />
                                {language === 'he' ? 'עדכן הכל מהמסלקה' : 'Import from Masleka'}
                            </button>
                        )}
                        <button
                            onClick={() => setSourceStatsSource(sortedIncomeSources.find(s => s.currentAsset) || null)}
                            disabled={!sortedIncomeSources.some(s => s.currentAsset)}
                            className={`px-2 py-1.5 rounded text-xs flex items-center gap-1.5 ${sortedIncomeSources.some(s => s.currentAsset)
                                ? (isLight ? 'bg-sky-100 text-sky-700 hover:bg-sky-200' : 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/30')
                                : (isLight ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white/5 text-gray-500 cursor-not-allowed')}`}
                        >
                            <BarChart3 size={14} />
                            {language === 'he' ? 'סטטיסטיקה' : 'Stats'}
                        </button>
                        <button
                            onClick={() => addIncomeSource('pension')}
                            className={`px-3 py-1.5 rounded text-xs flex items-center gap-1.5 ${isLight ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30'}`}
                        >
                            <Plus size={14} />
                            {t('addAnnuity') || 'הוסף קצבה'}
                        </button>
                        <button
                            onClick={() => addIncomeSource('capital')}
                            className={`px-3 py-1.5 rounded text-xs flex items-center gap-1.5 ${isLight ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200' : 'bg-indigo-500/20 text-indigo-400 hover:bg-indigo-500/30'}`}
                        >
                            <Plus size={14} />
                            {t('addCapital') || 'הוסף הון'}
                        </button>
                    </div>
                </div>
            </div>

            <div className="p-2 space-y-1">
                    {sortedIncomeSources.map(source => (
                        <IncomeSourceRow
                            key={source.id}
                            source={source}
                            currentAge={inputs.currentAge}
                            defaultStartAge={retirementEndAge}
                            inflationRate={inputs?.inflationModel === 'real' ? 0 : inputs?.inflationRate}
                            defaultReturnRate={pensionInterestRate}
                            pensionView={pensionView}
                            onUpdate={updateIncomeSource}
                            onEditCalculated={editCurrentAssetSource}
                            onDelete={deleteIncomeSource}
                            onOpenStats={setSourceStatsSource}
                            onSyncFromMasleka={maslekaSelectableItems.length > 0 ? openMaslekaSyncForSource : undefined}
                            matchedMaslekaItem={maslekaSelectableItems.length > 0 ? findMatchedMaslekaItem(source) : null}
                            isMaslekaUpdated={maslekaAppliedKey === source.id}
                            t={t}
                            language={language}
                            isLight={isLight}
                        />
                    ))}
                    <div className={`mt-2 pt-2 space-y-2 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h4 className={`text-xs font-semibold ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                                    {language === 'he' ? 'נתונים קיימים היום' : 'Balances that exist today'}
                                </h4>
                                <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {language === 'he'
                                        ? 'מחושבים בחלון הפנסיה לפי גיל היעד והריבית למעלה.'
                                        : 'Projected inside the pension window using the target age and rate above.'}
                                </p>
                            </div>
                            <div className="flex flex-wrap gap-1">
                                <button onClick={() => openCurrentAssetForm('pension')} className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 ${isLight ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'}`}>
                                    <Plus size={12} />{language === 'he' ? 'פנסיה קיימת' : 'Pension'}
                                </button>
                                <button onClick={() => openCurrentAssetForm('provident')} className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 ${isLight ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200' : 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30'}`}>
                                    <Plus size={12} />{language === 'he' ? 'גמל' : 'Provident'}
                                </button>
                                <button onClick={() => openCurrentAssetForm('severance')} className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 ${isLight ? 'bg-amber-100 text-amber-700 hover:bg-amber-200' : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'}`}>
                                    <Plus size={12} />{language === 'he' ? 'פיצויים' : 'Severance'}
                                </button>
                            </div>
                        </div>
                        {currentAssetDraft && currentAssetPreview && (
                            <div ref={currentAssetFormRef}>
                                <CurrentAssetForm
                                    source={currentAssetDraft}
                                    projectedSource={currentAssetPreview}
                                    currentAge={inputs.currentAge}
                                    defaultReturnRate={pensionInterestRate}
                                    canSave={currentAssetCanSave}
                                    onUpdate={(updates) => setCurrentAssetDraft(prev => ({ ...prev, ...updates }))}
                                    onAdd={addCalculatedCurrentAsset}
                                    onCancel={() => {
                                        setCurrentAssetDraft(null);
                                        setCurrentAssetEditBaseline(null);
                                    }}
                                    maslekaCategories={maslekaDisplaySummary?.categories}
                                    maslekaAsOfDate={maslekaDisplaySummary?.asOfDate}
                                    language={language}
                                    isLight={isLight}
                                />
                            </div>
                        )}
                    </div>
                    {incomeSources.length === 0 && (
                        <div className={`text-center py-4 text-sm ${isLight ? 'text-slate-500' : 'text-gray-500'}`}>
                            {t('noIncomeSources') || 'לא הוגדרו מקורות הכנסה'}
                        </div>
                    )}
                </div>
        </div>
    );
}
