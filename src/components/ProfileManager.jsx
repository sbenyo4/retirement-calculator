import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTheme } from '../contexts/ThemeContext';
import { Save, Trash2, Upload, RotateCcw, Pencil, Check, X, History, FlaskConical } from 'lucide-react';
import { CustomSelect } from './common/CustomSelect';
import { ConfirmDialog } from './common/ConfirmDialog';
import { deepEqual } from '../hooks/useDeepCompare';
import { normalizeInputs } from '../utils/profileUtils';
import { mergeGlobalPensionFields, stripGlobalPensionFields, withFallbackPensionSources } from '../utils/pensionFields';

const ChangePreview = React.lazy(() => import('./ChangePreview'));

export function ProfileManager({ currentInputs, onLoad, t, language, profiles, onSaveProfile, onUpdateProfile, onRenameProfile, onDeleteProfile, onProfileLoad, onActiveProfileChange, lastLoadedProfileId, previewContext, onSaveSingleChange, onApplyChange, defaultPensionSources = null }) {
    const [preview, setPreview] = useState(null);
    const [newProfileName, setNewProfileName] = useState('');
    const [selectedProfileId, setSelectedProfileId] = useState('');
    const active = profiles?.find(p => p.id === selectedProfileId);
    useEffect(() => {
        if (!active || active.id !== preview?.id) setPreview(null);
    }, [active, preview]);
    const [saveMessage, setSaveMessage] = useState('');
    const [savingAction, setSavingAction] = useState(null);
    const [savedProfileSnapshot, setSavedProfileSnapshot] = useState(null);
    const [isRenaming, setIsRenaming] = useState(false);
    const [renameInput, setRenameInput] = useState('');
    const [confirmState, setConfirmState] = useState(null);
    const msgTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            clearTimeout(msgTimerRef.current);
        };
    }, []);

    // Sync selectedProfileId with lastLoadedProfileId on mount/change
    useEffect(() => {
        if (lastLoadedProfileId) {
            setSelectedProfileId(lastLoadedProfileId);
        }
    }, [lastLoadedProfileId]);

    useEffect(() => {
        setSavedProfileSnapshot(null);
    }, [selectedProfileId]);

    const { theme } = useTheme();
    const isLight = theme === 'light';

    // Theme-aware styles
    const inputClass = isLight
        ? "bg-white border border-slate-400 text-gray-900 placeholder-gray-500 shadow-sm focus:ring-blue-500"
        : "bg-black/20 border border-white/50 text-white placeholder-gray-500 focus:ring-blue-500";
    const messages = {
        saving: language === 'he' ? '\u05e9\u05d5\u05de\u05e8...' : 'Saving...',
        profileSaved: language === 'he' ? '\u05d4\u05e4\u05e8\u05d5\u05e4\u05d9\u05dc \u05e0\u05e9\u05de\u05e8!' : 'Profile saved!',
        profileUpdated: language === 'he' ? '\u05d4\u05e4\u05e8\u05d5\u05e4\u05d9\u05dc \u05e2\u05d5\u05d3\u05db\u05df!' : 'Profile updated!',
        saveFailed: language === 'he' ? '\u05e9\u05de\u05d9\u05e8\u05ea \u05d4\u05e4\u05e8\u05d5\u05e4\u05d9\u05dc \u05e0\u05db\u05e9\u05dc\u05d4' : 'Profile save failed',
        updateFailed: language === 'he' ? '\u05e2\u05d3\u05db\u05d5\u05df \u05d4\u05e4\u05e8\u05d5\u05e4\u05d9\u05dc \u05e0\u05db\u05e9\u05dc' : 'Profile update failed'
    };

    // Normalize currentInputs to ensure types match (Strings -> Numbers) before comparison
    const normalizedCurrent = useMemo(
        () => currentInputs ? normalizeInputs(currentInputs) : null,
        [currentInputs]
    );

    const stripComputedFields = useCallback((data) => {
        if (!data) return null;
        const {
            pensionInterestRate: _interestRate,
            pensionRateStartAge: _rateStartAge,
            pensionMaslekaSummary: _maslekaSummary,
            pensionAIInsight: _aiInsight,
            pensionOfficialRetirementAge: _officialAge,
            pensionManagerInsuranceAge: _managerAge,
            ...rest
        } = data;
        
        // 1. Handle strategy/VR mutual exclusivity for comparison.
        // The UI treats strategies (Fixed, 4%, etc.) and Variable Rates as
        // mutually exclusive modes. When one is active, the other's fields
        // are irrelevant and should be ignored to prevent false diffs.
        const isEmptyObj = (obj) => !obj || typeof obj !== 'object' || Object.keys(obj).length === 0;
        const vrEnabled = rest.variableRatesEnabled;

        if (vrEnabled) {
            // VR mode: the specific strategy/percentage fields are irrelevant
            delete rest.withdrawalStrategy;
            delete rest.withdrawalPercentage;
            // Strip empty rate objects (VR on but no custom rates defined)
            if (isEmptyObj(rest.variableRates)) delete rest.variableRates;
        } else {
            // Standard strategy mode: variable rate data is irrelevant
            delete rest.variableRates;
            if (rest.withdrawalStrategy !== 'percentage') {
                delete rest.withdrawalPercentage;
            }
        }

        // 3. When initialRealGain is auto-derived from profile history, treat its numeric value as computed
        if (rest.initialRealGainFromHistory !== false) {
            rest.initialRealGainFromHistory = true;
            delete rest.initialRealGain;
        }

        // 2. Ignore bucket-specific settings if buckets are disabled
        if (!rest.enableBuckets) {
            delete rest.bucketSafeRate;
            delete rest.bucketSurplusRate;
            delete rest.bucketSafeAmount;
            delete rest.bucketSafeDrawMode;
            delete rest.bucketSafeWeakOrder;
            delete rest.safeVariableRates;
            delete rest.surplusVariableRates;
        } else {
            // Even with buckets enabled, secondary VR rates only matter when VR is on
            if (!vrEnabled) {
                delete rest.safeVariableRates;
                delete rest.surplusVariableRates;
            } else {
                if (isEmptyObj(rest.safeVariableRates)) delete rest.safeVariableRates;
                if (isEmptyObj(rest.surplusVariableRates)) delete rest.surplusVariableRates;
            }
        }

        // 3. Strip UI meta-flags (the effective mode is encoded by which fields remain)
        delete rest.variableRatesEnabled;
        delete rest.manualAge;

        // 5. Normalize lifeEvents to prevent false mismatches (undefined vs [])
        if (!rest.lifeEvents) {
            rest.lifeEvents = [];
        } else if (Array.isArray(rest.lifeEvents)) {
            rest.lifeEvents = rest.lifeEvents.map(event => {
                // If it's a linked event, App.jsx will RE-CALCULATE the startDate on every render/profile load.
                // We MUST ignore startDate for these events to avoid immediate "Unsaved Changes" on load.
                if (event.linkedTo) {
                    const { startDate: _startDate, ...eventRest } = event;
                    return eventRest;
                }
                return event;
            });
        }
        
        return rest;
    }, []);
    
    // Global pension data is saved only by the pension editor.
    const buildProfileDataToSave = () => normalizeInputs(stripGlobalPensionFields(currentInputs));

    const performOverwriteProfile = async (existingProfile, sourceId) => {
        setSavingAction('save');
        try {
            const dataToSave = buildProfileDataToSave();
            const updatedProfile = await onUpdateProfile(existingProfile.id, dataToSave, sourceId);
            setNewProfileName('');
            setSelectedProfileId(existingProfile.id);
            setSavedProfileSnapshot({
                id: existingProfile.id,
                data: updatedProfile?.data ? normalizeInputs(updatedProfile.data) : dataToSave,
                aiInsights: updatedProfile?.aiInsights ?? null
            });
            if (onProfileLoad) {
                await onProfileLoad(existingProfile.id);
            }
            showMessage(messages.profileUpdated);
        } catch {
            showMessage(messages.updateFailed);
        } finally {
            setSavingAction(null);
        }
    };

    const saveProfile = async () => {
        const trimmedName = newProfileName.trim();
        if (!trimmedName) return;

        const existing = profiles.find(p => (p.name || '').trim().toLowerCase() === trimmedName.toLowerCase());
        if (existing) {
            const source = active && active.id !== existing.id ? active : null;
            setConfirmState({
                variant: 'warning',
                title: language === 'he' ? 'החלפת פרופיל קיים' : 'Overwrite Existing Profile',
                message: source ? (language === 'he'
                    ? `הנתונים הנוכחיים יישמרו ב״${existing.name}״. כל ההיסטוריה הקיימת שלו תוחלף בהיסטוריה של ״${source.name}״. פרופיל המקור יישאר ללא שינוי.`
                    : `Save the current data to “${existing.name}” and replace its entire history with the history of “${source.name}”? The source will stay unchanged.`)
                    : language === 'he'
                    ? `פרופיל בשם "${existing.name}" כבר קיים. להחליף את הנתונים שלו בנתונים הנוכחיים?`
                    : `A profile named "${existing.name}" already exists. Overwrite it with the current data?`,
                confirmLabel: source ? (language === 'he' ? 'החלף נתונים והיסטוריה' : 'Replace data and history')
                    : (language === 'he' ? 'החלף' : 'Overwrite'),
                onConfirm: () => {
                    setConfirmState(null);
                    performOverwriteProfile(existing, source?.id);
                },
            });
            return;
        }

        setSavingAction('save');
        try {
            const dataToSave = buildProfileDataToSave();
            const newProfile = await onSaveProfile(trimmedName, dataToSave, active?.id ?? null);
            if (!newProfile) {
                showMessage(messages.saveFailed);
                return;
            }

            setNewProfileName('');
            setSelectedProfileId(newProfile.id);
            setSavedProfileSnapshot({ id: newProfile.id, data: dataToSave });
            if (onProfileLoad) {
                await onProfileLoad(newProfile.id);
            }
            showMessage(messages.profileSaved);
        } catch {
            showMessage(messages.saveFailed);
        } finally {
            setSavingAction(null);
        }
    };

    const updateProfile = async () => {
        if (!selectedProfileId) return;
        setSavingAction('update');
        try {
            const dataToSave = buildProfileDataToSave();
            const updatedProfile = await onUpdateProfile(selectedProfileId, dataToSave);
            if (onProfileLoad) {
                await onProfileLoad(selectedProfileId);
            }
            setSavedProfileSnapshot({
                id: selectedProfileId,
                data: updatedProfile?.data ? normalizeInputs(updatedProfile.data) : dataToSave,
                aiInsights: updatedProfile?.aiInsights ?? null
            });

            showMessage(messages.profileUpdated);
        } catch {
            showMessage(messages.updateFailed);
        } finally {
            setSavingAction(null);
        }
    };

    const handleStartRename = () => {
        const profile = profiles.find(p => p.id === selectedProfileId);
        if (profile) {
            setRenameInput(profile.name);
            setIsRenaming(true);
        }
    };

    const handleRankRename = () => {
        const trimmed = renameInput.trim();
        if (!trimmed) return;
        const duplicate = profiles.find(
            p => p.id !== selectedProfileId && (p.name || '').trim().toLowerCase() === trimmed.toLowerCase()
        );
        if (duplicate) {
            showMessage(language === 'he' ? 'שגיאה: פרופיל בשם זה כבר קיים' : 'Error: Profile name already exists');
            return;
        }
        onRenameProfile(selectedProfileId, trimmed);
        setIsRenaming(false);
        setRenameInput('');
        showMessage(language === 'he' ? 'שם פרופיל שונה!' : 'Profile renamed!');
    };

    const handleCancelRename = () => {
        setIsRenaming(false);
        setRenameInput('');
    };

    const performReloadProfile = () => {
        if (!selectedProfileId) return;
        const profile = profiles.find(p => p.id === selectedProfileId);
        const savedSnapshot = savedProfileSnapshot?.id === selectedProfileId ? savedProfileSnapshot : null;
        if (profile || savedSnapshot) {
            const data = normalizeInputs(savedSnapshot?.data || profile.data);
            const payload = withFallbackPensionSources(
                mergeGlobalPensionFields(data, currentInputs),
                defaultPensionSources ?? currentInputs?.pensionIncomeSources
            );
            onLoad(payload, savedSnapshot ? (savedSnapshot.aiInsights ?? null) : (profile.aiInsights ?? null));
            showMessage(language === 'he' ? 'פרופיל נטען מחדש!' : 'Profile reloaded!');
        }
    };

    const reloadProfile = () => {
        if (!selectedProfileId) return;
        if (hasChanges) {
            setConfirmState({
                variant: 'warning',
                title: language === 'he' ? 'שינויים לא שמורים' : 'Unsaved Changes',
                message: language === 'he'
                    ? 'יש שינויים לא שמורים. לטעון מחדש את הפרופיל ולאבד את השינויים?'
                    : 'You have unsaved changes. Reload profile and discard them?',
                confirmLabel: language === 'he' ? 'טען מחדש' : 'Reload',
                onConfirm: () => {
                    setConfirmState(null);
                    performReloadProfile();
                },
            });
            return;
        }
        performReloadProfile();
    };

    const showMessage = (msg) => {
        setSaveMessage(msg);
        clearTimeout(msgTimerRef.current);
        msgTimerRef.current = setTimeout(() => setSaveMessage(''), 2000);
    };

    const deleteProfile = (id) => {
        const target = profiles.find(p => p.id === id);
        const name = target?.name || '';
        setConfirmState({
            variant: 'danger',
            title: language === 'he' ? 'מחיקת פרופיל' : 'Delete Profile',
            message: language === 'he'
                ? `למחוק לצמיתות את הפרופיל "${name}" (כולל היסטוריית השינויים)?`
                : `Permanently delete profile "${name}" (including change history)?`,
            confirmLabel: language === 'he' ? 'מחק לצמיתות' : 'Delete',
            onConfirm: () => {
                setConfirmState(null);
                onDeleteProfile(id);
                if (selectedProfileId === id) {
                    setSelectedProfileId('');
                    if (onActiveProfileChange) {
                        onActiveProfileChange(null);
                    }
                }
            },
        });
    };

    const performLoadProfile = (id) => {
        const profile = profiles.find(p => p.id === id);
        if (profile) {
            const data = normalizeInputs(profile.data);
            const payload = withFallbackPensionSources(
                mergeGlobalPensionFields(data, currentInputs),
                defaultPensionSources ?? currentInputs?.pensionIncomeSources
            );
            onLoad(payload, profile.aiInsights ?? null);
            setSelectedProfileId(id);
            if (onActiveProfileChange) {
                onActiveProfileChange(id);
            }
            // Persist this as the last loaded profile
            if (onProfileLoad) {
                onProfileLoad(id);
            }
        }
    };

    const loadProfile = (id) => {
        if (id && id !== selectedProfileId && hasChanges) {
            setConfirmState({
                variant: 'warning',
                title: language === 'he' ? 'שינויים לא שמורים' : 'Unsaved Changes',
                message: language === 'he'
                    ? 'יש שינויים לא שמורים בפרופיל הנוכחי. לעבור לפרופיל אחר ולאבד אותם?'
                    : 'You have unsaved changes in the current profile. Switch and discard them?',
                confirmLabel: language === 'he' ? 'עבור לפרופיל' : 'Switch',
                onConfirm: () => {
                    setConfirmState(null);
                    performLoadProfile(id);
                },
            });
            return;
        }
        performLoadProfile(id);
    };

    // Determine hasChanges dynamically from the database profile
    // This perfectly handles external updates (like event copying) and ignores App.jsx's 
    // internal race conditions, because we just check if our current layout matches the db.
    const dbStripped = useMemo(() => {
        if (!selectedProfileId || !profiles) return null;
        const dbProfile = profiles.find(p => p.id === selectedProfileId);
        if (!dbProfile || !dbProfile.data) return null;
        const baselineData = savedProfileSnapshot?.id === selectedProfileId
            ? savedProfileSnapshot.data
            : dbProfile.data;
        const normalizedBaseline = withFallbackPensionSources(
            normalizeInputs(baselineData),
            defaultPensionSources
        );
        return stripComputedFields(normalizedBaseline);
    }, [selectedProfileId, profiles, savedProfileSnapshot, stripComputedFields, defaultPensionSources]);

    const hasChanges = useMemo(() => {
        if (!dbStripped || !normalizedCurrent) return false;
        const normStripped = stripComputedFields(normalizedCurrent);
        return !deepEqual(normStripped, dbStripped);
    }, [dbStripped, normalizedCurrent, stripComputedFields]);

    return (
        <div className="mb-2">
            <div className="flex flex-col gap-2">


                <div className="flex gap-2 items-center">
                    <input
                        type="text"
                        value={newProfileName}
                        onChange={(e) => setNewProfileName(e.target.value)}
                        placeholder={t('profileName')}
                        className={`flex-1 min-w-0 rounded-lg py-1.5 px-3 focus:outline-none focus:ring-2 text-sm ${inputClass}`}
                    />
                    <button
                        onClick={saveProfile}
                        disabled={!!savingAction}
                        className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-wait text-white px-2 py-1.5 rounded-lg flex items-center gap-2 shrink-0 transition-colors text-sm"
                    >
                        <Save className="w-4 h-4" /> {savingAction === 'save' ? messages.saving : t('save')}
                    </button>
                    {onApplyChange && dbStripped && (
                        <button type="button" disabled={!!savingAction || !!preview}
                            onClick={() => setPreview(active)}
                            title={language === 'he' ? 'בדיקת שינוי מול הפרופיל השמור' : 'Test a change against saved profile'}
                            aria-label={language === 'he' ? 'בדיקת שינוי מול הפרופיל השמור' : 'Test a change against saved profile'}
                            className="flex shrink-0 items-center gap-1 rounded-lg bg-teal-700 px-2 py-1.5 text-sm font-medium text-white hover:bg-teal-600 disabled:opacity-50">
                            <FlaskConical size={16} />
                            <span className="hidden sm:inline lg:hidden xl:inline">{language === 'he' ? 'בדיקת שינוי' : 'Test change'}</span>
                        </button>
                    )}
                </div>

                {profiles.length > 0 && (
                    <div className="flex gap-1.5 items-center">
                        {isRenaming ? (
                            <div className="flex-1 flex items-center gap-1">
                                <input
                                    type="text"
                                    value={renameInput}
                                    onChange={(e) => setRenameInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') { e.preventDefault(); handleRankRename(); }
                                        else if (e.key === 'Escape') { e.preventDefault(); handleCancelRename(); }
                                    }}
                                    className={`flex-1 rounded-lg py-1.5 px-3 focus:outline-none focus:ring-2 text-sm ${inputClass}`}
                                    autoFocus
                                />
                                <button
                                    onClick={handleRankRename}
                                    className="bg-green-600 hover:bg-green-700 text-white p-1.5 rounded-lg transition-colors"
                                    title={t('saveName')}
                                >
                                    <Check className="w-4 h-4" />
                                </button>
                                <button
                                    onClick={handleCancelRename}
                                    className="bg-gray-500 hover:bg-gray-600 text-white p-1.5 rounded-lg transition-colors"
                                    title={t('cancel')}
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        ) : (
                            <CustomSelect
                                value={selectedProfileId}
                                onChange={(val) => loadProfile(val)}
                                options={[
                                    { value: "", label: `${t('loadProfile')}...` },
                                    ...profiles.map(p => ({ value: p.id, label: p.name }))
                                ]}
                                className="flex-1 min-w-0"
                            />
                        )}

                        {selectedProfileId && !isRenaming && (
                            <>
                                {/* Reload profile (discard changes) */}
                                <button
                                    onClick={reloadProfile}
                                    className="bg-yellow-600 hover:bg-yellow-700 text-white px-2 py-1.5 rounded-lg flex items-center gap-2 shrink-0 transition-colors"
                                    title={language === 'he' ? 'טען מחדש (בטל שינויים)' : 'Reload (discard changes)'}
                                >
                                    <RotateCcw className="w-4 h-4" />
                                </button>
                                {/* Update/save changes to profile */}
                                <button
                                    onClick={() => {
                                        updateProfile();
                                    }}
                                    disabled={!!savingAction}
                                    className="bg-green-600 hover:bg-green-700 disabled:opacity-60 disabled:cursor-wait text-white px-2 py-1.5 rounded-lg flex items-center gap-2 shrink-0 transition-colors relative"
                                    title={language === 'he' ? 'שמור שינויים לפרופיל' : 'Save changes to profile'}
                                >
                                    <Upload className="w-4 h-4" />
                                    {hasChanges && (
                                        <span className="absolute -top-1 -end-1 flex h-3 w-3">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                            <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                                        </span>
                                    )}
                                </button>

                                {/* Rename Profile */}
                                <button
                                    onClick={handleStartRename}
                                    className="bg-blue-500 hover:bg-blue-600 text-white px-2 py-1.5 rounded-lg flex items-center gap-2 shrink-0 transition-colors"
                                    title={t('rename')}
                                >
                                    <Pencil className="w-4 h-4" />
                                </button>

                                {/* Change history (opens the same dialog as the command palette) */}
                                <button
                                    onClick={() => window.dispatchEvent(new CustomEvent('app:command', { detail: 'open:profileHistory' }))}
                                    className="bg-purple-600 hover:bg-purple-700 text-white px-2 py-1.5 rounded-lg flex items-center gap-2 shrink-0 transition-colors"
                                    title={language === 'he' ? 'היסטוריית שינויים' : 'Change history'}
                                >
                                    <History className="w-4 h-4" />
                                </button>

                                <button
                                    onClick={() => deleteProfile(selectedProfileId)}
                                    className="bg-red-600 hover:bg-red-700 text-white px-2 py-1.5 rounded-lg flex items-center gap-2 shrink-0 transition-colors"
                                    title={t('delete')}
                                >
                                    <Trash2 className="w-4 h-4" />
                                </button>
                            </>
                        )}
                    </div>
                )}

                {preview && active && selectedProfileId === preview.id && (
                    <React.Suspense fallback={<span>{language === 'he' ? 'טוען…' : 'Loading…'}</span>}>
                        <ChangePreview profile={preview} active={active} context={previewContext}
                            t={t} language={language} light={isLight} dirty={hasChanges}
                            onClose={() => setPreview(null)} onApply={onApplyChange}
                            onSave={async (field, value) => {
                                await onSaveSingleChange(preview, field, value);
                                setSavedProfileSnapshot(null);
                                showMessage(messages.profileUpdated);
                            }} />
                    </React.Suspense>
                )}
                {/* Fixed-height slot: showing or hiding a message never shifts the layout */}
                <div className="h-5 flex flex-col">
                    {saveMessage && (() => {
                        const isErr = /שגיאה|נכשל|failed|error/i.test(saveMessage);
                        return (
                            <div className={`h-5 px-2 py-px leading-4 truncate rounded text-xs text-center border animate-fade-in ${isErr
                                ? (isLight ? 'bg-red-50 border-red-300 text-red-700' : 'bg-red-600/20 border-red-500 text-red-300')
                                : (isLight ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'bg-green-600/20 border-green-500 text-green-300')}`}>
                                {saveMessage}
                            </div>
                        );
                    })()}

                    {!saveMessage && hasChanges && (
                        <div className="h-5 bg-yellow-500/10 border border-yellow-500/50 text-yellow-500 px-2 rounded text-xs leading-4 text-center flex items-center justify-center gap-2 animate-fade-in">
                            <span className="w-1.5 h-1.5 rounded-full bg-yellow-500 animate-pulse" />
                            {language === 'he' ? 'שינויים לא שמורים' : 'Unsaved changes'}
                        </div>
                    )}
                </div>
            </div>
            <ConfirmDialog
                isOpen={Boolean(confirmState)}
                title={confirmState?.title}
                message={confirmState?.message}
                confirmLabel={confirmState?.confirmLabel}
                variant={confirmState?.variant || 'warning'}
                language={language}
                onConfirm={() => confirmState?.onConfirm?.()}
                onCancel={() => setConfirmState(null)}
            />
        </div>
    );
}
