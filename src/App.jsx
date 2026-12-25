
import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, startTransition } from 'react';
import InputForm from './components/InputForm';
// ResultsDashboard is lazy-loaded below with ModelsManager
import { ProfileManager } from './components/ProfileManager';
import { getAvailableModels } from './config/ai-models';
import { translations } from './utils/translations';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { UserMenu } from './components/UserMenu';
import { ThemeToggle } from './components/ThemeToggle';
import { LoginPage } from './components/LoginPage';
import { PinGate } from './components/PinGate';
import { ZoomToggle } from './components/ZoomToggle';
import ErrorBoundary from './components/common/ErrorBoundary';
import CommandPalette from './components/CommandPalette';
import { useIdleTimer } from './hooks/useIdleTimer';
import { useScreenLockTimer } from './hooks/useScreenLockTimer';
import { isValidAgeSequence } from './utils/ageValidation';
import { getProjectedAgeDate } from './utils/dateUtils';
import { mergeGlobalPensionFields } from './utils/pensionFields';

// Lazy-loaded components (loaded only when needed)
const ResultsDashboard = React.lazy(() => import('./components/ResultsDashboard').then(m => ({ default: m.ResultsDashboard })));
const ModelsManager = React.lazy(() => import('./components/ModelsManager').then(m => ({ default: m.ModelsManager })));
const RetirementChecklist = React.lazy(() => import('./components/RetirementChecklist'));
const ProfileHistoryModal = React.lazy(() => import('./components/ProfileHistoryModal'));
const Diagnostics = React.lazy(() => import('./components/Diagnostics'));
const ChatWidget = React.lazy(() => import('./components/ChatWidget').then(m => ({ default: m.ChatWidget })));
const ScreenLockOverlay = React.lazy(() => import('./components/ScreenLockOverlay').then(m => ({ default: m.ScreenLockOverlay })));
const IdleWarningModal = React.lazy(() => import('./components/IdleWarningModal').then(m => ({ default: m.IdleWarningModal })));

// Preload ResultsDashboard chunk on first user interaction or data load
let _preloadPromise = null;
const preloadResultsDashboard = () => {
  if (!_preloadPromise) {
    _preloadPromise = import('./components/ResultsDashboard').catch(() => {});
  }
  return _preloadPromise;
};

// Hooks
import { useProfiles } from './hooks/useProfiles';
import { useRateLimit } from './hooks/useRateLimit';
import { useAppSettings } from './hooks/useAppSettings';
import { useRetirementData } from './hooks/useRetirementData';
import { useCalculation } from './hooks/useCalculation';
import { useDeepCompareMemo } from './hooks/useDeepCompare';
import { projectionContext } from './utils/projectionInputs';
import { normalizeInputs } from './utils/profileUtils';
import { useProfileComparison } from './hooks/useProfileComparison';
import { WITHDRAWAL_STRATEGIES } from './constants';
import { getUserSettings } from './utils/db';
import { Settings, AlertTriangle, Info, X, MessageCircle, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { ReminderBell } from './components/ReminderBell';
import { ReminderAlert } from './components/ReminderAlert';
import { GlobalRemindersSync } from './components/GlobalRemindersSync';
import { BudgetRemindersSync } from './components/BudgetRemindersSync';

const isLifeEventSource = (source) =>
  typeof source === 'string' && (source === 'lifeEvents' || source.startsWith('lifeEvents:'));

// Pure function — no closure over component state.
// Strips language and fourPercentMode to stringify formData normalized inputs.
function computeInsightsHash(inputs) {
  if (!inputs) return '';
  const {
    language,
    fourPercentMode,
    ...formData
  } = inputs;
  const normalized = normalizeInputs(formData);
  if (!normalized.manualAge) {
    normalized.currentAge = 0;
  }
  return JSON.stringify({ ...normalized, language, fourPercentMode });
}

function App() {
  return (
    <div className="app-scroll custom-scrollbar" dir="ltr">
      <AuthProvider>
        <ThemeProvider>
          <AuthenticatedApp />
        </ThemeProvider>
      </AuthProvider>
    </div>
  );
}

function AuthenticatedApp() {
  const { currentUser, logout } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const savedLang = (typeof localStorage !== 'undefined' && localStorage.getItem('rc_language') === 'en') ? 'en' : 'he';
  const t = React.useCallback((key) => translations[savedLang]?.[key] || translations.he[key] || key, [savedLang]);

  if (!currentUser) {
    return <LoginPage t={t} />;
  }

  return (
    <PinGate uid={currentUser.uid} t={t} onLogout={logout}>
      <MainApp key={currentUser.uid + ':' + attempt} onRetry={() => setAttempt(n => n + 1)} />
    </PinGate>
  );
}

function StartupSplash({ t, language, theme }) {
  const isLight = theme === 'light';

  return (
    <div className={`h-full w-full flex items-center justify-center ${isLight ? 'bg-slate-100' : 'bg-gradient-to-br from-gray-900 to-blue-900'}`} style={{ padding: 16, fontSize: 16 }} dir={translations[language].dir}>
      <div className={`w-full rounded-2xl border text-center shadow-2xl ${isLight ? 'bg-white border-slate-200' : 'bg-white/10 border-white/20 backdrop-blur-md'}`} style={{ maxWidth: 384, padding: '40px 32px' }}>
        <div className="relative mx-auto flex items-center justify-center" style={{ width: 80, height: 80, marginBottom: 20 }}>
          <div className={`rc-stable-spinner absolute inset-0 rounded-full border-2 border-current border-r-transparent ${isLight ? 'text-blue-500/70' : 'text-blue-300/80'}`} />
          <div className="flex items-center justify-center rounded-full bg-blue-600 text-white shadow-lg shadow-blue-500/25" style={{ width: 56, height: 56 }}>
            <svg xmlns="http://www.w3.org/2000/svg" style={{ width: 28, height: 28 }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
        </div>
        <h1 className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`} style={{ fontSize: 24, lineHeight: '32px' }}>
          {t('appTitle')}
        </h1>
        <p className={`${isLight ? 'text-slate-500' : 'text-blue-100/85'}`} style={{ marginTop: 8, fontSize: 14, lineHeight: '20px' }}>
          {t('loadingWorkspace')}
        </p>
      </div>
    </div>
  );
}

function IdleTimeoutGuard({ timeoutMinutes, onLogout, enabled, screenLocked, language, resetRef }) {
  const { warningActive, secondsLeft, resetTimer } = useIdleTimer({
    timeoutMinutes,
    onLogout,
    enabled,
    trackActivity: !screenLocked,
  });

  useEffect(() => {
    if (resetRef) resetRef.current = resetTimer;
    return () => { if (resetRef) resetRef.current = null; };
  }, [resetRef, resetTimer]);

  const handleStayLoggedIn = useCallback(() => {
    resetTimer();
    if (screenLocked) {
      setTimeout(() => window.dispatchEvent(new Event('rc-focus-pin-input')), 0);
    }
  }, [resetTimer, screenLocked]);

  if (!warningActive) return null;

  return (
    <Suspense fallback={null}>
      <IdleWarningModal
        secondsLeft={secondsLeft}
        onStayLoggedIn={handleStayLoggedIn}
        language={language}
      />
    </Suspense>
  );
}

function MainApp({ onRetry }) {
  const { currentUser, logout } = useAuth();
  const { theme } = useTheme();
  const [language, setLanguage] = useState(() => {
    try {
      const saved = localStorage.getItem('rc_language');
      return saved === 'en' ? 'en' : 'he';
    } catch {
      return 'he';
    }
  });
  useEffect(() => {
    try { localStorage.setItem('rc_language', language); } catch { /* ignore */ }
  }, [language]);
  const t = React.useCallback((key) => translations[language][key] || key, [language]);
  const buildLifeEventReminderDate = useCallback((year, month) =>
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
  , []);

  // Use Custom Hooks for Logic
  const { settings, dispatch: dispatchSettings, SETTINGS_ACTIONS, settingsLoaded, settingsLoadFailed, initialProfileId } = useAppSettings();
  const [screenLocked, setScreenLocked] = useState(false);
  const [startupDelayDone, setStartupDelayDone] = useState(false);
  const [splashRemoved, setSplashRemoved] = useState(false);
  const [hasCompletedInitialLoad, setHasCompletedInitialLoad] = useState(false);

  const [chatOpen, setChatOpen] = useState(false);
  const chatMountedRef = useRef(false);
  if (chatOpen) chatMountedRef.current = true;
  const [triggeredSmartAlerts, setTriggeredSmartAlerts] = useState([]);

  // Alert bar carousel
  const alertsScrollRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateAlertArrows = useCallback(() => {
    const el = alertsScrollRef.current;
    if (!el) return;
    const sl = el.scrollLeft;
    const max = el.scrollWidth - el.clientWidth;
    if (language === 'he') {
      // RTL: scrollLeft=0 at right (start), goes negative toward left
      setCanScrollLeft(sl > -(max - 1));  // more content hidden to the left
      setCanScrollRight(sl < -1);          // scrolled left, can return right
    } else {
      setCanScrollLeft(sl > 1);
      setCanScrollRight(sl < max - 1);
    }
  }, [language]);

  const scrollAlerts = useCallback((dir) => {
    alertsScrollRef.current?.scrollBy({ left: dir * 160, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const handle = (e) => setTriggeredSmartAlerts(e.detail?.triggered || []);
    window.addEventListener('rc-smart-alerts-triggered', handle);
    return () => window.removeEventListener('rc-smart-alerts-triggered', handle);
  }, []);

  // Idle auto-logout (countdown state isolated in IdleTimeoutGuard so MainApp doesn't re-render every second)
  const resetIdleTimerRef = useRef(null);
  const idleTimeoutMinutes = settings.idleTimeoutMinutes ?? 5;
  const screenLockTimeoutMinutes = Math.min(
    Math.max(1, settings.screenLockTimeoutMinutes ?? 2),
    Math.max(1, idleTimeoutMinutes - 1)
  );
  const screenLockAvailable = (settings.idleTimeoutEnabled ?? true) && idleTimeoutMinutes > 1;
  const lockScreen = useCallback(() => setScreenLocked(true), []);
  const { resetTimer: resetScreenLockTimer } = useScreenLockTimer({
    timeoutMinutes: screenLockTimeoutMinutes,
    enabled: !!currentUser && !screenLocked && screenLockAvailable && (settings.screenLockEnabled ?? true),
    onLock: lockScreen,
  });
  const unlockScreen = useCallback(() => {
    setScreenLocked(false);
    resetIdleTimerRef.current?.();
    resetScreenLockTimer();
  }, [resetScreenLockTimer]);
  const {
    profiles, profilesLoaded, profilesLoadFailed, retryProfiles, saveProfile, updateProfile, saveSingleChange,
    renameProfile, deleteProfile, lastLoadedProfileId, markProfileAsLoaded, updateProfileInsights,
    getHistory, deleteHistoryEntry, updateHistoryEntry, addHistoryEntry, getHistoryLimit, setHistoryLimit, saveError,
  } = useProfiles(initialProfileId);
  // Undefined means the initial reads are pending. Null means no saved profile was selected.
  const startupProfile = settingsLoaded && profilesLoaded
    ? profiles.find(profile => profile.id === initialProfileId) ?? null
    : undefined;
  const { inputs, setInputs, saveGlobalPension, defaultPensionSources, inputsLoaded, loadFailure } = useRetirementData(startupProfile);
  const dataReady = settingsLoaded && inputsLoaded && profilesLoaded;
  const [activeProfileId, setActiveProfileId] = useState(lastLoadedProfileId || null);
  const [monthlyBudget, setMonthlyBudget] = useState(null);

  useEffect(() => {
    setActiveProfileId(lastLoadedProfileId || null);
  }, [lastLoadedProfileId]);

  const [capeRatio, setCapeRatio] = useState(33.5);
  const [capeIsLive, setCapeIsLive] = useState(false);
  const chatInputs = useMemo(() => ({ ...inputs, capeRatio, capeIsLive }), [inputs, capeRatio, capeIsLive]);
  useEffect(() => {
    import('./utils/cape').then(({ fetchCurrentCAPE }) => {
      fetchCurrentCAPE().then(({ value, live }) => {
        setCapeRatio(value);
        setCapeIsLive(live);
      });
    });
  }, []);

  const sharedInputs = useDeepCompareMemo(projectionContext(inputs, settings, language, capeRatio, defaultPensionSources));

  // Core calculation pipeline (projection, goal-seek, simulation)
  const {
    results,
    displaySnapshot,
    simulationResults,
    simulationProgress, stopSimulation, retrySimulation,
    validationError,
    simulationError,
    isCalculating,
    dismissSimulationError,
    goalSeekWithdrawal,
    memoizedDebouncedInputs
  } = useCalculation(
    useMemo(() => ({ ...inputs, ...sharedInputs }), [inputs, sharedInputs]),
    settings,
    { enabled: dataReady }
  );

  useEffect(() => {
    if (!settingsLoaded || !inputsLoaded) {
      setStartupDelayDone(false);
      return undefined;
    }

    // Dismiss splash as soon as ResultsDashboard chunk finishes preloading
    // (capped at 450ms so a slow chunk never stalls the splash).
    let cancelled = false;
    const finish = () => { if (!cancelled) setStartupDelayDone(true); };
    const timeoutId = setTimeout(finish, 450);
    preloadResultsDashboard().then(() => {
      clearTimeout(timeoutId);
      finish();
    });
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [inputsLoaded, settingsLoaded]);

  // Sync calculation results to sessionStorage so smart alerts can read them
  useEffect(() => {
    try {
      if (!results) {
        setTriggeredSmartAlerts([]);
        sessionStorage.removeItem('rc-calc-summary');
        window.dispatchEvent(new Event('rc-calc-updated'));
        return;
      }
      const inp = memoizedDebouncedInputs || {};
      const currentAge = parseFloat(inp.currentAge) || null;
      const retirementStartAge = parseFloat(inp.retirementStartAge) || null;
      const retirementTargetDate = (currentAge && retirementStartAge && retirementStartAge >= currentAge)
        ? getProjectedAgeDate(retirementStartAge, currentAge, inp.birthdate, inp.manualAge)
        : null;
      const retirementDate = retirementTargetDate ? retirementTargetDate.toISOString() : null;
      sessionStorage.setItem('rc-calc-summary', JSON.stringify({
        balanceAtRetirement: results.balanceAtRetirement ?? null,
        balanceAtEnd: results.balanceAtEnd ?? null,
        surplus: results.surplus ?? null,
        pvOfDeficit: results.pvOfDeficit ?? null,
        pvOfCapitalPreservation: results.pvOfCapitalPreservation ?? null,
        ranOutAtAge: results.ranOutAtAge ?? null,
        requiredCapitalAtRetirement: results.requiredCapitalAtRetirement ?? null,
        requiredCapitalForPerpetuity: results.requiredCapitalForPerpetuity ?? null,
        initialNetWithdrawal: results.initialNetWithdrawal ?? null,
        averageNetWithdrawal: results.averageNetWithdrawal ?? null,
        maxSustainableNetWithdrawal: results.maxSustainableNetWithdrawal ?? null,
        // Pension income at NI start age (67)
        pensionGrossAtNI: results.incomeAtNIStart?.totalGross ?? null,
        pensionNetAtNI: results.incomeAtNIStart?.totalNet ?? null,
        pensionWorkAtNI: results.incomeAtNIStart?.workIncome ?? null,
        pensionNonWorkAtNI: results.incomeAtNIStart?.nonWorkIncome ?? null,
        niThreshold: results.niThreshold ?? null,
        // Inputs
        monthlyNetIncomeDesired: parseFloat(inp.monthlyNetIncomeDesired) || 0,
        retirementStartAge,
        retirementEndAge: parseFloat(inp.retirementEndAge) || null,
        currentAge,
        monthlyContribution: parseFloat(inp.monthlyContribution) || 0,
        retirementDate,
      }));
      window.dispatchEvent(new Event('rc-calc-updated'));
    } catch {}
  }, [results, memoizedDebouncedInputs]);

  const [aiResponse, setAiResponse] = useState(null);
  const aiResults = results && aiResponse?.projection === results ? aiResponse.value : null;
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(null);
  const [selectedProfileIds, setSelectedProfileIds] = useState([]);

  // Sensitivity analysis state (for mathematical mode)
  const [showInterestSensitivity, setShowInterestSensitivity] = useState(false);
  const [showIncomeSensitivity, setShowIncomeSensitivity] = useState(false);
  const [showAgeSensitivity, setShowAgeSensitivity] = useState(false);
  const [isSummaryFullWidth, setIsSummaryFullWidth] = useState(false);

  // Rate limiting hook
  const {
    checkRateLimit,
    recordCall,
  } = useRateLimit(currentUser?.uid || 'guest');

  const handleUpdateFiscalData = useCallback((data) => {
    dispatchSettings({ type: SETTINGS_ACTIONS.SET_FISCAL_DATA, payload: data });
  }, [dispatchSettings, SETTINGS_ACTIONS.SET_FISCAL_DATA]);
  const handleOpenProfileHistory = useCallback(() => {
    setProfileHistoryStartAdding(false);
    setShowProfileHistory(true);
  }, []);
  const handleOpenActualsCheckIn = useCallback(() => {
    setProfileHistoryStartAdding(true);
    setShowProfileHistory(true);
  }, []);
  const handleOpenLifeEvents = useCallback(() => {
    setIsSummaryFullWidth(false);
    dispatchSettings({ type: SETTINGS_ACTIONS.SET_ACTIVE_VIEW, payload: 'events' });
  }, [dispatchSettings, SETTINGS_ACTIONS.SET_ACTIVE_VIEW]);
  const aiAbortRef = useRef(null);

  // UI State
  const [showModelsManager, setShowModelsManager] = useState(false);
  const [showProfileHistory, setShowProfileHistory] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [profileHistoryStartAdding, setProfileHistoryStartAdding] = useState(false);
  // Close settings when user session changes (login/logout)
  useEffect(() => { setShowModelsManager(false); }, [currentUser?.uid]);

  // Refs to read current mode/view without stale closure in the command handler
  const calculationModeRef = useRef(settings.calculationMode);
  useEffect(() => { calculationModeRef.current = settings.calculationMode; }, [settings.calculationMode]);
  const activeViewRef = useRef(settings.activeView);
  useEffect(() => { activeViewRef.current = settings.activeView; }, [settings.activeView]);

  // Command palette handler (Ctrl+/)
  useEffect(() => {
    const handler = (e) => {
      const id = e.detail;
      const inPlanning = calculationModeRef.current === 'planning';

      // Helper: if currently in planning mode, switch to mathematical then re-fire the command
      const ensureResultsMode = (targetId) => {
        if (inPlanning) {
          dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'mathematical' });
          setTimeout(() => window.dispatchEvent(new CustomEvent('app:command', { detail: targetId })), 350);
          return true; // handled via re-fire
        }
        return false;
      };

      // Calculation modes
      if (id === 'mode:mathematical') dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'mathematical' });
      if (id === 'mode:planning')     dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'planning' });
      if (id === 'mode:simulations')  dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'simulations' });
      if (id === 'mode:compare')      dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'compare' });
      // mode:ai — switch mode then also select the insights tab
      if (id === 'mode:ai') {
        dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'ai' });
        setTimeout(() => window.dispatchEvent(new CustomEvent('app:command', { detail: 'tab:insights' })), 350);
      }

      // Input-side
      if (id === 'open:lifeEvents')   dispatchSettings({ type: SETTINGS_ACTIONS.SET_ACTIVE_VIEW, payload: 'events' });

      // Tab commands — ResultsDashboard handles these, but only when mounted (not in planning mode)
      if (id === 'tab:results' || id === 'tab:summary' || id === 'tab:insights' || id === 'tab:budget') {
        ensureResultsMode(id);
        // If NOT in planning mode, ResultsDashboard's own listener handles it
      }

      // Results-side modals — need ResultsDashboard mounted
      if (['open:pension', 'open:fiscal', 'open:amortization', 'open:accumulationBreakdown', 'open:levers',
           'open:taxEfficiency', 'open:strategyComparison', 'open:withdrawalFrequency', 'open:ageHorizon', 'open:journey', 'open:totalBalances', 'open:inflationCheck',
           'open:sensitivityRange', 'open:heatmap',
           'open:budgetAI', 'open:budgetStats', 'open:budgetFixedVar', 'open:budgetLocations'].includes(id)) {
        ensureResultsMode(id);
        // ResultsDashboard's own app:command listener handles the actual modal
      }

      // Input-side modals — ensure InputForm is mounted (exit planning/events view if needed)
      if (['open:incomeSchedule', 'open:additionalIncome', 'open:scenario', 'open:variableRates', 'open:safeBucket'].includes(id)) {
        if (activeViewRef.current === 'events') {
          dispatchSettings({ type: SETTINGS_ACTIONS.SET_ACTIVE_VIEW, payload: 'inputs' });
          setTimeout(() => window.dispatchEvent(new CustomEvent('app:command', { detail: id })), 150);
          return;
        }
        ensureResultsMode(id);
      }

      // Sensitivity — set flag directly; but ResultsDashboard must be mounted to show it
      if (id === 'open:sensitivity:interest') {
        if (!ensureResultsMode(id)) setShowInterestSensitivity(true);
      }
      if (id === 'open:sensitivity:income') {
        if (!ensureResultsMode(id)) setShowIncomeSensitivity(true);
      }
      if (id === 'open:sensitivity:age') {
        if (!ensureResultsMode(id)) setShowAgeSensitivity(true);
      }

      // Checklist overview — switch to planning mode first, then signal once component mounts
      if (id === 'open:checklistOverview') {
        dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'planning' });
        setTimeout(() => window.dispatchEvent(new CustomEvent('app:openChecklistOverview')), 400);
      }
      // App-level
      if (id === 'open:models')       setShowModelsManager(true);
      if (id === 'open:chat')         setChatOpen(true);
      if (id === 'open:profileHistory') setShowProfileHistory(true);
      if (id === 'open:diagnostics') setShowDiagnostics(true);
    };
    window.addEventListener('app:command', handler);
    return () => window.removeEventListener('app:command', handler);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Helper to format rate limit messages
  const formatLimitMessage = useCallback((limitCheck) => {
    if (!limitCheck || limitCheck.allowed) return null;
    const { reason, resetTime, limit } = limitCheck;
    if (reason === 'minute') {
      const secondsLeft = Math.ceil((resetTime.getTime() - Date.now()) / 1000);
      return t('rateLimitMinute').replace('{seconds}', secondsLeft);
    } else if (reason === 'hour') {
      const timeStr = resetTime.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
      return t('rateLimitHour').replace('{limit}', limit).replace('{time}', timeStr);
    } else if (reason === 'day') {
      return t('rateLimitDay').replace('{limit}', limit);
    }
    return t('rateLimitReached');
  }, [t, language]);

  // Validate AI Model on load/change (fix for persisted invalid models)
  useEffect(() => {
    const availableModels = getAvailableModels(settings.aiProvider, settings.aiModelsOverride);
    const isModelValid = availableModels.some(m => m.id === settings.aiModel);

    if (!isModelValid && availableModels.length > 0) {

      dispatchSettings({ type: SETTINGS_ACTIONS.SET_AI_MODEL, payload: availableModels[0].id });
    }
  }, [
    settings.aiProvider,
    settings.aiModel,
    settings.aiModelsOverride,
    dispatchSettings,
    SETTINGS_ACTIONS.SET_AI_MODEL,
  ]);

  // Clear AI error when switching calculation modes
  useEffect(() => {
    setAiError(null);
  }, [settings.calculationMode]);

  // An AI response belongs to one projection and provider only.
  useEffect(() => {
    setAiResponse(null);
    setAiError(null);
    setAiLoading(false);
    return () => { aiAbortRef.current?.abort(); };
  }, [results, settings.aiProvider, settings.aiModel, settings.apiKeyOverride]);

  // Handle navigation from reminders to items
  useEffect(() => {
    const handleNav = (e) => {
        const { source, id } = e.detail;
        if (source === 'checklist') {
            if (settings.calculationMode !== 'planning') {
                 dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'planning' });
            }
            setTimeout(() => window.dispatchEvent(new CustomEvent('rc-scroll-to-checklist-item', { detail: { id } })), 100);
        } else if (isLifeEventSource(source)) {
            if (settings.activeView !== 'events') {
                 dispatchSettings({ type: SETTINGS_ACTIONS.SET_ACTIVE_VIEW, payload: 'events' });
            }
            setTimeout(() => window.dispatchEvent(new CustomEvent('rc-open-life-event', { detail: { id } })), 150);
        } else if (source === 'budget') {
            if (settings.calculationMode === 'planning') {
                 dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: 'mathematical' });
            }
            setTimeout(() => {
                window.dispatchEvent(new Event('rc-open-budget-tab'));
                setTimeout(() => window.dispatchEvent(new CustomEvent('rc-scroll-to-budget-item', { detail: { id } })), 200);
            }, 100);
        }
    };
    window.addEventListener('rc-navigate-to-item', handleNav);
    return () => window.removeEventListener('rc-navigate-to-item', handleNav);
  }, [settings.calculationMode, settings.activeView, dispatchSettings, SETTINGS_ACTIONS]);

  useEffect(() => {
    const handleLifeEventReminderConfirm = (e) => {
      const { id, source } = e.detail || {};
      if (!isLifeEventSource(source)) return;

      setInputs(prev => {
        const lifeEvents = prev.lifeEvents || [];
        let hasChanges = false;

        const nextLifeEvents = lifeEvents.map(event => {
          if (String(event.id) !== String(id) || !event.reminder) return event;
          hasChanges = true;
          return { ...event, reminder: null };
        });

        return hasChanges ? { ...prev, lifeEvents: nextLifeEvents } : prev;
      });
    };

    window.addEventListener('rc-reminder-confirmed', handleLifeEventReminderConfirm);
    return () => window.removeEventListener('rc-reminder-confirmed', handleLifeEventReminderConfirm);
  }, [setInputs]);

  // Effect to update linked events when retirement ages change
  useEffect(() => {
    setInputs(prev => {
      const { currentAge, retirementStartAge, retirementEndAge, birthdate, lifeEvents } = prev;

      if (!lifeEvents || lifeEvents.length === 0) return prev;

      let hasChanges = false;
      const newEvents = lifeEvents.map(event => {
        if (!event.linkedTo) return event;

        let targetAge;
        if (event.linkedTo === 'retirementStart') targetAge = parseFloat(retirementStartAge);
        else if (event.linkedTo === 'retirementEnd') targetAge = parseFloat(retirementEndAge);
        else return event;

        if (isNaN(targetAge)) return event;

        const targetDate = getProjectedAgeDate(targetAge, currentAge, birthdate, prev.manualAge);
        if (!targetDate) return event;
        const newYear = targetDate.getFullYear();
        const newMonth = targetDate.getMonth() + 1;

        // Check if change needed
        if (event.startDate.year !== newYear || event.startDate.month !== newMonth) {
          hasChanges = true;
          return {
            ...event,
            startDate: { year: newYear, month: newMonth },
            reminder: event.reminder
              ? { ...event.reminder, date: buildLifeEventReminderDate(newYear, newMonth) }
              : event.reminder
          };
        }
        return event;
      });

      if (hasChanges) {
        return { ...prev, lifeEvents: newEvents };
      }
      return prev;
    });
  // Use debounced values so this fires once after the user stops typing, not on every keystroke.
  }, [memoizedDebouncedInputs.retirementStartAge, memoizedDebouncedInputs.retirementEndAge, memoizedDebouncedInputs.currentAge, memoizedDebouncedInputs.birthdate, setInputs, buildLifeEventReminderDate]);

  // Sync selected selectedProfileIds with available profiles (cleanup deleted profiles)
  useEffect(() => {
    setSelectedProfileIds(prev => prev.filter(id => profiles.some(p => p.id === id)));
  }, [profiles]);

  // AI Insights — hash-based session cache: computeInsightsHash(inputs) → insights object.
  // The cache ref never triggers re-renders; React state (aiInsightsData) drives the UI.
  const [aiInsightsData, setAiInsightsData] = useState(null);
  const insightsCacheRef = useRef({});

  // When debounced inputs change: restore cached insights or clear.
  // Idempotent (pure lookup) → safe in React StrictMode.
  useEffect(() => {
    setAiInsightsData(insightsCacheRef.current[computeInsightsHash(memoizedDebouncedInputs)] ?? null);
  }, [memoizedDebouncedInputs]);

  // One-time startup: seed cache from the active profile's saved insights.
  // Uses profile.data (not memoizedDebouncedInputs) to avoid the 300ms debounce timing gap.
  const startupInsightsCachedRef = useRef(false);
  useEffect(() => {
    if (startupInsightsCachedRef.current) return;
    if (!inputsLoaded || !activeProfileId) return;
    const profile = profiles.find(p => p.id === activeProfileId);
    if (!profile) return;
    startupInsightsCachedRef.current = true;
    if (profile.aiInsights) {
      const hasHash = typeof profile.aiInsights === 'object' && profile.aiInsights !== null && 'hash' in profile.aiInsights && 'data' in profile.aiInsights;
      const data = hasHash ? profile.aiInsights.data : profile.aiInsights;
      
      let hash;
      if (hasHash) {
        hash = profile.aiInsights.hash;
      } else if (profile.data) {
        // Legacy fallback: merge global pension sources from loaded inputs to construct best guess hash
        const baseInputsForHash = {
          ...profile.data,
          pensionIncomeSources: inputs.pensionIncomeSources || [],
          pensionInterestRate: inputs.pensionInterestRate ?? 4
        };
        hash = computeInsightsHash({ ...baseInputsForHash, language, fourPercentMode: settings.fourPercentMode });
      }
      
      if (hash && data) {
        insightsCacheRef.current[hash] = data;
        
        // Also cache under the current computed hash to prevent invalidation due to dynamic age changes or old/mismatched hashes
        if (profile.data) {
          const baseInputsForHash = {
            ...profile.data,
            pensionIncomeSources: inputs.pensionIncomeSources || [],
            pensionInterestRate: inputs.pensionInterestRate ?? 4
          };
          const currentComputedHash = computeInsightsHash({ ...baseInputsForHash, language, fourPercentMode: settings.fourPercentMode });
          insightsCacheRef.current[currentComputedHash] = data;
        }
        
        setAiInsightsData(data);
      }
    }
  }, [inputsLoaded, activeProfileId, profiles, language, settings.fourPercentMode, inputs.pensionIncomeSources, inputs.pensionInterestRate]);

  // Called by ProfileManager when loading/reloading a profile.
  // Seeds the cache immediately (no debounce wait) and shows insights right away.
  const handleLoad = useCallback((profileInputs, profileInsights) => {
    if (profileInsights) {
      const hasHash = typeof profileInsights === 'object' && profileInsights !== null && 'hash' in profileInsights && 'data' in profileInsights;
      const data = hasHash ? profileInsights.data : profileInsights;
      const hash = hasHash ? profileInsights.hash : computeInsightsHash({ ...profileInputs, language, fourPercentMode: settings.fourPercentMode });
      insightsCacheRef.current[hash] = data;
      
      // Also cache under the current computed hash to prevent invalidation due to dynamic age changes or old/mismatched hashes
      const currentComputedHash = computeInsightsHash({ ...profileInputs, language, fourPercentMode: settings.fourPercentMode });
      insightsCacheRef.current[currentComputedHash] = data;
      
      setAiInsightsData(data);
    } else {
      setAiInsightsData(null);
    }
    setInputs(profileInputs);
  }, [setInputs, language, settings.fourPercentMode]);

  // Restore a past profile version into the form (from ProfileHistoryModal).
  // Loads the historical snapshot but preserves the current global-pension context,
  // mirroring how ProfileManager merges pension data on profile load. The restored
  // values show as unsaved changes until the user updates the profile.
  const handleRestoreVersion = useCallback((versionData) => {
    if (!versionData) return;
    const restoredSources = Array.isArray(versionData.pensionIncomeSources) && versionData.pensionIncomeSources.length > 0
      ? versionData.pensionIncomeSources
      : (inputs?.pensionIncomeSources || defaultPensionSources || []);
    const payload = mergeGlobalPensionFields(
      { ...versionData, pensionIncomeSources: restoredSources },
      inputs
    );
    handleLoad(payload, null);
  }, [inputs, defaultPensionSources, handleLoad]);

  // Save insights to the active profile, update state, and populate the cache.
  const handleSetAiInsights = useCallback((data) => {
    const hash = computeInsightsHash(memoizedDebouncedInputs);
    if (data) insightsCacheRef.current[hash] = data;
    setAiInsightsData(data);
    if (data && activeProfileId) {
      updateProfileInsights(activeProfileId, { data, hash });
    }
  }, [memoizedDebouncedInputs, activeProfileId, updateProfileInsights]);

  // ── Alerts ──────────────────────────────────────────────────────────────
  const disabledAlerts = useMemo(() => settings.disabledAlerts || [], [settings.disabledAlerts]);
  const toggleAlert = (id) => {
    const next = disabledAlerts.includes(id)
      ? disabledAlerts.filter(a => a !== id)
      : [...disabledAlerts, id];
    dispatchSettings({ type: SETTINGS_ACTIONS.SET_DISABLED_ALERTS, payload: next });
  };

  const alerts = useMemo(() => {
    if (!results || !memoizedDebouncedInputs) return [];
    const inp = memoizedDebouncedInputs;
    const isHe = language === 'he';
    const cur = inp.currency || '₪';
    const retAge = parseFloat(inp.retirementStartAge) || 67;
    const endAge = parseFloat(inp.retirementEndAge) || 85;
    const curAge = parseFloat(inp.currentAge) || 30;
    const desired = parseFloat(inp.monthlyNetIncomeDesired) || 0;
    const list = [];

    // 1. A planned payment cannot be covered, including in the final month.
    if (results.ranOutAtAge != null) {
      list.push({
        id: 'ran_out',
        severity: 'critical',
        text: isHe
          ? `צפוי מחסור במימון בגיל ${+results.ranOutAtAge.toFixed(2)}`
          : `Projected funding shortfall at age ${+results.ranOutAtAge.toFixed(2)}`,
      });
    }

    // 2. Significant capital deficit at retirement
    if (results.surplus != null && results.surplus < 0) {
      const deficit = Math.abs(Math.round(results.surplus));
      list.push({
        id: 'capital_deficit',
        severity: 'critical',
        text: isHe
          ? `חסר הון של ${cur}${deficit.toLocaleString()} ביום הפרישה`
          : `Capital shortfall of ${cur}${deficit.toLocaleString()} at retirement`,
      });
    }

    // 3. Withdrawal significantly below desired
    if (desired > 0 && results.initialNetWithdrawal > 0) {
      const gap = desired - results.initialNetWithdrawal;
      const pct = gap / desired;
      if (pct > 0.1) {
        list.push({
          id: 'withdrawal_gap',
          severity: 'warning',
          text: isHe
            ? `משיכה חודשית נמוכה ב-${cur}${Math.round(gap).toLocaleString()} מהיעד (${Math.round(pct * 100)}%)`
            : `Monthly withdrawal ${cur}${Math.round(gap).toLocaleString()} below target (${Math.round(pct * 100)}%)`,
        });
      }
    }

    // 4. Short planning horizon — suppress if there's a continuous pension income beyond end age
    if (endAge < 85) {
      const pensionSources = inp.pensionIncomeSources || [];
      const hasContinuousIncomeAtEnd = pensionSources.some(s =>
        s.enabled !== false &&
        !s.isLumpSum &&
        (s.startAge == null || s.startAge <= endAge) &&
        (s.endAge == null || s.endAge > endAge)
      );
      if (!hasContinuousIncomeAtEnd) {
        list.push({
          id: 'short_horizon',
          severity: 'info',
          text: isHe
            ? `גיל סיום ${endAge} — שקול להאריך לפחות עד גיל 85`
            : `End age ${endAge} — consider extending to at least 85`,
        });
      }
    }

    // 5. Late retirement start
    if (retAge > 70) {
      list.push({
        id: 'late_retirement',
        severity: 'info',
        text: isHe
          ? `גיל פרישה ${retAge} — תקופת הצבירה קצרה משמעותית`
          : `Retirement at ${retAge} — significantly shorter accumulation period`,
      });
    }

    // 6. Very short time to retirement
    if (retAge - curAge < 5 && retAge > curAge) {
      list.push({
        id: 'near_retirement',
        severity: 'warning',
        text: isHe
          ? `${Math.round(retAge - curAge)} שנים בלבד עד הפרישה — בדוק שהחיסכון מספיק`
          : `Only ${Math.round(retAge - curAge)} years to retirement — verify savings sufficiency`,
      });
    }

    return list.filter(a => !disabledAlerts.includes(a.id));
  }, [results, memoizedDebouncedInputs, language, disabledAlerts]);

  // Recheck scroll arrows whenever the alert list changes
  useEffect(() => {
    const id = setTimeout(updateAlertArrows, 50);
    return () => clearTimeout(id);
  }, [alerts, triggeredSmartAlerts, updateAlertArrows]);
  // ────────────────────────────────────────────────────────────────────────

  const profileResults = useProfileComparison(
    settings.calculationMode === 'compare', selectedProfileIds, profiles, sharedInputs
  );

  // Manual AI Calculation Handler
  const handleAiCalculate = useCallback(async () => {
    if (!results) return;
    // Check rate limit BEFORE calling API
    const limitCheck = checkRateLimit();
    if (!limitCheck.allowed) {
      const message = formatLimitMessage(limitCheck);
      setAiError(message);
      return;
    }

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setAiLoading(true);
    setAiError(null);
    try {
      const { calculateRetirementWithAI } = await import('./utils/ai-calculator');
      if (controller.signal.aborted) return;
      const result = await calculateRetirementWithAI(inputs, settings.aiProvider, settings.aiModel, settings.apiKeyOverride, results, t, { signal: controller.signal });
      if (controller.signal.aborted) return;

      // Record successful call
      recordCall(settings.aiProvider, settings.aiModel);

      setAiResponse({ projection: results, value: result });
    } catch (error) {
      if (error.name === 'AbortError' || controller.signal.aborted) return;
      console.error("AI Error:", error);
      const message = error.message || '';
      const isRawJsonParseError = /Expected .+ in JSON at position|JSON\.parse|malformed JSON/i.test(message);
      setAiError(isRawJsonParseError ? t('errorJsonParse') : (message || t('unknownError')));
    } finally {
      if (aiAbortRef.current === controller) {
        setAiLoading(false);
      }
    }
  }, [checkRateLimit, formatLimitMessage, inputs, settings.aiProvider, settings.aiModel, settings.apiKeyOverride, results, recordCall, t]);

  const toggleLanguage = () => {
    setLanguage(prev => prev === 'en' ? 'he' : 'en');
  };

  const hasCalculableStartupInputs = isValidAgeSequence(inputs);
  const startupCalculationReady = !hasCalculableStartupInputs || (!isCalculating && (Boolean(results) || Boolean(validationError)));
  const isAppReady = dataReady && startupDelayDone && (hasCompletedInitialLoad || startupCalculationReady);

  // Set hasCompletedInitialLoad to true once the app becomes ready for the first time
  React.useEffect(() => {
    if (isAppReady && !hasCompletedInitialLoad) {
      setHasCompletedInitialLoad(true);
    }
  }, [isAppReady, hasCompletedInitialLoad]);

  // Reset initial load status when inputs or settings are unloaded (e.g., on logout)
  React.useEffect(() => {
    if (!settingsLoaded || !inputsLoaded) {
      setHasCompletedInitialLoad(false);
      setSplashRemoved(false);
    }
  }, [settingsLoaded, inputsLoaded]);

  // Remove the splash overlay from the DOM only after its CSS fade-out completes.
  // Block body scroll while the overlay is present so the scrollbar never appears
  // during startup and causes a layout jump inside the fixed overlay.
  // Block body scroll synchronously (before paint) while the splash overlay is
  // present — useLayoutEffect fires before the browser draws, so the scrollbar
  // never has a chance to appear and shift the spinner position.
  React.useLayoutEffect(() => {
    if (!splashRemoved) {
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = ''; };
    }
  }, [splashRemoved]);

  // Fade-out timing and splash lifecycle (runs after paint — no visual impact).
  React.useEffect(() => {
    if (isAppReady && !splashRemoved) {
      const t = setTimeout(() => setSplashRemoved(true), 350);
      return () => clearTimeout(t);
    }
  }, [isAppReady, splashRemoved]);

  if (!dataReady) {
    const failure = loadFailure || (settingsLoadFailed ? 'settings' : profilesLoadFailed ? 'profiles' : null);
    if (!failure) return <div className="fixed inset-0"><StartupSplash t={t} language={language} theme={theme} /></div>;
    const reason = {
      pension: ['טעינת נתוני הפנסיה נכשלה', 'Could not load pension data'],
      settings: ['טעינת ההגדרות נכשלה', 'Could not load settings'],
      profiles: ['טעינת הפרופילים נכשלה', 'Could not load profiles'],
      data: ['טעינת הנתונים נכשלה', 'Could not load your data'],
    }[failure];
    return (
      <main dir={translations[language].dir} className="min-h-screen grid place-items-center p-6 bg-slate-950 text-white">
        <div role="alert" className="max-w-sm text-center space-y-4">
          <h1 className="text-xl font-bold">{reason[language === 'he' ? 0 : 1]}</h1>
          <p>{language === 'he' ? 'כדי למנוע דריסה של נתונים שמורים, המחשבון ייפתח רק לאחר טעינה מלאה.' : 'To protect your saved data, the calculator will open once loading succeeds.'}</p>
          <button className="rounded-lg px-5 py-2 bg-blue-600 hover:bg-blue-500" onClick={onRetry}>{language === 'he' ? 'ניסיון חוזר' : 'Retry'}</button>
          <button className="block mx-auto underline" onClick={logout}>{language === 'he' ? 'התנתקות' : 'Sign out'}</button>
        </div>
      </main>
    );
  }

  return (
    <div className={`min-h-screen ${theme === 'light' ? 'bg-slate-100 text-slate-900' : 'bg-gradient-to-br from-gray-900 to-blue-900 text-slate-100'} p-2 md:p-4 pb-[18px]`} dir={translations[language].dir}>
      {profilesLoadFailed && (
        <div role="alert" className="text-center rounded-lg bg-amber-100 text-amber-950 p-3">
          {language === 'he' ? 'סנכרון הפרופילים הופסק. ייתכן שהרשימה אינה עדכנית.' : 'Profile sync stopped. The list may be outdated.'}
          <button className="ms-3 underline" onClick={retryProfiles}>{language === 'he' ? 'חידוש הסנכרון' : 'Reconnect'}</button>
        </div>
      )}
      <div className="max-w-7xl mx-auto">
        <header className="flex flex-col md:flex-row justify-between items-center gap-4">
          <div>
            <h1 className={`text-4xl font-bold mb-2 tracking-tight ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>
              {t('appTitle')}
            </h1>
            <p className={`text-lg relative -top-[4px] ${theme === 'light' ? 'text-blue-600' : 'text-blue-200'}`}>
              {t('appSubtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3">
            <ReminderBell id="reminder-bell" t={t} language={language} isLight={theme === 'light'} activeProfileId={activeProfileId} />
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('app:openCommandPalette'))}
              className={`px-3 py-2 rounded-lg backdrop-blur-sm transition-colors text-sm h-10 ${theme === 'light' ? 'bg-white border border-gray-200 text-slate-700 hover:bg-gray-50 shadow-sm' : 'bg-white/10 hover:bg-white/20 text-white'}`}
              title={language === 'he' ? 'חיפוש מהיר (Ctrl+Q)' : 'Quick Search (Ctrl+Q)'}
              aria-label={language === 'he' ? 'חיפוש מהיר' : 'Quick Search'}
            >
              <Search size={18} />
            </button>
            {settings.aiProvider && (
              <button
                onClick={() => setChatOpen(v => !v)}
                className={`px-3 py-2 rounded-lg backdrop-blur-sm transition-colors text-sm h-10 ${chatOpen ? (theme === 'light' ? 'bg-blue-100 border border-blue-300 text-blue-700 shadow-sm' : 'bg-blue-600/30 text-blue-300') : (theme === 'light' ? 'bg-white border border-gray-200 text-slate-700 hover:bg-gray-50 shadow-sm' : 'bg-white/10 hover:bg-white/20 text-white')}`}
                title={language === 'he' ? 'שאל את היועץ' : 'Ask your advisor'}
              >
                <MessageCircle size={18} />
              </button>
            )}
            <UserMenu t={t} />
            <ThemeToggle t={t} />
            <ZoomToggle />
            <button
              onClick={() => setShowModelsManager(true)}
              className={`px-3 py-2 rounded-lg backdrop-blur-sm transition-colors text-sm h-10 ${theme === 'light' ? 'bg-white border border-gray-200 text-slate-700 hover:bg-gray-50 shadow-sm' : 'bg-white/10 hover:bg-white/20 text-white'}`}
              title={t('manageModels')}
            >
              <Settings size={18} />
            </button>
            <button
              onClick={toggleLanguage}
              className={`px-4 py-2 rounded-lg backdrop-blur-sm transition-colors font-medium h-10 ${theme === 'light' ? 'bg-white border border-gray-200 text-slate-700 hover:bg-gray-50 shadow-sm' : 'bg-white/10 hover:bg-white/20 text-white'}`}
            >
              {language === 'en' ? '🇮🇱 Hebrew' : '🇺🇸 English'}
            </button>
          </div>
        </header>

        {/* ── Alert bar — always LTR internally so arrows/scroll are predictable ── */}
        <div className="flex items-center gap-1 py-1" dir="ltr">
          {/* Left arrow */}
          <button
            onClick={() => scrollAlerts(-1)}
            className={`shrink-0 transition-opacity ${canScrollLeft ? 'opacity-60 hover:opacity-100' : 'opacity-0 pointer-events-none'} ${theme === 'light' ? 'text-slate-500' : 'text-white/60'}`}
            aria-hidden={!canScrollLeft}
          >
            <ChevronLeft size={14} />
          </button>

          {/* Scrollable badges — dir switches for RTL so first item is on the right in Hebrew */}
          <div
            ref={alertsScrollRef}
            onScroll={updateAlertArrows}
            dir={language === 'he' ? 'rtl' : 'ltr'}
            className="flex items-center gap-2 flex-1 min-w-0 py-1"
            style={{ overflowX: 'scroll', scrollbarWidth: 'none' }}
          >
            {settingsLoaded && inputsLoaded && alerts.map(alert => (
              <div
                key={alert.id}
                className={`shrink-0 flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border font-medium ${
                  alert.severity === 'critical'
                    ? (theme === 'light' ? 'bg-red-50 border-red-300 text-red-700' : 'bg-red-900/30 border-red-500/50 text-red-300')
                    : alert.severity === 'warning'
                    ? (theme === 'light' ? 'bg-amber-50 border-amber-300 text-amber-700' : 'bg-amber-900/30 border-amber-500/50 text-amber-300')
                    : (theme === 'light' ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-blue-900/30 border-blue-500/50 text-blue-300')
                }`}
              >
                {alert.severity === 'critical' ? <AlertTriangle size={11} /> : alert.severity === 'warning' ? <AlertTriangle size={11} /> : <Info size={11} />}
                <span className="whitespace-nowrap">{alert.text}</span>
                <button
                  onClick={() => toggleAlert(alert.id)}
                  className="opacity-50 hover:opacity-100 transition-opacity ms-0.5"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
            {results && triggeredSmartAlerts.map(alert => (
              <div
                key={`smart-${alert.id}`}
                className={`shrink-0 flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border font-medium ${
                  theme === 'light' ? 'bg-amber-50 border-amber-300 text-amber-700' : 'bg-amber-900/30 border-amber-500/50 text-amber-300'
                }`}
              >
                <AlertTriangle size={11} />
                <span className="whitespace-nowrap">{alert.label}</span>
                <button
                  onClick={() => window.dispatchEvent(new CustomEvent('rc-smart-alert-disable', { detail: { id: alert.id } }))}
                  className="opacity-50 hover:opacity-100 transition-opacity ms-0.5"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>

          {/* Right arrow (scroll toward end) */}
          <button
            onClick={() => scrollAlerts(1)}
            className={`shrink-0 transition-opacity ${canScrollRight ? 'opacity-60 hover:opacity-100' : 'opacity-0 pointer-events-none'} ${theme === 'light' ? 'text-slate-500' : 'text-white/60'}`}
            aria-hidden={!canScrollRight}
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">

          <div className={`${isSummaryFullWidth && settings.calculationMode !== 'planning' ? 'hidden' : 'lg:col-span-4 flex flex-col'} border rounded-2xl pt-4 px-4 pb-2.5 shadow-xl relative z-20 overflow-hidden min-h-[700px] ${theme === 'light' ? 'bg-white border-slate-200 text-slate-900' : 'bg-white/10 backdrop-blur-md border-white/20'}`} onFocus={preloadResultsDashboard} onPointerEnter={preloadResultsDashboard}>
            <ProfileManager
              previewContext={sharedInputs}
              onSaveSingleChange={saveSingleChange}
              onApplyChange={(field, value) => setInputs(prev => ({ ...prev, [field]: value }))}
              currentInputs={inputs}
              onLoad={handleLoad}
              t={t}
              language={language}
              profiles={profiles}
              onSaveProfile={saveProfile}
              onUpdateProfile={updateProfile}
              onRenameProfile={renameProfile}
              onDeleteProfile={deleteProfile}
              onProfileLoad={markProfileAsLoaded}
              onActiveProfileChange={setActiveProfileId}
              lastLoadedProfileId={lastLoadedProfileId}
              defaultPensionSources={defaultPensionSources}
            />
            <div className={`my-1 border-t flex-shrink-0 ${theme === 'light' ? 'border-slate-200' : 'border-white/10'}`}></div>
            <div className="flex-1 flex flex-col min-h-0">
            <InputForm
              monthlyBudget={monthlyBudget}
              fiscalUpdatedAt={settings.fiscalParametersUpdatedAt}
              inputs={inputs}
              setInputs={setInputs}
              t={t}
              language={language}
              grossWithdrawal={
                goalSeekWithdrawal == null && inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC && simulationResults
                  ? simulationResults.initialGrossWithdrawal
                  : results?.initialGrossWithdrawal
              }
              netWithdrawal={
                goalSeekWithdrawal == null && inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC && simulationResults
                  ? simulationResults.initialNetWithdrawal
                  : (inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.VPW || inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.CAPE)
                    ? results?.averageNetWithdrawal
                    : results?.initialNetWithdrawal
              }
              capeRatio={capeRatio}
              capeIsLive={capeIsLive}
              neededToday={results?.pvOfDeficit}
              capitalPreservation={results?.requiredCapitalForPerpetuity}
              capitalPreservationNeededToday={results?.pvOfCapitalPreservation}
              results={results}
              goalSeekWithdrawal={goalSeekWithdrawal}

              // Settings Props
              autoDisablePastEvents={settings.autoDisablePastEvents ?? true}
              calculationMode={settings.calculationMode}
              setCalculationMode={(mode) => startTransition(() => dispatchSettings({ type: SETTINGS_ACTIONS.SET_CALCULATION_MODE, payload: mode }))}
              aiProvider={settings.aiProvider}
              setAiProvider={(provider) => dispatchSettings({ type: SETTINGS_ACTIONS.SET_AI_PROVIDER, payload: provider })}
              aiModel={settings.aiModel}
              setAiModel={(model) => dispatchSettings({ type: SETTINGS_ACTIONS.SET_AI_MODEL, payload: model })}
              apiKeyOverride={settings.apiKeyOverride}
              setApiKeyOverride={(key) => dispatchSettings({ type: SETTINGS_ACTIONS.SET_API_KEY_OVERRIDE, payload: key })}
              aiModelsOverride={settings.aiModelsOverride}
              simulationType={settings.simulationType}
              setSimulationType={(type) => dispatchSettings({ type: SETTINGS_ACTIONS.SET_SIMULATION_TYPE, payload: type })}
              onAiCalculate={results ? handleAiCalculate : undefined}
              aiInputsChanged={!aiResults}
              aiLoading={aiLoading}

              // Sensitivity analysis props
              showInterestSensitivity={showInterestSensitivity}
              setShowInterestSensitivity={setShowInterestSensitivity}
              showIncomeSensitivity={showIncomeSensitivity}
              setShowIncomeSensitivity={setShowIncomeSensitivity}
              showAgeSensitivity={showAgeSensitivity}
              setShowAgeSensitivity={setShowAgeSensitivity}
              profiles={profiles}
              updateProfile={updateProfile}
              currentProfileId={activeProfileId}
              activeView={settings.activeView}
              setActiveView={(view) => dispatchSettings({ type: SETTINGS_ACTIONS.SET_ACTIVE_VIEW, payload: view })}
            />
            </div>
          </div>

          {/* Checklist (planning): h-0 + min-h-full keeps this column out of the row height, so the row follows the
              parameters column and the checklist scrolls inside instead of stretching the page */}
          <div className={`${isSummaryFullWidth && settings.calculationMode !== 'planning' ? 'lg:col-span-12' : 'lg:col-span-8'} lg:flex lg:flex-col ${settings.calculationMode === 'planning' ? 'lg:h-0 lg:min-h-full' : ''}`} style={{overflow:'hidden', alignSelf:'stretch', marginBottom:'2px'}}>
            <ErrorBoundary t={t}>
              {validationError && (
                <div className={`border rounded-xl p-4 mb-4 ${theme === 'light' ? 'bg-red-50 border-red-300 text-red-900' : 'bg-red-900/50 border-red-500 text-white'}`}>
                  <h3 className="text-lg font-bold mb-2 flex items-center gap-2">
                    <span>⚠️</span>
                    <span>{language === 'he' ? 'שגיאת קלט' : 'Input Error'}</span>
                  </h3>
                  <div className={`whitespace-pre-line ${theme === 'light' ? 'text-red-700' : 'text-red-200'}`}>
                    {validationError}
                  </div>
                </div>
              )}
              {simulationProgress != null && (
                <div role="status" className="flex items-center justify-center gap-3 py-2 text-sm">
                  {simulationProgress === 'cancelled' ? (
                    <>
                      {language === 'he' ? 'הסימולציה בוטלה' : 'Simulation cancelled'}
                      <button className="underline" onClick={retrySimulation}>{language === 'he' ? 'הרצה מחדש' : 'Run again'}</button>
                    </>
                  ) : (
                    <>
                      <span>{language === 'he' ? 'סימולציית מונטה קרלו' : 'Monte Carlo simulation'}</span>
                      <progress className="w-24" value={simulationProgress} max={100} />
                      <span dir="ltr">{simulationProgress}%</span>
                      <button className="underline" onClick={stopSimulation}>{language === 'he' ? 'ביטול' : 'Cancel'}</button>
                    </>
                  )}
                </div>
              )}
              {simulationError && (
                <div className={`border rounded-xl p-4 mb-4 ${theme === 'light' ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-yellow-900/50 border-yellow-500 text-white'}`}>
                  <h3 className="text-lg font-bold mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span>⚠️</span>
                      <span>{language === 'he' ? 'שגיאת סימולציה' : 'Simulation Error'}</span>
                    </div>
                    <button onClick={dismissSimulationError} className={`transition-colors text-lg leading-none ${theme === 'light' ? 'text-amber-700 hover:text-amber-950' : 'text-yellow-300 hover:text-white'}`}>✕</button>
                  </h3>
                  <div className={`whitespace-pre-line ${theme === 'light' ? 'text-amber-800' : 'text-yellow-200'}`}>
                    {simulationError}
                  </div>
                </div>
              )}
              {isCalculating && (
                <div role="status" className="flex justify-center items-center gap-3 py-12">
                  <span className="animate-spin rounded-full h-5 w-5 border-2 border-blue-400 border-t-transparent" />
                  {language === 'he' ? 'מחשב מחדש…' : 'Recalculating…'}
                </div>
              )}
              <React.Activity mode={isCalculating ? 'hidden' : 'visible'}>
              {displaySnapshot?.projection && settings.calculationMode === 'planning' && (
                <div className={`border rounded-2xl shadow-xl overflow-hidden lg:flex-1 lg:min-h-0 ${theme === 'light' ? 'bg-white border-slate-200 text-slate-900' : 'bg-white/10 backdrop-blur-md border-white/20'}`} style={{height:'100%'}}>
                  <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-400"></div></div>}>
                    <RetirementChecklist
                      inputs={displaySnapshot.inputs}
                      results={displaySnapshot.projection}
                      t={t}
                      language={language}
                      aiProvider={settings.aiProvider}
                      aiModel={settings.aiModel}
                      apiKeyOverride={settings.apiKeyOverride}
                    />
                  </Suspense>
                </div>
              )}
              {displaySnapshot?.projection && settings.calculationMode !== 'planning' && (
                <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-400"></div></div>}>
                  <ResultsDashboard
                    results={displaySnapshot.projection}
                    inputs={displaySnapshot.inputs}
                    setInputs={setInputs}
                    t={t}
                    language={language}

                    // Settings Props
                    calculationMode={settings.calculationMode}
                    aiProvider={settings.aiProvider}
                    aiModel={settings.aiModel}
                    apiKeyOverride={settings.apiKeyOverride}
                    aiResults={aiResults}
                    simulationResults={simulationResults}
                    aiLoading={aiLoading}
                    aiError={aiError}
                    simulationType={settings.simulationType}
                    profiles={profiles}
                    selectedProfileIds={selectedProfileIds}
                    setSelectedProfileIds={setSelectedProfileIds}
                    profileResults={profileResults}
                    profileContext={sharedInputs}

                    // Global Fiscal Settings
                    fiscalParameters={settings.fiscalParameters}
                    fiscalParametersUpdatedAt={settings.fiscalParametersUpdatedAt}
                    familyStatus={settings.familyStatus}
                    onUpdateFiscalData={handleUpdateFiscalData}
                    saveGlobalPension={saveGlobalPension}
                    geminiApiKey={(settings.aiProvider === 'gemini' ? settings.apiKeyOverride : null) || settings.apiKeys?.gemini || import.meta.env.VITE_GEMINI_API_KEY}
                    onFullWidthChange={setIsSummaryFullWidth}
                    activeProfileId={activeProfileId}
                    onOpenActualsCheckIn={handleOpenActualsCheckIn}
                    onOpenProfileHistory={handleOpenProfileHistory}
                    onOpenLifeEvents={handleOpenLifeEvents}

                    // Sensitivity analysis props
                    showInterestSensitivity={showInterestSensitivity}
                    setShowInterestSensitivity={setShowInterestSensitivity}
                    showIncomeSensitivity={showIncomeSensitivity}
                    setShowIncomeSensitivity={setShowIncomeSensitivity}
                    showAgeSensitivity={showAgeSensitivity}

                    setShowAgeSensitivity={setShowAgeSensitivity}

                    // AI Insights Props (Lifted State)
                    aiInsightsData={aiInsightsData}
                    setAiInsightsData={handleSetAiInsights}
                  />
                </Suspense>
              )}
              </React.Activity>
            </ErrorBoundary>
          </div>
        </div>
      </div>

      {/* Profile Save Error Toast */}
      {saveError && (
        <div className="fixed bottom-4 start-4 z-[90000] max-w-sm rounded-xl border border-red-500/60 bg-red-950/95 px-4 py-3 text-xs text-red-100 shadow-2xl backdrop-blur-md">
          <div className="font-bold mb-0.5">{language === 'he' ? 'שגיאה בשמירת הנתונים' : 'Save Error'}</div>
          <div>{saveError}</div>
        </div>
      )}

      {/* Command Palette (Ctrl+/) */}
      {!screenLocked && <CommandPalette language={language} />}
      {!screenLocked && showDiagnostics && (
        <ErrorBoundary t={t}>
          <Suspense fallback={null}>
            <Diagnostics language={language} light={theme === 'light'} onClose={() => setShowDiagnostics(false)} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Chat Widget — lazy-loaded on first open, kept mounted afterward to preserve conversation */}
      {(chatOpen || chatMountedRef.current) && (
        <ErrorBoundary t={t}>
          <Suspense fallback={null}>
            <ChatWidget
              inputs={chatInputs}
              results={results}
              language={language}
              aiProvider={settings.aiProvider}
              aiModel={settings.aiModel}
              apiKeyOverride={settings.apiKeyOverride}
              open={chatOpen}
              setOpen={setChatOpen}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Global Reminder Sync — loads reminders on login and syncs confirmation to db */}
      <GlobalRemindersSync
        uid={currentUser.uid}
        lifeEvents={inputs.lifeEvents}
        currentProfileId={activeProfileId}
        profiles={profiles}
        updateProfile={updateProfile}
      />
      <BudgetRemindersSync uid={currentUser.uid} onMonthlyBudget={setMonthlyBudget} />

      {/* Reminder Alert — shown once per session per due reminder */}
      {!screenLocked && splashRemoved && <ReminderAlert language={language} isLight={theme === 'light'} sessionKey={currentUser.uid} />}

      {screenLocked && (
        <Suspense fallback={null}>
          <ScreenLockOverlay
            uid={currentUser.uid}
            t={t}
            onUnlock={unlockScreen}
            onLogout={logout}
          />
        </Suspense>
      )}

      {/* Idle Warning Modal (isolated countdown) */}
      <IdleTimeoutGuard
        timeoutMinutes={idleTimeoutMinutes}
        onLogout={logout}
        enabled={!!currentUser && (settings.idleTimeoutEnabled ?? true)}
        screenLocked={screenLocked}
        language={language}
        resetRef={resetIdleTimerRef}
      />

      {/* Profile Change History Modal */}
      {showProfileHistory && (
        <ErrorBoundary t={t}>
          <Suspense fallback={
            <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/50 backdrop-blur-sm">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white"></div>
            </div>
          }>
            <ProfileHistoryModal
              isOpen={showProfileHistory}
              onClose={() => { setShowProfileHistory(false); setProfileHistoryStartAdding(false); }}
              initialAddMode={profileHistoryStartAdding}
              profileId={activeProfileId}
              profileName={profiles.find(p => p.id === activeProfileId)?.name}
              profileData={profiles.find(p => p.id === activeProfileId)?.data}
              getHistory={getHistory}
              deleteHistoryEntry={deleteHistoryEntry}
              updateHistoryEntry={updateHistoryEntry}
              addHistoryEntry={addHistoryEntry}
              getHistoryLimit={getHistoryLimit}
              setHistoryLimit={setHistoryLimit}
              onRestore={handleRestoreVersion}
              language={language}
              t={t}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Models Manager Modal */}
      {showModelsManager && (
        <ErrorBoundary t={t}>
          <Suspense fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white"></div>
            </div>
          }>
            <ModelsManager
              apiKeys={{
                gemini: (settings.aiProvider === 'gemini' ? settings.apiKeyOverride : null) || settings.apiKeys?.gemini || import.meta.env.VITE_GEMINI_API_KEY,
                openai: (settings.aiProvider === 'openai' ? settings.apiKeyOverride : null) || settings.apiKeys?.openai || import.meta.env.VITE_OPENAI_API_KEY,
                anthropic: (settings.aiProvider === 'anthropic' ? settings.apiKeyOverride : null) || settings.apiKeys?.anthropic || import.meta.env.VITE_ANTHROPIC_API_KEY
              }}
              onClose={() => setShowModelsManager(false)}
              onModelsUpdated={() => {
                // Force app to reload overrides from DB
                if (currentUser?.uid) {
                  getUserSettings(currentUser.uid).then(db => {
                    if (db) dispatchSettings({ type: SETTINGS_ACTIONS.LOAD_FROM_DB, payload: db });
                  });
                }
              }}
              t={t}
              language={language}
              uid={currentUser?.uid}
              idleTimeoutEnabled={settings.idleTimeoutEnabled ?? true}
              onIdleTimeoutEnabledChange={v => dispatchSettings({ type: SETTINGS_ACTIONS.SET_IDLE_TIMEOUT_ENABLED, payload: v })}
              idleTimeoutMinutes={settings.idleTimeoutMinutes ?? 5}
              onIdleTimeoutChange={v => dispatchSettings({ type: SETTINGS_ACTIONS.SET_IDLE_TIMEOUT, payload: v })}
              screenLockEnabled={settings.screenLockEnabled ?? true}
              onScreenLockEnabledChange={v => dispatchSettings({ type: SETTINGS_ACTIONS.SET_SCREEN_LOCK_ENABLED, payload: v })}
              screenLockTimeoutMinutes={settings.screenLockTimeoutMinutes ?? 2}
              onScreenLockTimeoutChange={v => dispatchSettings({ type: SETTINGS_ACTIONS.SET_SCREEN_LOCK_TIMEOUT, payload: v })}
              fourPercentMode={settings.fourPercentMode ?? 'net'}
              onFourPercentModeChange={v => dispatchSettings({ type: SETTINGS_ACTIONS.SET_FOUR_PERCENT_MODE, payload: v })}
              autoDisablePastEvents={settings.autoDisablePastEvents ?? true}
              onAutoDisablePastEventsChange={v => dispatchSettings({ type: SETTINGS_ACTIONS.SET_AUTO_DISABLE_PAST_EVENTS, payload: v })}
              disabledAlerts={disabledAlerts}
              onToggleAlert={toggleAlert}
              aiProvider={settings.aiProvider}
              aiModel={settings.aiModel}
              apiKeyOverride={settings.apiKeyOverride}
              profiles={profiles}
              currentInputs={inputs}
              onImportBackup={async (backup) => {
                if (currentUser?.uid) {
                  const { importFullAccountBackup } = await import('./utils/backupUtils');
                  return importFullAccountBackup(currentUser.uid, backup, {
                    setInputs,
                    onSettingsRestored: (merged) => {
                      dispatchSettings({ type: SETTINGS_ACTIONS.LOAD_FROM_DB, payload: merged });
                    },
                  });
                }
                return { profiles: 0, sections: [] };
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Splash overlay — sits on top and fades out once the app is ready.
          Removed from DOM after the transition completes to free resources. */}
      {!splashRemoved && (
        <div
          className={`fixed inset-0 z-[9999] transition-opacity duration-300 ${isAppReady ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
          style={{ willChange: 'opacity' }}
        >
          <StartupSplash t={t} language={language} theme={theme} />
        </div>
      )}
    </div>
  );
}

export default App;
