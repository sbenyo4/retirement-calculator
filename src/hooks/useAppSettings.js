import { useReducer, useEffect, useRef, useState, useCallback } from 'react';
import { SIMULATION_TYPES } from '../constants';
import { useAuth } from '../contexts/AuthContext';
import { getUserSettings, setUserSettings } from '../utils/db';

const SETTINGS_ACTIONS = {
    SET_CALCULATION_MODE: 'SET_CALCULATION_MODE',
    SET_AI_PROVIDER: 'SET_AI_PROVIDER',
    SET_AI_MODEL: 'SET_AI_MODEL',
    SET_API_KEY_OVERRIDE: 'SET_API_KEY_OVERRIDE',
    SET_SIMULATION_TYPE: 'SET_SIMULATION_TYPE',
    SET_FISCAL_DATA: 'SET_FISCAL_DATA',
    LOAD_FROM_DB: 'LOAD_FROM_DB',
    SET_MODELS_OVERRIDE: 'SET_MODELS_OVERRIDE',
    SET_IDLE_TIMEOUT: 'SET_IDLE_TIMEOUT',
    SET_IDLE_TIMEOUT_ENABLED: 'SET_IDLE_TIMEOUT_ENABLED',
    SET_SCREEN_LOCK_TIMEOUT: 'SET_SCREEN_LOCK_TIMEOUT',
    SET_SCREEN_LOCK_ENABLED: 'SET_SCREEN_LOCK_ENABLED',
    SET_FOUR_PERCENT_MODE: 'SET_FOUR_PERCENT_MODE',
    SET_AUTO_DISABLE_PAST_EVENTS: 'SET_AUTO_DISABLE_PAST_EVENTS',
    SET_ACTIVE_VIEW: 'SET_ACTIVE_VIEW',
    SET_DISABLED_ALERTS: 'SET_DISABLED_ALERTS',
    RESET_TO_DEFAULTS: 'RESET_TO_DEFAULTS'
};

function getDefaultSettings() {
    return {
        calculationMode: 'mathematical',
        aiProvider: 'gemini',
        aiModel: 'gemini-2.5-flash',
        apiKeyOverride: '',
        simulationType: SIMULATION_TYPES.MONTE_CARLO,
        familyStatus: 'single',
        fiscalParameters: null,
        fiscalParametersUpdatedAt: null,
        apiKeys: {}, // Per-provider API key overrides
        aiModelsOverride: null, // User-selected custom AI models
        idleTimeoutMinutes: 5,
        idleTimeoutEnabled: true,
        screenLockTimeoutMinutes: 2,
        screenLockEnabled: true,
        fourPercentMode: 'net',
        autoDisablePastEvents: true,
        activeView: 'parameters',
        disabledAlerts: []
    };
}

function settingsReducer(state, action) {
    switch (action.type) {
        case SETTINGS_ACTIONS.LOAD_FROM_DB: {
            const db = action.payload;
            return {
                ...state,
                calculationMode: 'mathematical', // Always default to mathematical on login
                activeView: 'parameters',        // Always default to parameters on login
                aiProvider: db.aiProvider || state.aiProvider,
                aiModel: db.aiModel || state.aiModel,
                apiKeyOverride: db.apiKeys?.[db.aiProvider || state.aiProvider] || '',
                simulationType: db.simulationType || state.simulationType,
                familyStatus: db.familyStatus || state.familyStatus,
                fiscalParameters: db.fiscalParameters || state.fiscalParameters,
                fiscalParametersUpdatedAt: Object.hasOwn(db, 'fiscalParameters') ? (db.fiscalParametersUpdatedAt ?? null) : state.fiscalParametersUpdatedAt,
                apiKeys: db.apiKeys || state.apiKeys,
                aiModelsOverride: db.aiModelsOverride || state.aiModelsOverride,
                idleTimeoutMinutes: db.idleTimeoutMinutes ?? state.idleTimeoutMinutes,
                idleTimeoutEnabled: db.idleTimeoutEnabled ?? state.idleTimeoutEnabled,
                screenLockTimeoutMinutes: db.screenLockTimeoutMinutes ?? state.screenLockTimeoutMinutes,
                screenLockEnabled: db.screenLockEnabled ?? state.screenLockEnabled,
                fourPercentMode: db.fourPercentMode ?? state.fourPercentMode,
                autoDisablePastEvents: db.autoDisablePastEvents ?? state.autoDisablePastEvents,
                disabledAlerts: Array.isArray(db.disabledAlerts) ? db.disabledAlerts : state.disabledAlerts,
            };
        }

        case SETTINGS_ACTIONS.RESET_TO_DEFAULTS:
            return getDefaultSettings();

        case SETTINGS_ACTIONS.SET_CALCULATION_MODE:
            return { ...state, calculationMode: action.payload };

        case SETTINGS_ACTIONS.SET_AI_PROVIDER: {
            const newApiKey = state.apiKeys[action.payload] || '';
            return {
                ...state,
                aiProvider: action.payload,
                apiKeyOverride: newApiKey
            };
        }

        case SETTINGS_ACTIONS.SET_AI_MODEL:
            return { ...state, aiModel: action.payload };

        case SETTINGS_ACTIONS.SET_API_KEY_OVERRIDE: {
            const newApiKeys = {
                ...state.apiKeys,
                [state.aiProvider]: action.payload
            };
            return {
                ...state,
                apiKeyOverride: action.payload,
                apiKeys: newApiKeys
            };
        }

        case SETTINGS_ACTIONS.SET_SIMULATION_TYPE:
            return { ...state, simulationType: action.payload };

        case SETTINGS_ACTIONS.SET_FISCAL_DATA:
            return {
                ...state,
                fiscalParameters: action.payload.parameters || state.fiscalParameters,
                fiscalParametersUpdatedAt: action.payload.parametersUpdatedAt ?? state.fiscalParametersUpdatedAt,
                familyStatus: action.payload.familyStatus || state.familyStatus
            };

        case SETTINGS_ACTIONS.SET_MODELS_OVERRIDE:
            return {
                ...state,
                aiModelsOverride: action.payload
            };

        case SETTINGS_ACTIONS.SET_IDLE_TIMEOUT:
            return {
                ...state,
                idleTimeoutMinutes: action.payload,
                screenLockTimeoutMinutes: Math.min(state.screenLockTimeoutMinutes, Math.max(1, action.payload - 1))
            };

        case SETTINGS_ACTIONS.SET_IDLE_TIMEOUT_ENABLED:
            return { ...state, idleTimeoutEnabled: action.payload };

        case SETTINGS_ACTIONS.SET_SCREEN_LOCK_TIMEOUT:
            return { ...state, screenLockTimeoutMinutes: action.payload };

        case SETTINGS_ACTIONS.SET_SCREEN_LOCK_ENABLED:
            return { ...state, screenLockEnabled: action.payload };

        case SETTINGS_ACTIONS.SET_FOUR_PERCENT_MODE:
            return { ...state, fourPercentMode: action.payload };

        case SETTINGS_ACTIONS.SET_AUTO_DISABLE_PAST_EVENTS:
            return { ...state, autoDisablePastEvents: action.payload };

        case SETTINGS_ACTIONS.SET_ACTIVE_VIEW:
            return { ...state, activeView: action.payload };

        case SETTINGS_ACTIONS.SET_DISABLED_ALERTS:
            return { ...state, disabledAlerts: action.payload };

        default:
            return state;
    }
}

export function useAppSettings() {
    const { currentUser } = useAuth();
    const uid = currentUser?.uid;
    const [settings, rawDispatch] = useReducer(settingsReducer, null, getDefaultSettings);
    const hasUserMutatedRef = useRef(false);
    const loadedRef = useRef(false);
    const [initialProfileId, setInitialProfileId] = useState(null);
    const [settingsLoaded, setSettingsLoaded] = useState(false);
    const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);

    // Track explicit user mutations so the first setting edit is never dropped even if
    // LOAD_FROM_DB hydrated partial/default settings identical to reducer initial state.
    const dispatch = useCallback((action) => {
        if (action?.type !== SETTINGS_ACTIONS.LOAD_FROM_DB && action?.type !== SETTINGS_ACTIONS.RESET_TO_DEFAULTS) {
            hasUserMutatedRef.current = true;
        }
        rawDispatch(action);
    }, []);

    // Load settings from Firestore on mount
    useEffect(() => {
        setSettingsLoadFailed(false);
        if (!uid) {
            loadedRef.current = false;
            hasUserMutatedRef.current = false;
            setSettingsLoaded(false);
            return;
        }
        let cancelled = false;
        // Hide alerts immediately while we load the real settings for this uid.
        loadedRef.current = false;
        hasUserMutatedRef.current = false;
        setSettingsLoaded(false);

        getUserSettings(uid).then(dbSettings => {
            if (cancelled) return;
            setInitialProfileId(dbSettings?.lastLoadedProfileId ?? null);
            if (dbSettings) {
                rawDispatch({ type: SETTINGS_ACTIONS.LOAD_FROM_DB, payload: dbSettings });
            } else {
                // No saved settings — reset to defaults (especially calculationMode)
                rawDispatch({ type: SETTINGS_ACTIONS.RESET_TO_DEFAULTS });
            }
            loadedRef.current = true;
            setSettingsLoaded(true);
        }).catch(err => {
            if (cancelled) return;
            console.error('Error loading settings from Firestore:', err);
            setSettingsLoadFailed(true);
        });

        return () => { cancelled = true; };
    }, [uid]);

    // Persist settings to Firestore when user mutates them (debounced to avoid per-keystroke writes)
    useEffect(() => {
        if (!uid || !loadedRef.current || !hasUserMutatedRef.current) return;

        const dataToSave = {
            aiProvider: settings.aiProvider,
            aiModel: settings.aiModel,
            simulationType: settings.simulationType,
            familyStatus: settings.familyStatus,
            apiKeys: settings.apiKeys,
            aiModelsOverride: settings.aiModelsOverride,
            idleTimeoutMinutes: settings.idleTimeoutMinutes,
            idleTimeoutEnabled: settings.idleTimeoutEnabled,
            screenLockTimeoutMinutes: settings.screenLockTimeoutMinutes,
            screenLockEnabled: settings.screenLockEnabled,
            fourPercentMode: settings.fourPercentMode,
            autoDisablePastEvents: settings.autoDisablePastEvents,
            disabledAlerts: settings.disabledAlerts,
        };

        if (settings.fiscalParameters) {
            dataToSave.fiscalParameters = settings.fiscalParameters;
            dataToSave.fiscalParametersUpdatedAt = settings.fiscalParametersUpdatedAt;
        }

        const timer = setTimeout(() => {
            setUserSettings(uid, dataToSave).catch(err => {
                console.error('Error saving settings to Firestore:', err);
            });
        }, 500);

        return () => clearTimeout(timer);
    }, [
        settings.aiProvider,
        settings.aiModel,
        settings.simulationType,
        settings.familyStatus,
        settings.fiscalParameters,
        settings.fiscalParametersUpdatedAt,
        settings.apiKeys,
        settings.aiModelsOverride,
        settings.idleTimeoutMinutes,
        settings.idleTimeoutEnabled,
        settings.screenLockTimeoutMinutes,
        settings.screenLockEnabled,
        settings.fourPercentMode,
        settings.autoDisablePastEvents,
        settings.disabledAlerts,
        uid,
    ]);

    return { settings, dispatch, SETTINGS_ACTIONS, settingsLoaded, settingsLoadFailed, initialProfileId };
}
