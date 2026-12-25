import React, { useMemo, useState } from 'react';
import { SensitivityRangeButton, SensitivityHeatmapButton, InflationButton } from '../ResultsToolbarButtons';
import { PensionIncomeButton } from '../PensionIncomeButton';
import { CalendarRange, GripVertical } from 'lucide-react';
import { ProfileDifferences } from './ProfileDifferences';
import { Assumptions } from './Assumptions';
import { computeAge67ComparisonMetrics } from '../../utils/totalBalances';

export function ComparisonTable({
    selectedProfileIds, orderedSelections, setOrderedSelections, setSelectedProfileIds,
    setShowInterestSensitivity, setShowIncomeSensitivity, setShowAgeSensitivity, orderedColumns, isLight, t,
    aiResults, setShowSensitivityModal, setShowHeatmapModal, setShowInflationModal, setShowPensionModal,
    setShowAgeHorizonModal, onCompareJourneys, language, showInterestSensitivity, showIncomeSensitivity, showAgeSensitivity,
    profiles, inputs, sensitivityResults, fiscalParametersUpdatedAt, formatCurrency,
}) {
    // Toggle function that maintains order AND syncs selectedProfileIds for profiles
    const toggleSelection = (type) => {
        const isProfileType = type.startsWith('profile_');
        const profileId = isProfileType ? type.replace('profile_', '') : null;
        const isCurrentlySelected = isProfileType
            ? selectedProfileIds.includes(profileId)
            : orderedSelections.includes(type);

        // Update orderedSelections
        if (isCurrentlySelected) {
            setOrderedSelections(prev => prev.filter(t => t !== type));
        } else {
            setOrderedSelections(prev => [...prev, type]);
        }

        // Sync selectedProfileIds for profiles (outside the setState callback)
        if (isProfileType) {
            if (isCurrentlySelected) {
                setSelectedProfileIds(ids => ids.filter(id => id !== profileId));
            } else {
                setSelectedProfileIds(ids => (ids.includes(profileId) ? ids : [...ids, profileId]));
            }
        }
    };

    // Check if a type is selected
    const isSelected = (type) => orderedSelections.includes(type);

    // Drag a comparison column header onto another to reorder the columns
    const [draggedColumn, setDraggedColumn] = useState(null);
    const [dragOverColumn, setDragOverColumn] = useState(null);
    const columnToken = (col) => (col.type === 'profile' ? `profile_${col.id}` : col.type);
    const moveColumn = (fromToken, toToken) => {
        if (!fromToken || !toToken || fromToken === toToken) return;
        setOrderedSelections(prev => {
            const from = prev.indexOf(fromToken);
            const to = prev.indexOf(toToken);
            if (from === -1 || to === -1) return prev;
            const next = [...prev];
            next.splice(from, 1);
            next.splice(to, 0, fromToken);
            return next;
        });
    };

    // Sensitivity toggle handlers (for compare mode)
    const handleInterestToggle = (checked) => {
        setShowInterestSensitivity(checked);
        if (checked) {
            setShowIncomeSensitivity(false);
            setShowAgeSensitivity(false);
        }
    };

    const handleIncomeToggle = (checked) => {
        setShowIncomeSensitivity(checked);
        if (checked) {
            setShowInterestSensitivity(false);
            setShowAgeSensitivity(false);
        }
    };

    const handleAgeToggle = (checked) => {
        setShowAgeSensitivity(checked);
        if (checked) {
            setShowInterestSensitivity(false);
            setShowIncomeSensitivity(false);
        }
    };

    // Precompute age-67 comparison metrics (net monthly pension + liquid savings excluding provident/pension capital)
    const age67ByCol = useMemo(() => {
        return orderedColumns.map((col) => {
            const colInputs = col.profileData ?? inputs;
            return col.data ? computeAge67ComparisonMetrics(colInputs, col.data, 67) : null;
        });
    }, [orderedColumns, inputs]);

    const age67Sensitivity = useMemo(() => {
        if (!sensitivityResults || orderedColumns.length === 0) return null;
        const baseInputs = orderedColumns[0]?.profileData ?? inputs;
        return {
            minus: sensitivityResults.minus ? computeAge67ComparisonMetrics(baseInputs, sensitivityResults.minus, 67) : null,
            plus: sensitivityResults.plus ? computeAge67ComparisonMetrics(baseInputs, sensitivityResults.plus, 67) : null,
        };
    }, [sensitivityResults, orderedColumns, inputs]);

    return (
        <div className={orderedColumns.length > 1 ? "overflow-x-auto" : "overflow-x-hidden"}>
            <div className={`mb-2 p-3 rounded-xl border ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
                <div className="flex flex-col gap-3">
                    {/* Controls Column */}
                    <div className="flex flex-col gap-2 w-full">
                        {/* Basic Scenarios */}
                        <div className="flex flex-wrap items-center gap-2">
                            <span className={`${isLight ? 'text-slate-500' : 'text-gray-400'} text-xs font-medium uppercase tracking-wider whitespace-nowrap`}>{t('basicScenarios')}</span>

                            <button
                                onClick={() => toggleSelection('math')}
                                className={`px-2 py-1.5 rounded-lg text-xs transition-colors border ${isSelected('math')
                                    ? 'bg-blue-600 border-blue-500 text-white'
                                    : (isLight ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-white/5 border-white/20 text-gray-300 hover:bg-white/10')
                                    }`}
                            >
                                {t('mathematical')}
                            </button>
                            <button
                                onClick={() => toggleSelection('sim')}
                                className={`px-2 py-1.5 rounded-lg text-xs transition-colors border ${isSelected('sim')
                                    ? 'bg-pink-600 border-pink-500 text-white'
                                    : (isLight ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-white/5 border-white/20 text-gray-300 hover:bg-white/10')
                                    }`}
                            >
                                {t('simulations')}
                            </button>
                            <button
                                onClick={() => toggleSelection('ai')}
                                disabled={!aiResults}
                                className={`px-2 py-1.5 rounded-lg text-xs transition-colors border ${isSelected('ai')
                                    ? 'bg-purple-600 border-purple-500 text-white'
                                    : (isLight ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-white/5 border-white/20 text-gray-300 hover:bg-white/10')
                                    } ${!aiResults ? 'opacity-40 cursor-not-allowed' : ''}`}
                            >
                                {t('aiMode')}
                            </button>

                            {/* Sensitivity Icons - Pushed to the end (Left in RTL) */}
                            <div className="flex gap-1 ms-auto">
                                <SensitivityRangeButton
                                    onClick={() => setShowSensitivityModal(true)}
                                    t={t}
                                />
                                <SensitivityHeatmapButton
                                    onClick={() => setShowHeatmapModal(true)}
                                    t={t}
                                />
                                <InflationButton
                                    onClick={() => setShowInflationModal(true)}
                                    t={t}
                                />
                                <PensionIncomeButton
                                    onClick={() => setShowPensionModal(true)}
                                    t={t}
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowAgeHorizonModal(true)}
                                    title={language === 'he' ? 'יתרה והכנסה בכל גיל (עד 100)' : 'Balance & income by age (to 100)'}
                                    className={`p-2 rounded-lg transition-all flex items-center gap-1.5 text-xs font-medium ${isLight
                                        ? 'bg-white border border-slate-200 text-slate-700 hover:bg-cyan-50 hover:border-cyan-300 hover:text-cyan-700 shadow-sm'
                                        : 'bg-cyan-600/20 border border-cyan-500/30 text-cyan-300 hover:bg-cyan-600/40 hover:text-cyan-200'}`}
                                >
                                    <CalendarRange size={14} />
                                    <span className="hidden sm:inline">{language === 'he' ? 'לפי גיל' : 'By Age'}</span>
                                </button>
                            </div>
                        </div>

                        {/* Sensitivity Toggles - Disabled if AI is first in comparison */}
                        {orderedSelections[0] !== 'ai' && (
                            <div className="flex flex-wrap gap-x-4 gap-y-2 mt-1">
                                <label className="flex items-center gap-2 cursor-pointer group">
                                    <div className="relative">
                                        <input
                                            type="checkbox"
                                            className="sr-only peer"
                                            checked={showInterestSensitivity}
                                            onChange={(e) => handleInterestToggle(e.target.checked)}
                                        />
                                        <div className={`w-9 h-5 ${isLight ? 'bg-slate-200' : 'bg-white/10'} peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600`}></div>
                                    </div>
                                    <span className={`text-xs ${isLight ? 'text-slate-700 group-hover:text-slate-900' : 'text-gray-400 group-hover:text-gray-200'} transition-colors whitespace-nowrap`}>
                                        {t('interestSensitivity')}
                                    </span>
                                </label>

                                {/* Income Sensitivity Toggle */}
                                <label className="flex items-center gap-2 cursor-pointer group">
                                    <div className="relative">
                                        <input
                                            type="checkbox"
                                            className="sr-only peer"
                                            checked={showIncomeSensitivity}
                                            onChange={(e) => handleIncomeToggle(e.target.checked)}
                                        />
                                        <div className={`w-9 h-5 ${isLight ? 'bg-slate-200' : 'bg-white/10'} peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600`}></div>
                                    </div>
                                    <span className={`text-xs ${isLight ? 'text-slate-700 group-hover:text-slate-900' : 'text-gray-400 group-hover:text-gray-200'} transition-colors whitespace-nowrap`}>
                                        {t('incomeSensitivity')}
                                    </span>
                                </label>

                                {/* Age Sensitivity Toggle */}
                                <label className="flex items-center gap-2 cursor-pointer group">
                                    <div className="relative">
                                        <input
                                            type="checkbox"
                                            className="sr-only peer"
                                            checked={showAgeSensitivity}
                                            onChange={(e) => handleAgeToggle(e.target.checked)}
                                        />
                                        <div className={`w-9 h-5 ${isLight ? 'bg-slate-200' : 'bg-white/10'} peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600`}></div>
                                    </div>
                                    <span className={`text-xs ${isLight ? 'text-slate-700 group-hover:text-slate-900' : 'text-gray-400 group-hover:text-gray-200'} transition-colors whitespace-nowrap`}>
                                        {t('ageSensitivity')}
                                    </span>
                                </label>
                            </div>
                        )}
                    </div>

                    {/* Horizontal Divider */}
                    <div className={`border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`} />

                    {/* Saved Profiles */}
                    <div className="w-full">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className={`${isLight ? 'text-slate-500' : 'text-gray-400'} text-xs font-medium uppercase tracking-wider`}>{t('selectProfiles')}</span>
                            <div className="flex flex-wrap gap-1">
                                {profiles && profiles.map(profile => (
                                    <button
                                        key={profile.id}
                                        onClick={() => toggleSelection(`profile_${profile.id}`)}
                                        title={profile.name}
                                        className={`px-2 py-1 rounded text-xs transition-colors border max-w-[150px] truncate ${isSelected(`profile_${profile.id}`)
                                            ? 'bg-emerald-600 border-emerald-500 text-white'
                                            : (isLight ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-white/5 border-white/20 text-gray-300 hover:bg-white/10')
                                            }`}
                                    >
                                        {profile.name}
                                    </button>
                                ))}
                                {(!profiles || profiles.length === 0) && (
                                    <span className={`${isLight ? 'text-slate-400' : 'text-gray-500'} text-xs italic`}>{t('noSavedProfiles')}</span>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <ProfileDifferences columns={orderedColumns} inputs={inputs} language={language} t={t} light={isLight} onCompareJourneys={onCompareJourneys} />
            <table className={`w-full border-collapse ${language === 'he' ? 'text-right' : 'text-left'}`}>
                <thead>
                    <tr>
                        <th className={`p-2 text-sm font-semibold border-b ${isLight ? 'text-slate-600 border-slate-200' : 'text-gray-400 border-white/10'}`}>{t('metric')}</th>
                        {orderedColumns.map((col, i) => (
                            <React.Fragment key={col.type === 'profile' ? col.id : col.type}>
                                {/* Sensitivity -1 (Only for first column and if canShowMinus) */}
                                {i === 0 && sensitivityResults && sensitivityResults.canShowMinus && sensitivityResults.minus && (
                                    <th className="p-2 text-sm font-semibold border-b border-white/10 bg-white/5 rounded-t-lg opacity-70" style={{ color: sensitivityResults.color }}>
                                        {sensitivityResults.minusLabel}
                                    </th>
                                )}

                                {/* Column Header */}
                                <th
                                    draggable={orderedColumns.length > 1}
                                    onDragStart={(e) => {
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData('text/plain', columnToken(col));
                                        setDraggedColumn(columnToken(col));
                                    }}
                                    onDragOver={(e) => {
                                        if (!draggedColumn) return;
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = 'move';
                                        if (dragOverColumn !== columnToken(col)) setDragOverColumn(columnToken(col));
                                    }}
                                    onDragLeave={() => setDragOverColumn(prev => (prev === columnToken(col) ? null : prev))}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        moveColumn(draggedColumn, columnToken(col));
                                        setDraggedColumn(null);
                                        setDragOverColumn(null);
                                    }}
                                    onDragEnd={() => { setDraggedColumn(null); setDragOverColumn(null); }}
                                    title={orderedColumns.length > 1 ? (language === 'he' ? 'גרור כדי לשנות את סדר העמודות' : 'Drag to reorder columns') : undefined}
                                    className={`p-2 text-sm font-semibold border-b ${isLight ? 'border-slate-200' : 'border-white/10'} ${col.bgClass} rounded-t-lg ${orderedColumns.length > 1 ? 'cursor-grab active:cursor-grabbing select-none' : ''} ${draggedColumn === columnToken(col) ? 'opacity-40' : ''} ${dragOverColumn === columnToken(col) && draggedColumn !== columnToken(col) ? (isLight ? 'ring-2 ring-inset ring-blue-400' : 'ring-2 ring-inset ring-blue-400/70') : ''}`}
                                    style={{ color: col.color }}
                                >
                                    <span className="inline-flex items-center gap-1">
                                        {orderedColumns.length > 1 && <GripVertical size={12} className="opacity-40 shrink-0" />}
                                        {col.name}
                                        <Assumptions inputs={col.profileData ?? inputs} result={col.data} language={language}
                                            light={isLight} name={col.name} ai={col.type === 'ai'} fiscalUpdatedAt={fiscalParametersUpdatedAt} />
                                    </span>
                                </th>

                                {/* Sensitivity +1% (Only for first column) */}
                                {i === 0 && sensitivityResults && (
                                    <th className="p-2 text-sm font-semibold border-b border-white/10 bg-white/5 rounded-t-lg opacity-70" style={{ color: sensitivityResults.color }}>
                                        {sensitivityResults.plusLabel}
                                    </th>
                                )}
                            </React.Fragment>
                        ))}
                    </tr>
                </thead>
                <tbody className={`divide-y ${isLight ? 'divide-slate-200' : 'divide-white/5'}`}>
                    {[
                        { label: t('balanceAtRetirement'), key: 'balanceAtRetirement' },
                        { label: t('requiredCapital'), key: 'requiredCapitalAtRetirement' },
                        { label: t('surplus') + '/' + t('deficit'), key: 'surplus' },
                        { label: t('neededToday'), key: 'pvOfDeficit', highlightColor: 'orange' },
                        { label: t('balanceAtEnd'), key: 'balanceAtEnd', highlightColor: 'emerald' },
                        {
                            label: language === 'he' ? 'קצבה נטו בגיל סיום (פרישה)' : 'Net Pension at End Age',
                            key: 'pensionNetAtEnd',
                            highlightColor: 'indigo',
                            isAge67: true,
                            showEndAgeTag: true,
                            suffix: language === 'he' ? '/ח׳' : '/mo',
                        },
                        {
                            label: language === 'he' ? 'קצבה נטו בגיל 67' : 'Net Pension at 67',
                            key: 'pensionNetAt67',
                            highlightColor: 'indigo',
                            isAge67: true,
                            suffix: language === 'he' ? '/ח׳' : '/mo',
                        },
                        {
                            label: language === 'he' ? 'חיסכון כולל בגיל 67 (ללא גמל/פנסיה)' : 'Liquid Savings at 67 (excl. pension)',
                            key: 'savingsAt67',
                            highlightColor: 'emerald',
                            isAge67: true,
                        },
                        { label: t('capitalPreservation'), key: 'requiredCapitalForPerpetuity', highlightColor: 'cyan' },
                        { label: t('neededToday'), key: 'pvOfCapitalPreservation', highlightColor: 'orange' },
                    ].map((row, idx) => {
                        const getRowStyles = (color) => {
                            if (color === 'orange') return { bg: isLight ? 'bg-orange-50' : 'bg-orange-500/10', text: isLight ? 'text-orange-700 font-bold' : 'text-orange-300 font-bold' };
                            if (color === 'emerald') return { bg: isLight ? 'bg-emerald-50' : 'bg-emerald-500/10', text: isLight ? 'text-emerald-700 font-bold' : 'text-emerald-300 font-bold' };
                            if (color === 'indigo') return { bg: isLight ? 'bg-indigo-50' : 'bg-indigo-500/10', text: isLight ? 'text-indigo-700 font-bold' : 'text-indigo-300 font-bold' };
                            if (color === 'cyan') return { bg: isLight ? 'bg-cyan-50' : 'bg-cyan-500/10', text: isLight ? 'text-cyan-700 font-bold' : 'text-cyan-300 font-bold' };
                            // Zebra striping for light mode
                            const zebraBg = isLight ? (idx % 2 === 0 ? 'bg-white hover:bg-slate-50' : 'bg-slate-50 hover:bg-slate-100') : 'hover:bg-white/5';
                            return { bg: zebraBg, text: isLight ? 'text-slate-700' : 'text-gray-300' };
                        };
                        const styles = getRowStyles(row.highlightColor);
                        const valueTextClass = row.highlightColor ? styles.text : (isLight ? 'text-slate-900' : 'text-white');
                        const renderVal = (val, ageTag = null) => {
                            if (val == null) return '-';
                            return (
                                <>
                                    {`${formatCurrency(val)}${row.suffix || ''}`}
                                    {row.showEndAgeTag && Number.isFinite(ageTag) && (
                                        <span className="text-[11px] font-normal opacity-70 ms-1.5" dir={language === 'he' ? 'rtl' : 'ltr'}>
                                            ({language === 'he' ? `גיל ${ageTag}` : `age ${ageTag}`})
                                        </span>
                                    )}
                                </>
                            );
                        };

                        return (
                            <tr key={idx} className={`transition-colors ${styles.bg}`}>
                                <td className={`p-2 text-sm ${styles.text}`}>{row.label}</td>

                                {orderedColumns.map((col, i) => {
                                    const minusVal = row.isAge67 ? age67Sensitivity?.minus?.[row.key] : sensitivityResults?.minus?.[row.key];
                                    const colVal = row.isAge67 ? age67ByCol[i]?.[row.key] : col.data?.[row.key];
                                    const colEndAge = age67ByCol[i]?.endAge;
                                    const plusVal = row.isAge67 ? age67Sensitivity?.plus?.[row.key] : sensitivityResults?.plus?.[row.key];
                                    return (
                                    <React.Fragment key={col.type === 'profile' ? col.id : col.type}>
                                        {/* Sensitivity -1 (Only for first column and if canShowMinus) */}
                                        {i === 0 && sensitivityResults && sensitivityResults.canShowMinus && sensitivityResults.minus && (
                                            <td className={`p-2 text-sm font-medium ${row.key === 'surplus' ? (minusVal >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-red-600' : 'text-red-400')) : valueTextClass} bg-white/5 opacity-70`} dir="ltr">
                                                {renderVal(minusVal, age67Sensitivity?.minus?.endAge)}
                                            </td>
                                        )}

                                        {/* Column Data */}
                                        <td className={`p-2 text-sm font-medium ${row.key === 'surplus' && col.data ? (colVal >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-red-600' : 'text-red-400')) : valueTextClass} ${col.bgClass}`} dir="ltr">
                                            {col.data ? (
                                                renderVal(colVal, colEndAge)
                                            ) : (
                                                <span className="opacity-70">{col.pending ? '...' : '-'}</span>
                                            )}
                                        </td>

                                        {/* Sensitivity +1% (Only for first column) */}
                                        {i === 0 && sensitivityResults && (
                                            <td className={`p-2 text-sm font-medium ${row.key === 'surplus' ? (plusVal >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-red-600' : 'text-red-400')) : valueTextClass} bg-white/5 opacity-70`} dir="ltr">
                                                {renderVal(plusVal, age67Sensitivity?.plus?.endAge)}
                                            </td>
                                        )}
                                    </React.Fragment>
                                    );
                                })}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
