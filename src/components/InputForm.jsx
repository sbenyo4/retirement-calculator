import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useDraggable } from '../hooks/useDraggable';
import { useProfileHistory } from '../hooks/useProfileHistory';
import { estimateInitialRealGainFromHistory } from '../utils/profileUtils';
import { getAvailableProviders, getAvailableModels } from '../config/ai-models';
import { ageIssues, MAX_AGE } from '../utils/ageValidation';
import { calculateAgeFromDate, getProjectedYear as getProjectedYearUtil } from '../utils/dateUtils';
import { generateBalancedVariableRates, computeAverageRate } from '../utils/variableRatesUtils';
import { SIMULATION_TYPES, WITHDRAWAL_STRATEGIES } from '../constants';
import { Calculator, Sparkles, Split, Dices, Cpu, Server, Bot, Eye, Settings, X, Check, Calendar, TrendingUp, TrendingDown, Coins, BarChart3, Landmark, PiggyBank, Wallet, Activity, Layers, ShieldCheck, Gem, Target, ClipboardList, PlusCircle, Clock, SlidersHorizontal, Undo2, History } from 'lucide-react';
import { CustomSelect } from './common/CustomSelect';
import { DataQuality } from './DataQuality';
import { LocalizedDateInput } from './common/LocalizedDateInput';
import LifeEventsManager from './LifeEventsManager';
const VariableRatesModal = React.lazy(() => import('./VariableRatesModal'));
const ScenarioModal = React.lazy(() => import('./ScenarioModal'));
const AdditionalIncomeModal = React.lazy(() => import('./AdditionalIncomeModal').then(m => ({ default: m.AdditionalIncomeModal })));
const IncomeScheduleModal = React.lazy(() => import('./IncomeScheduleModal').then(m => ({ default: m.IncomeScheduleModal })));
const SafeBucketAmountModal = React.lazy(() => import('./SafeBucketAmountModal'));
const InflationAnalysisModal = React.lazy(() => import('./InflationAnalysisModal'));

export default function InputForm({
    inputs,
    setInputs,
    t,
    language,
    grossWithdrawal,
    netWithdrawal,
    neededToday,
    capitalPreservation,
    capitalPreservationNeededToday,
    results,
    calculationMode,
    autoDisablePastEvents = true,
    setCalculationMode,
    aiProvider,
    setAiProvider,
    aiModel,
    setAiModel,
    apiKeyOverride,
    setApiKeyOverride,
    simulationType,
    setSimulationType,
    onAiCalculate,
    aiInputsChanged,
    aiLoading,
    goalSeekWithdrawal,
    profiles,
    updateProfile,
    currentProfileId,
    monthlyBudget,
    fiscalUpdatedAt,
    aiModelsOverride,
    activeView,
    setActiveView,
    capeRatio,
    capeIsLive
    // Note: sensitivity props (showInterestSensitivity, etc.) were previously passed but are not used in this component
}) {
    const { theme } = useTheme();
    const { currentUser } = useAuth();
    const profileHistoryState = useProfileHistory(currentUser?.uid, currentProfileId);
    const isLight = theme === 'light';
    const currency = language === 'he' ? '₪' : '$';

    const historyGainEstimate = useMemo(
        () => estimateInitialRealGainFromHistory(
            profileHistoryState?.entries,
            inputs.currentSavings,
            inputs.inflationRate
        ),
        [profileHistoryState?.entries, inputs.currentSavings, inputs.inflationRate]
    );

    const isAutoRealGain = inputs.initialRealGainFromHistory !== false;

    // Keep initialRealGain synced with profile change history when auto-history mode is active
    useEffect(() => {
        if (!isAutoRealGain || !historyGainEstimate) return;
        const currentVal = parseFloat(inputs.initialRealGain) || 0;
        if (Math.abs(currentVal - historyGainEstimate.realGain) >= 1) {
            setInputs(prev => (
                prev.initialRealGainFromHistory !== false
                    ? { ...prev, initialRealGain: historyGainEstimate.realGain, initialRealGainFromHistory: true }
                    : prev
            ));
        }
    }, [isAutoRealGain, inputs.initialRealGain, historyGainEstimate, setInputs]);

    // Theme-aware styles
    const containerClass = isLight ? "bg-white border border-gray-200 shadow-sm" : "bg-white/5 border border-white/10";
    const labelClass = isLight ? "text-gray-600" : "text-gray-400"; // For secondary labels
    const headerLabelClass = isLight ? "text-gray-900" : "text-white";
    const iconClass = isLight ? "text-gray-500" : "text-gray-400";
    const inputClass = isLight
        ? "bg-slate-50 border border-gray-300 text-gray-900 placeholder-gray-400 focus:ring-blue-500 shadow-sm"
        : "bg-black/20 border border-white/50 text-white placeholder-gray-500";

    // Track whether buttons have ever had a positive value (show once unlocked, never hide)
    const [showNeededTodayBtn, setShowNeededTodayBtn] = useState(false);
    const [showCapitalPreservationBtn, setShowCapitalPreservationBtn] = useState(false);
    const [showApiKey, setShowApiKey] = useState(false);
    const [promptText, setPromptText] = useState(null);
    const { dragStyle: promptDragStyle, overlayStyle: promptOverlayStyle, onDragMouseDown: onPromptDragMouseDown } = useDraggable(Boolean(promptText), { constrainToViewport: true, viewportMargin: 16, onEscape: () => setPromptText(null) });
    const [showAdditionalIncome, setShowAdditionalIncome] = useState(false);
    const [showIncomeSchedule, setShowIncomeSchedule] = useState(false);
    const [showVariableRates, setShowVariableRates] = useState(false);
    const [activeVRType, setActiveVRType] = useState('accumulation'); // 'accumulation' | 'safe' | 'surplus'
    const [showScenario, setShowScenario] = useState(false);
    const [showSafeBucketAmount, setShowSafeBucketAmount] = useState(false);
    const [showInflationAnalysis, setShowInflationAnalysis] = useState(false);
    const [safeTaxPopoverPos, setSafeTaxPopoverPos] = useState(null);
    const safeTaxBtnRef = useRef(null);
    const safeTaxPopoverRef = useRef(null);
    const [showTaxExemptRow, setShowTaxExemptRow] = useState(false);
    const [realGainPctDraft, setRealGainPctDraft] = useState(null);
    const { dragStyle: taxBasisDragStyle, overlayStyle: taxBasisOverlayStyle, onDragMouseDown: onTaxBasisDragMouseDown } = useDraggable(showTaxExemptRow, { constrainToViewport: true, viewportMargin: 16, onEscape: () => setShowTaxExemptRow(false) });
    const scenarioSnapshotRef = useRef(null);
    const variableRatesSnapshotRef = useRef(null);
    const safeBucketSnapshotRef = useRef(null);


    // Close Safe Bucket tax popover on outside click or Escape
    useEffect(() => {
        if (!safeTaxPopoverPos) return;
        const onMouseDown = (e) => {
            if (safeTaxPopoverRef.current?.contains(e.target) || safeTaxBtnRef.current?.contains(e.target)) return;
            setSafeTaxPopoverPos(null);
        };
        const onKeyDown = (e) => {
            if (e.key === 'Escape') setSafeTaxPopoverPos(null);
        };
        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [safeTaxPopoverPos]);

    // Update button visibility based on values (once shown, never hidden)
    useEffect(() => {
        if (neededToday > 0) setShowNeededTodayBtn(true);
        if (capitalPreservationNeededToday > 0 || capitalPreservation > 0) setShowCapitalPreservationBtn(true);
    }, [neededToday, capitalPreservationNeededToday, capitalPreservation]);

    // Command palette handler
    useEffect(() => {
        const handler = (e) => {
            const id = e.detail;
            if (id === 'open:scenario') { scenarioSnapshotRef.current = { scenarioEnabled: inputs.scenarioEnabled, scenario: inputs.scenario }; setShowScenario(true); }
            if (id === 'open:additionalIncome') setShowAdditionalIncome(true);
            if (id === 'open:variableRates') setShowVariableRates(true);
            if (id === 'open:incomeSchedule') setShowIncomeSchedule(true);
            if (id === 'open:inflationHistory') setShowInflationAnalysis(true);
            if (id === 'open:safeBucket') {
                if (!inputs.enableBuckets) {
                    setInputs(prev => ({ ...prev, enableBuckets: true }));
                }
                safeBucketSnapshotRef.current = {
                    bucketSafeAmount: inputs.bucketSafeAmount ?? null,
                    bucketSafeDrawMode: inputs.bucketSafeDrawMode || 'weak',
                    bucketSafeWeakOrder: inputs.bucketSafeWeakOrder || 'chronological',
                    bucketSafeRefill: Boolean(inputs.bucketSafeRefill),
                    bucketSafeRefillTaxable: inputs.bucketSafeRefillTaxable !== false,
                };
                setShowSafeBucketAmount(true);
            }
        };
        window.addEventListener('app:command', handler);
        return () => window.removeEventListener('app:command', handler);
    }, [inputs.scenarioEnabled, inputs.scenario, inputs.enableBuckets, inputs.bucketSafeAmount, inputs.bucketSafeDrawMode, inputs.bucketSafeWeakOrder, inputs.bucketSafeRefill, inputs.bucketSafeRefillTaxable, setInputs]);

    useEffect(() => {
        const openSafeBucket = () => {
            if (!inputs.enableBuckets) return;
            safeBucketSnapshotRef.current = {
                bucketSafeAmount: inputs.bucketSafeAmount ?? null,
                bucketSafeDrawMode: inputs.bucketSafeDrawMode || 'weak',
                bucketSafeWeakOrder: inputs.bucketSafeWeakOrder || 'chronological',
                bucketSafeRefill: Boolean(inputs.bucketSafeRefill),
                bucketSafeRefillTaxable: inputs.bucketSafeRefillTaxable !== false,
            };
            setShowSafeBucketAmount(true);
        };
        window.addEventListener('rc-open-safe-bucket-modal', openSafeBucket);
        return () => window.removeEventListener('rc-open-safe-bucket-modal', openSafeBucket);
    }, [inputs.enableBuckets, inputs.bucketSafeAmount, inputs.bucketSafeDrawMode, inputs.bucketSafeWeakOrder, inputs.bucketSafeRefill, inputs.bucketSafeRefillTaxable]);

    useEffect(() => {
        const openVariableRates = () => {
            variableRatesSnapshotRef.current = {
                variableRates: inputs.variableRates,
                safeVariableRates: inputs.safeVariableRates,
                surplusVariableRates: inputs.surplusVariableRates,
                variableRatesEnabled: inputs.variableRatesEnabled,
            };
            setActiveVRType(inputs.enableBuckets ? 'surplus' : 'accumulation');
            setShowVariableRates(true);
        };
        window.addEventListener('rc-open-variable-rates-modal', openVariableRates);
        return () => window.removeEventListener('rc-open-variable-rates-modal', openVariableRates);
    }, [inputs.enableBuckets, inputs.variableRates, inputs.safeVariableRates, inputs.surplusVariableRates, inputs.variableRatesEnabled]);

    // Memoized currency formatter for performance
    const currencyFormatter = useMemo(() => new Intl.NumberFormat(language === 'he' ? 'he-IL' : 'en-US', {
        style: 'currency',
        currency: language === 'he' ? 'ILS' : 'USD',
        maximumFractionDigits: 0
    }), [language]);

    const formatCurrency = useCallback((value) => {
        return currencyFormatter.format(value);
    }, [currencyFormatter]);

    const validationErrors = Object.fromEntries(
        Object.entries(ageIssues(inputs)).map(([field, key]) => [field, t(key)])
    );

    const handleChange = (e) => {
        const { name, value } = e.target;
        // Allow empty string or valid number/decimal input
        if (value === '' || /^-?\d*\.?\d*$/.test(value)) {
            // For age-related fields, cap at 120
            let finalValue = value;
            if ((name === 'currentAge' || name === 'retirementStartAge' || name === 'retirementEndAge') && value !== '') {
                const numValue = parseFloat(value);
                if (numValue > MAX_AGE) {
                    finalValue = String(MAX_AGE);
                }
            }

            if (name === 'annualReturnRate') userEditedRatesRef.current.annual = true;
            if (name === 'bucketSafeRate') userEditedRatesRef.current.safe = true;
            if (name === 'bucketSurplusRate') userEditedRatesRef.current.surplus = true;

            setInputs(prev => ({
                ...prev,
                [name]: finalValue,
                // If editing currentAge, mark as manual. Otherwise keep existing flag.
                manualAge: name === 'currentAge' ? true : prev.manualAge
            }));
        }
    };



    // Check if current age is manually set (differs from calculated age)
    const isAgeManual = useMemo(() => {
        // Explicit flag takes precedence
        if (inputs.manualAge !== undefined) return inputs.manualAge;

        if (!inputs.birthdate || !inputs.currentAge) return false;
        const calculated = calculateAgeFromDate(inputs.birthdate);
        if (calculated === null) return false;
        // If difference is significant (more than 0.05 years ~ 18 days) to avoid false positives
        return Math.abs(parseFloat(inputs.currentAge) - calculated) > 0.05;
    }, [inputs.birthdate, inputs.currentAge, inputs.manualAge]);

    const handleBirthdateChange = (e) => {
        const date = e.target.value;
        const age = calculateAgeFromDate(date);

        // Only update if age is reasonable (0-120)
        if (age !== null && age >= 0 && age <= 120) {
            setInputs(prev => ({
                ...prev,
                birthdate: date,
                manualAge: false, // Explicitly turn off manual mode
                currentAge: age.toFixed(2) // Update age to match birthdate
            }));
        } else {
            setInputs(prev => ({
                ...prev,
                birthdate: date
            }));
        }
    };

    const availableProviders = getAvailableProviders();
    const availableModels = aiProvider ? getAvailableModels(aiProvider, aiModelsOverride) : [];

    const currentYear = new Date().getFullYear();
    const startYear = getProjectedYearUtil(inputs.retirementStartAge, inputs.currentAge, inputs.birthdate, isAgeManual);
    const endYear = getProjectedYearUtil(inputs.retirementEndAge, inputs.currentAge, inputs.birthdate, isAgeManual);
    const hasIncomeOverrides = useMemo(() => (
        inputs.yearlyIncomeOverrides &&
        typeof inputs.yearlyIncomeOverrides === 'object' &&
        Object.keys(inputs.yearlyIncomeOverrides).length > 0
    ), [inputs.yearlyIncomeOverrides]);
    const hasParkedIncomeOverrides = Boolean(
        inputs.yearlyIncomeOverridesParked &&
        typeof inputs.yearlyIncomeOverridesParked === 'object' &&
        Object.keys(inputs.yearlyIncomeOverridesParked).length > 0
    );
    const averageYearlyIncomeOverride = useMemo(() => {
        if (!hasIncomeOverrides) return null;
        const from = Number.isFinite(startYear) ? startYear : currentYear;
        const to = Number.isFinite(endYear) && endYear >= from ? endYear : from;
        const base = parseFloat(inputs.monthlyNetIncomeDesired) || 0;
        let sum = 0;
        let count = 0;
        for (let year = from; year <= to; year++) {
            const override = parseFloat(inputs.yearlyIncomeOverrides?.[year]);
            sum += (!isNaN(override) && override > 0) ? override : base;
            count++;
        }
        return count > 0 ? sum / count : base;
    }, [currentYear, endYear, hasIncomeOverrides, inputs.monthlyNetIncomeDesired, inputs.yearlyIncomeOverrides, startYear]);

    // Auto-regenerate variable rates (balanced) ONLY when the user manually edits a target rate
    // (never on initial Firestore hydration, profile load/switch, or history restore).
    const prevRatesRef = useRef({});
    const userEditedRatesRef = useRef({ annual: false, safe: false, surplus: false });
    useEffect(() => {
        const prev = prevRatesRef.current;
        const edited = userEditedRatesRef.current;
        const annualChanged = edited.annual && prev.annual !== undefined && parseFloat(inputs.annualReturnRate) !== parseFloat(prev.annual);
        const safeChanged = edited.safe && prev.safe !== undefined && parseFloat(inputs.bucketSafeRate) !== parseFloat(prev.safe);
        const surplusChanged = edited.surplus && prev.surplus !== undefined && parseFloat(inputs.bucketSurplusRate) !== parseFloat(prev.surplus);
        userEditedRatesRef.current = { annual: false, safe: false, surplus: false };

        prevRatesRef.current = {
            annual: inputs.annualReturnRate,
            safe: inputs.bucketSafeRate,
            surplus: inputs.bucketSurplusRate,
        };

        if (!inputs.variableRatesEnabled) return;

        const updates = {};

        const accYears = [];
        const accEnd = inputs.enableBuckets ? startYear : endYear;
        for (let y = currentYear; y <= accEnd; y++) accYears.push(y);

        if (annualChanged && inputs.variableRates && Object.keys(inputs.variableRates).length > 0) {
            const newRate = parseFloat(inputs.annualReturnRate) || 0;
            if (Math.abs(computeAverageRate(accYears, inputs.variableRates) - newRate) > 0.25) {
                updates.variableRates = generateBalancedVariableRates(accYears, newRate);
            }
        }

        if (inputs.enableBuckets) {
            const bucketYears = [];
            for (let y = startYear; y <= endYear; y++) bucketYears.push(y);

            if (safeChanged && inputs.safeVariableRates && Object.keys(inputs.safeVariableRates).length > 0) {
                const newRate = parseFloat(inputs.bucketSafeRate) || 0;
                if (Math.abs(computeAverageRate(bucketYears, inputs.safeVariableRates) - newRate) > 0.25) {
                    updates.safeVariableRates = generateBalancedVariableRates(bucketYears, newRate);
                }
            }

            if (surplusChanged && inputs.surplusVariableRates && Object.keys(inputs.surplusVariableRates).length > 0) {
                const newRate = parseFloat(inputs.bucketSurplusRate) || 0;
                if (Math.abs(computeAverageRate(bucketYears, inputs.surplusVariableRates) - newRate) > 0.25) {
                    updates.surplusVariableRates = generateBalancedVariableRates(bucketYears, newRate);
                }
            }
        }

        if (Object.keys(updates).length > 0) {
            setInputs(prev => ({ ...prev, ...updates }));
        }
    }, [inputs.annualReturnRate, inputs.bucketSafeRate, inputs.bucketSurplusRate, inputs.variableRatesEnabled, inputs.enableBuckets]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div className="flex flex-col flex-1 min-h-0">
            {/* Calculation Mode Selector */}
            <div className="mb-1 space-y-2">
                <div className="relative flex items-center gap-2 mb-1">
                    <Cpu className={`h-4 w-4 ${isLight ? 'text-purple-600' : 'text-purple-400'}`} />
                    <h2 className={`text-sm font-semibold ${headerLabelClass}`}>{t('calculationMode')}</h2>
                    <DataQuality key={currentProfileId} inputs={inputs} language={language} t={t} light={isLight}
                        monthlyBudget={monthlyBudget} fiscalUpdatedAt={fiscalUpdatedAt} goalSeekWithdrawal={goalSeekWithdrawal}
                        onField={field => {
                            setActiveView('parameters');
                            if (field === 'taxExemptSavings') setShowTaxExemptRow(true);
                            requestAnimationFrame(() => document.querySelector(`input[name="${field}"]`)?.focus());
                        }} />
                </div>

                <div className={`grid grid-cols-5 gap-1 p-1 rounded-xl border ${isLight ? 'bg-slate-200/70 border-slate-200/80' : 'bg-black/25 border-white/10'}`}>
                    {[
                        { id: 'mathematical', icon: Calculator, label: t('mathematical') },
                        { id: 'ai', icon: Sparkles, label: t('aiMode') },
                        { id: 'simulations', icon: Dices, label: t('simulations') },
                        { id: 'compare', icon: Split, label: t('compare') },
                        { id: 'planning', icon: ClipboardList, label: t('planningMode') }
                    ].map(mode => (
                        <button
                            key={mode.id}
                            onClick={() => setCalculationMode(mode.id)}
                            className={`flex flex-col items-center justify-center py-2 px-1 rounded-lg transition-all ${calculationMode === mode.id
                                ? (isLight
                                    ? 'bg-white text-blue-600 shadow-sm ring-1 ring-slate-200/80 font-semibold mode-btn-active'
                                    : 'bg-white/15 text-white shadow-sm ring-1 ring-white/15 font-semibold mode-btn-active')
                                : (isLight
                                    ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/5')
                                }`}
                            title={mode.label}
                        >
                            <mode.icon size={20} className={calculationMode === mode.id && !isLight ? 'text-blue-400' : ''} />
                            <span className="text-xs mt-1 font-medium hidden md:block">{mode.label}</span>
                        </button>
                    ))}
                </div>

                {/* Combined Settings for Compare Mode */}
                {calculationMode === 'compare' && (
                    <div className={`${containerClass} rounded-xl p-2 animate-in fade-in slide-in-from-top-2 relative z-[50]`}>
                        <div className="grid grid-cols-1 gap-2">
                            {/* AI Section */}
                            <div className="space-y-1">
                                <div className="flex justify-between items-center">
                                    <label className={`text-[10px] ${isLight ? 'text-purple-600' : 'text-purple-300'} flex items-center gap-1 font-medium`}>
                                        <Sparkles size={10} /> {t('aiMode')}
                                    </label>
                                    <div className="flex gap-1">
                                        <button onClick={() => { import('../utils/ai-calculator').then(m => setPromptText(m.generatePrompt(inputs))); }} className={`${iconClass} hover:text-blue-500`} title="Show Prompt" aria-label="Show Prompt"><Eye size={10} /></button>
                                        <div className="relative group">
                                            <button className={`${iconClass} hover:text-blue-500`} title="API Key" aria-label="API Key"><Settings size={10} /></button>
                                            <div className={`absolute right-0 top-full mt-1 w-48 border rounded-lg p-2 shadow-xl hidden group-hover:block z-[100] ${isLight ? 'bg-white border-gray-200' : 'bg-gray-900 border-white/20'}`}>
                                                <input type="password" value={apiKeyOverride} onChange={(e) => setApiKeyOverride(e.target.value)} placeholder="API Key" className={`w-full rounded py-0.5 px-1 text-[10px] ${inputClass}`} />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex gap-1">
                                    <CustomSelect
                                        value={aiProvider}
                                        onChange={(val) => {
                                            setAiProvider(val);
                                            const models = getAvailableModels(val, aiModelsOverride);
                                            if (models.length > 0) setAiModel(models[0].id);
                                        }}
                                        options={availableProviders.map(p => ({ value: p.id, label: p.name }))}
                                        className="flex-[1.2] min-w-0"
                                    />
                                    <CustomSelect
                                        value={aiModel}
                                        onChange={(val) => setAiModel(val)}
                                        options={availableModels.map(m => ({ value: m.id, label: m.name }))}
                                        disabled={!aiProvider}
                                        className="flex-1 min-w-0"
                                    />
                                    <button onClick={onAiCalculate} disabled={aiLoading || !onAiCalculate} className={`p-1 rounded transition-all ${aiInputsChanged ? 'bg-purple-600 text-white' : (isLight ? 'bg-gray-100 text-green-600' : 'bg-white/5 text-green-400')}`} title={t('generate')}>
                                        {aiLoading ? <div className={`w-2 h-2 border-2 ${isLight ? 'border-gray-300 border-t-blue-600' : 'border-white/30 border-t-white'} rounded-full animate-spin`} /> : <Sparkles size={10} />}
                                    </button>
                                </div>
                            </div>

                            {/* Divider */}
                            <div className={`border-t ${isLight ? 'border-gray-200' : 'border-white/5'}`}></div>

                            {/* Simulation Section */}
                            <div className="flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-2">
                                    <label className={`text-[10px] ${isLight ? 'text-pink-600' : 'text-pink-300'} flex items-center gap-1 font-medium whitespace-nowrap`}>
                                        <Dices size={10} /> {t('simulationType')}
                                    </label>
                                    <CustomSelect
                                        value={simulationType}
                                        onChange={(val) => setSimulationType(val)}
                                        options={[
                                            { value: SIMULATION_TYPES.MONTE_CARLO, label: t('monteCarlo') },
                                            { value: SIMULATION_TYPES.CONSERVATIVE, label: t('conservative') },
                                            { value: SIMULATION_TYPES.OPTIMISTIC, label: t('optimistic') }
                                        ]}
                                        className="flex-1"
                                    />
                                </div>
                                <p className={`text-[9px] text-right px-1 ${labelClass}`}>
                                    {simulationType === SIMULATION_TYPES.CONSERVATIVE && t('conservativeDesc')}
                                    {simulationType === SIMULATION_TYPES.OPTIMISTIC && t('optimisticDesc')}
                                    {simulationType === SIMULATION_TYPES.MONTE_CARLO && t('monteCarloDesc')}
                                </p>
                            </div>
                        </div>
                    </div>
                )}

                {/* Individual Settings (Only when NOT in Compare Mode) */}
                {calculationMode === 'ai' && (
                    <div className={`${containerClass} rounded-xl p-1.5 space-y-0.5 animate-in fade-in slide-in-from-top-2 relative z-[50]`}>
                        {/* Headers Row with Labels and Actions */}
                        <div className="flex items-center px-1 gap-2">
                            <div className="flex flex-[1.2] min-w-0">
                                <label className={`text-[10px] ${labelClass} flex items-center gap-1`}>
                                    <Server size={10} /> {t('selectProvider')}
                                </label>
                            </div>
                            <div className="flex flex-1 min-w-0">
                                <label className={`text-[10px] ${labelClass} flex items-center gap-1`}>
                                    <Bot size={10} /> {t('selectModel')}
                                </label>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={() => {
                                        import('../utils/ai-calculator').then(m => setPromptText(m.generatePrompt(inputs)));
                                    }}
                                    className={`${iconClass} hover:text-blue-500 transition-colors`}
                                    title="Show Prompt"
                                    aria-label="Show Prompt"
                                >
                                    <Eye size={12} />
                                </button>
                                <div className="relative">
                                    <button
                                        onClick={() => setShowApiKey(!showApiKey)}
                                        className={`transition-colors ${showApiKey ? 'text-blue-500' : `${iconClass} hover:text-blue-500`}`}
                                        title="API Key Settings"
                                        aria-label="API Key Settings"
                                    >
                                        <Settings size={12} />
                                    </button>
                                    {/* Dropdown for API Key - High Z-Index */}
                                    {showApiKey && (
                                        <div className={`absolute right-0 top-full mt-1 w-64 border rounded-xl p-3 shadow-xl z-[100] ${isLight ? 'bg-white border-gray-200' : 'bg-gray-900 border-white/20'}`}>
                                            <div className="flex justify-between items-center mb-2">
                                                <label className={`text-[10px] ${labelClass} flex items-center gap-1`}>
                                                    <span className="text-yellow-400">🔑</span> API Key Override
                                                </label>
                                                <button onClick={() => setShowApiKey(false)} className={`${iconClass} hover:text-blue-500`} aria-label="Close">
                                                    <X size={12} />
                                                </button>
                                            </div>
                                            <div className="flex gap-2">
                                                <input
                                                    type="password"
                                                    value={apiKeyOverride}
                                                    onChange={(e) => setApiKeyOverride(e.target.value)}
                                                    placeholder="Override .env key"
                                                    className={`flex-1 rounded-lg py-1 px-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 ${inputClass}`}
                                                />
                                                <button
                                                    onClick={() => setShowApiKey(false)}
                                                    className="bg-green-600/20 hover:bg-green-600/40 text-green-400 border border-green-600/50 rounded-lg px-2 flex items-center justify-center"
                                                    title="Done"
                                                    aria-label="Done"
                                                >
                                                    <Check size={12} />
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Controls Row */}
                        <div className="flex items-center gap-2">
                            <CustomSelect
                                value={aiProvider}
                                onChange={(val) => {
                                    setAiProvider(val);
                                    const models = getAvailableModels(val, aiModelsOverride);
                                    if (models.length > 0) setAiModel(models[0].id);
                                }}
                                options={availableProviders.map(p => ({ value: p.id, label: p.name }))}
                                className="flex-[1.2] min-w-0"
                            />

                            <CustomSelect
                                value={aiModel}
                                onChange={(val) => setAiModel(val)}
                                options={availableModels.map(m => ({ value: m.id, label: m.name }))}
                                disabled={!aiProvider}
                                className="flex-1 min-w-0"
                            />

                            {/* Compact Calculate Button/Icon */}
                            <button
                                onClick={onAiCalculate}
                                disabled={aiLoading || !onAiCalculate}
                                className={`p-1 rounded-lg transition-all flex items-center justify-center self-end ${aiInputsChanged
                                    ? 'bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white shadow-lg'
                                    : (isLight ? 'bg-gray-100 text-green-600 hover:bg-gray-200' : 'bg-white/5 text-green-400 hover:bg-white/10')
                                    }`}
                                title={t('generate')}
                            >
                                {aiLoading ? (
                                    <div className={`w-3 h-3 border-2 ${isLight ? 'border-gray-300 border-t-blue-600' : 'border-white/30 border-t-white'} rounded-full animate-spin`} />
                                ) : (
                                    <Sparkles size={14} className={!aiInputsChanged ? "opacity-70" : ""} />
                                )}
                            </button>
                        </div>
                    </div>
                )}

                {/* Simulation Settings (Only when NOT in Compare Mode) */}
                {calculationMode === 'simulations' && (
                    <div className={`${containerClass} rounded-xl p-2 space-y-1 animate-in fade-in slide-in-from-top-2`}>
                        <div className="space-y-1">
                            <label className={`text-[10px] ${labelClass} flex items-center gap-1`}>
                                <Dices size={10} /> {t('simulationType')}
                            </label>
                            <CustomSelect
                                value={simulationType}
                                onChange={(val) => setSimulationType(val)}
                                options={[
                                    { value: SIMULATION_TYPES.MONTE_CARLO, label: t('monteCarlo') },
                                    { value: SIMULATION_TYPES.CONSERVATIVE, label: t('conservative') },
                                    { value: SIMULATION_TYPES.OPTIMISTIC, label: t('optimistic') }
                                ]}
                                className="w-full"
                            />
                            <p className={`text-[10px] px-1 ${labelClass}`}>
                                {simulationType === SIMULATION_TYPES.CONSERVATIVE && t('conservativeDesc')}
                                {simulationType === SIMULATION_TYPES.OPTIMISTIC && t('optimisticDesc')}
                                {simulationType === SIMULATION_TYPES.MONTE_CARLO && t('monteCarloDesc')}
                            </p>
                        </div>
                    </div>
                )}
            </div>

            {/* View Toggle (Parameters / Events) */}
            <div className={`flex p-1 gap-1 rounded-xl mb-2 border ${isLight ? 'bg-slate-200/70 border-slate-200/80' : 'bg-black/25 border-white/10'}`}>
                <button
                    onClick={() => setActiveView('parameters')}
                    className={`flex-1 flex items-center justify-center gap-2 py-1.5 rounded-lg text-xs transition-all ${activeView === 'parameters'
                        ? (isLight
                            ? 'bg-white text-blue-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                        : (isLight
                            ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                            : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                        }`}
                >
                    <Settings size={14} className={activeView === 'parameters' && !isLight ? 'text-blue-400' : ''} />
                    {t('parameters')}
                </button>
                <button
                    onClick={() => setActiveView('events')}
                    className={`flex-1 flex items-center justify-center gap-2 py-1.5 rounded-lg text-xs transition-all ${activeView === 'events'
                        ? (isLight
                            ? 'bg-white text-blue-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                        : (isLight
                            ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                            : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                        }`}
                >
                    <Calendar size={14} className={activeView === 'events' && !isLight ? 'text-blue-400' : ''} />
                    {t ? t('lifeEventsTimeline') || 'Life Events' : 'Life Events'}
                    {inputs.lifeEvents?.length > 0 && (
                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none tabular-nums ${activeView === 'events'
                            ? (isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/25 text-blue-300')
                            : (isLight ? 'bg-slate-300/70 text-slate-700' : 'bg-white/10 text-slate-300')
                            }`}>
                            {inputs.lifeEvents.length}
                        </span>
                    )}
                </button>
            </div>

            {activeView === 'parameters' ? (
                    <div className="space-y-1 animate-in fade-in slide-in-from-left-2 duration-200 flex-1 overflow-y-auto custom-scrollbar scrollbar-right">
                        <div className="grid grid-cols-2 gap-1">
                            <InputGroup language={language}
                                label={t('birthdate')}
                                name="birthdate"
                                type="date"
                                value={inputs.birthdate}
                                onChange={handleBirthdateChange}
                                icon={<Calendar size={14} />}
                                titleActions={isAgeManual && (
                                    <span
                                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none ${isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300'}`}
                                        title={language === 'he' ? 'הגיל הוזן ידנית — תאריך הלידה אינו בשימוש' : 'Age entered manually — birthdate is overridden'}
                                    >
                                        {t ? t('manual') : 'Manual'}
                                    </span>
                                )}
                                disabledStyle={isAgeManual} // Custom prop to style it as "ignored"
                            />
                            <InputGroup language={language}
                                label={t('currentAge')}
                                name="currentAge"
                                value={inputs.currentAge}
                                onChange={handleChange}
                                icon={<Calendar size={14} />}
                                error={validationErrors.currentAge}
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-1">
                            <InputGroup language={language}
                                label={t('startAge')}
                                name="retirementStartAge"
                                value={inputs.retirementStartAge}
                                onChange={handleChange}
                                icon={<TrendingUp size={14} />}
                                error={validationErrors.retirementStartAge}
                                extraLabel={startYear ? `(${startYear})` : null}
                                titleActions={
                                    <button
                                        onClick={() => {
                                            setInputs(prev => ({
                                                ...prev,
                                                retirementStartAge: prev.currentAge
                                            }));
                                        }}
                                        className="p-0.5 hover:bg-white/10 rounded transition-colors text-blue-400 hover:text-blue-300"
                                        title={language === 'he' ? 'קבע לגיל הנוכחי (היום)' : 'Set to current age (today)'}
                                    >
                                        <Clock size={12} />
                                    </button>
                                }
                            />
                            <InputGroup language={language}
                                label={t('endAge')}
                                name="retirementEndAge"
                                value={inputs.retirementEndAge}
                                onChange={handleChange}
                                icon={<Calendar size={14} />}
                                error={validationErrors.retirementEndAge}
                                extraLabel={endYear ? `(${endYear})` : null}
                            />
                        </div>

                        {/* First column is wider: the savings label carries up to two action buttons and must not be truncated */}
                        <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] gap-1">
                            <InputGroup language={language}
                                label={t('currentSavings')}
                                name="currentSavings"
                                value={inputs.currentSavings}
                                onChange={handleChange}
                                prefix={currency}
                                icon={<Coins size={14} />}
                                extraContent={
                                    <button
                                        type="button"
                                        onClick={() => setShowTaxExemptRow(v => !v)}
                                        className={`absolute ${language === 'he' ? 'left-5' : 'right-1.5'} top-1/2 -translate-y-1/2 p-0.5 rounded transition-colors ${(parseFloat(inputs.taxExemptSavings) || 0) > 0 || (parseFloat(inputs.initialRealGain) || 0) > 0
                                            ? 'text-emerald-400 hover:text-emerald-300'
                                            : (isLight ? 'text-gray-400 hover:text-gray-600' : 'text-gray-500 hover:text-gray-300')}`}
                                        title={(() => {
                                            const ex = Math.round(parseFloat(inputs.taxExemptSavings) || 0);
                                            const gain = Math.round(parseFloat(inputs.initialRealGain) || 0);
                                            if (language === 'he') {
                                                const parts = ['בסיס מס לחיסכון (קה״ש ורווח ריאלי צבור)'];
                                                if (ex > 0) parts.push(`פטור ממס: ${currency}${ex.toLocaleString()}`);
                                                if (gain > 0) parts.push(`רווח צבור: ${currency}${gain.toLocaleString()}${inputs.initialRealGainFromHistory ? ' (מהיסטוריה)' : ''}`);
                                                return parts.join(' · ');
                                            }
                                            const parts = ['Savings tax basis (tax-exempt & accrued real gain)'];
                                            if (ex > 0) parts.push(`Exempt: ${currency}${ex.toLocaleString()}`);
                                            if (gain > 0) parts.push(`Accrued gain: ${currency}${gain.toLocaleString()}${inputs.initialRealGainFromHistory ? ' (history)' : ''}`);
                                            return parts.join(' · ');
                                        })()}
                                    >
                                        <ShieldCheck size={13} />
                                    </button>
                                }
                                titleActions={
                                    <>
                                        {showNeededTodayBtn && (
                                            <button
                                                onClick={() => {
                                                    const current = parseFloat(inputs.currentSavings) || 0;
                                                    setInputs(prev => ({ ...prev, currentSavings: Math.round(current + neededToday) }));
                                                }}
                                                disabled={neededToday <= 0}
                                                className={`p-0.5 hover:bg-white/10 rounded transition-colors ${neededToday <= 0
                                                    ? 'text-gray-600 cursor-not-allowed opacity-50'
                                                    : 'text-orange-400 hover:text-orange-300'
                                                    }`}
                                                title={t('neededToday')}
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                                                </svg>
                                            </button>
                                        )}
                                        {showCapitalPreservationBtn && (
                                            <button
                                                onClick={() => {
                                                    const target = Math.max(0, capitalPreservationNeededToday || 0) || capitalPreservation;
                                                    setInputs(prev => ({ ...prev, currentSavings: Math.round(target) }));
                                                }}
                                                disabled={(capitalPreservationNeededToday || capitalPreservation) <= 0}
                                                className={`p-0.5 hover:bg-white/10 rounded transition-colors ${(capitalPreservationNeededToday || capitalPreservation) <= 0
                                                    ? 'text-gray-600 cursor-not-allowed opacity-50'
                                                    : 'text-emerald-400 hover:text-emerald-300'
                                                    }`}
                                                title={t('capitalPreservation')}
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                            </button>
                                        )}
                                    </>
                                }
                            />
                            <InputGroup language={language}
                                label={t ? t('monthlyContribution') : 'Monthly Contribution'}
                                name="monthlyContribution"
                                value={inputs.monthlyContribution}
                                onChange={handleChange}
                                prefix={currency}
                                icon={<Coins size={14} />}
                            />
                            <InputGroup language={language}
                                label={t('targetEndBalance')}
                                name="targetEndBalance"
                                value={inputs.targetEndBalance}
                                onChange={handleChange}
                                prefix={currency}
                                icon={<Target size={14} className="text-cyan-400" />}
                            />
                        </div>

                        {results?.goalSeekUnreachableTarget != null
                            && results.goalSeekUnreachableTarget === parseFloat(inputs.targetEndBalance) && (
                            <p role="status" className={`text-xs ${isLight ? 'text-amber-800' : 'text-amber-200'}`}>
                                {language === 'he'
                                    ? 'לא ניתן להגיע ליתרת היעד באמצעות שינוי המשיכה בלבד. מוצגת התחזית לפי נתוני התוכנית.'
                                    : 'Changing the withdrawal alone cannot reach this end balance. The projection uses the plan inputs.'}
                            </p>
                        )}

                        {(() => {
                            const hasTarget = inputs.targetEndBalance !== '' && inputs.targetEndBalance !== null && inputs.targetEndBalance !== undefined;
                            if (!hasTarget) return null;
                            const nonFixedStrategy = (inputs.withdrawalStrategy || 'fixed') !== 'fixed';
                            const hasOverrides = Object.keys(inputs.yearlyIncomeOverrides || {}).length > 0;
                            if (!nonFixedStrategy && !hasOverrides) return null;
                            return (
                                <div className={`flex items-start gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${isLight ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-amber-500/10 border-amber-400/25 text-amber-100'}`}>
                                    <Target size={13} className="text-amber-400 shrink-0 mt-0.5" />
                                    <span>
                                        {language === 'he'
                                            ? 'יעד יתרה בסיום מחושב תמיד באסטרטגיית משיכה קבועה וללא חריגות שנתיות – האסטרטגיה והחריגות שהוגדרו אינן חלות על חישוב היעד.'
                                            : 'The target end balance is always solved with a fixed withdrawal strategy and without yearly overrides – the selected strategy and overrides do not apply to the goal seek.'}
                                    </span>
                                </div>
                            );
                        })()}

                        {showTaxExemptRow && createPortal(
                            <div
                                style={taxBasisOverlayStyle}
                                className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
                                onMouseDown={(e) => { if (e.target === e.currentTarget) setShowTaxExemptRow(false); }}
                            >
                                <div
                                    style={taxBasisDragStyle}
                                    dir={language === 'he' ? 'rtl' : 'ltr'}
                                    className={`w-full max-w-md rounded-xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-[#0f172a] border-white/15 text-slate-100'}`}
                                >
                                    <div
                                        onMouseDown={onTaxBasisDragMouseDown}
                                        className={`flex items-center justify-between px-4 py-3 border-b cursor-move select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}
                                    >
                                        <div className="flex items-center gap-2 font-bold text-sm">
                                            <ShieldCheck size={16} className="text-emerald-400" />
                                            <span>{language === 'he' ? 'בסיס מס לחיסכון הנוכחי' : 'Current Savings Tax Basis'}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setShowTaxExemptRow(false)}
                                            className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-slate-400'}`}
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>

                                    <div className="p-4 space-y-4 text-xs">
                                        {/* Row 1: Tax-exempt savings */}
                                        <div className={`p-3 rounded-lg border space-y-2 ${isLight ? 'bg-emerald-50/60 border-emerald-200' : 'bg-emerald-500/10 border-emerald-400/25'}`}>
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold flex items-center gap-1.5">
                                                    <ShieldCheck size={14} className="text-emerald-400" />
                                                    {language === 'he' ? 'חלק פטור ממס (קרן השתלמות)' : 'Tax-exempt portion (Keren Hishtalmut)'}
                                                </span>
                                                {(() => {
                                                    const sav = parseFloat(inputs.currentSavings) || 0;
                                                    const ex = Math.min(sav, parseFloat(inputs.taxExemptSavings) || 0);
                                                    const pct = sav > 0 ? Math.round((ex / sav) * 100) : 0;
                                                    return (
                                                        <span className={`text-[11px] font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                            {pct}% {language === 'he' ? 'מהחיסכון' : 'of savings'}
                                                        </span>
                                                    );
                                                })()}
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className="opacity-60 font-semibold">{currency}</span>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    max={parseFloat(inputs.currentSavings) || undefined}
                                                    name="taxExemptSavings"
                                                    value={inputs.taxExemptSavings || ''}
                                                    placeholder="0"
                                                    onChange={(e) => {
                                                        const raw = e.target.value;
                                                        const num = raw === '' ? 0 : Math.max(0, parseFloat(raw) || 0);
                                                        const maxSav = parseFloat(inputs.currentSavings) || 0;
                                                        setInputs(prev => ({ ...prev, taxExemptSavings: maxSav > 0 ? Math.min(num, maxSav) : num }));
                                                    }}
                                                    className={`flex-1 h-8 px-2.5 rounded-lg border text-sm font-semibold ${isLight ? 'bg-white border-emerald-300 text-slate-900' : 'bg-black/30 border-emerald-400/30 text-white'}`}
                                                />
                                            </div>
                                        </div>

                                        {/* Row 2: Accrued real gain today */}
                                        <div className={`p-3 rounded-lg border space-y-2 ${isLight ? 'bg-amber-50/60 border-amber-200' : 'bg-amber-500/10 border-amber-400/25'}`}>
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold flex items-center gap-1.5">
                                                    <TrendingUp size={14} className="text-amber-400" />
                                                    {language === 'he' ? 'רווח ריאלי צבור היום' : 'Accrued real gain today'}
                                                </span>
                                                {historyGainEstimate && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setRealGainPctDraft(null);
                                                            setInputs(prev => {
                                                                const nextAuto = !(prev.initialRealGainFromHistory !== false);
                                                                return {
                                                                    ...prev,
                                                                    initialRealGainFromHistory: nextAuto,
                                                                    ...(nextAuto ? { initialRealGain: historyGainEstimate.realGain } : {}),
                                                                };
                                                            });
                                                        }}
                                                        className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-md border text-[11px] font-bold transition-colors ${
                                                            isAutoRealGain
                                                                ? (isLight ? 'bg-amber-500 border-amber-600 text-white shadow-sm' : 'bg-amber-500 border-amber-400 text-slate-950 shadow-sm')
                                                                : (isLight ? 'bg-white border-slate-300 text-slate-600 hover:border-amber-400' : 'bg-black/30 border-white/20 text-slate-400 hover:border-amber-400/50')
                                                        }`}
                                                    >
                                                        {isAutoRealGain ? <Check size={12} strokeWidth={3} /> : <History size={11} />}
                                                        <span>{language === 'he' ? 'אוטומטי מהיסטוריה' : 'Auto from history'}</span>
                                                    </button>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <div className="flex items-center gap-1.5 flex-1">
                                                    <span className="opacity-60 font-semibold">{currency}</span>
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={parseFloat(inputs.currentSavings) || undefined}
                                                        name="initialRealGain"
                                                        value={inputs.initialRealGain || ''}
                                                        placeholder="0"
                                                        onChange={(e) => {
                                                            const raw = e.target.value;
                                                            const num = raw === '' ? 0 : Math.max(0, parseFloat(raw) || 0);
                                                            const maxSav = parseFloat(inputs.currentSavings) || 0;
                                                            setRealGainPctDraft(null);
                                                            setInputs(prev => ({
                                                                ...prev,
                                                                initialRealGain: maxSav > 0 ? Math.min(num, maxSav) : num,
                                                                initialRealGainFromHistory: false,
                                                            }));
                                                        }}
                                                        className={`w-full h-8 px-2.5 rounded-lg border text-sm font-semibold ${isLight ? 'bg-white border-amber-300 text-slate-900' : 'bg-black/30 border-amber-400/30 text-white'}`}
                                                    />
                                                </div>
                                                <div className="flex items-center gap-1 w-24 shrink-0">
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={100}
                                                        step="0.1"
                                                        name="initialRealGainPct"
                                                        disabled={!(parseFloat(inputs.currentSavings) > 0)}
                                                        value={(() => {
                                                            if (realGainPctDraft !== null) return realGainPctDraft;
                                                            const sav = parseFloat(inputs.currentSavings) || 0;
                                                            const gain = Math.min(sav, parseFloat(inputs.initialRealGain) || 0);
                                                            if (sav <= 0 || gain <= 0) return '';
                                                            return String(Math.round((gain / sav) * 1000) / 10);
                                                        })()}
                                                        placeholder="0"
                                                        onFocus={() => {
                                                            const sav = parseFloat(inputs.currentSavings) || 0;
                                                            const gain = Math.min(sav, parseFloat(inputs.initialRealGain) || 0);
                                                            setRealGainPctDraft(sav > 0 && gain > 0 ? String(Math.round((gain / sav) * 1000) / 10) : '');
                                                        }}
                                                        onBlur={() => setRealGainPctDraft(null)}
                                                        onChange={(e) => {
                                                            const raw = e.target.value;
                                                            setRealGainPctDraft(raw);
                                                            const sav = parseFloat(inputs.currentSavings) || 0;
                                                            const pct = raw === '' ? 0 : Math.min(100, Math.max(0, parseFloat(raw) || 0));
                                                            setInputs(prev => ({
                                                                ...prev,
                                                                initialRealGain: Math.round((sav * pct) / 100),
                                                                initialRealGainFromHistory: false,
                                                            }));
                                                        }}
                                                        className={`w-full h-8 px-2 rounded-lg border text-sm font-semibold text-center ${isLight ? 'bg-white border-amber-300 text-slate-900' : 'bg-black/30 border-amber-400/30 text-white'}`}
                                                    />
                                                    <span className="opacity-60 font-semibold">%</span>
                                                </div>
                                            </div>
                                            {historyGainEstimate && (
                                                <div className={`text-[11px] ${isLight ? 'text-amber-800/80' : 'text-amber-200/80'}`}>
                                                    {language === 'he'
                                                        ? `לפי היסטוריית השינויים (${historyGainEstimate.entriesUsed} רשומות · ${historyGainEstimate.monthsElapsed} חודשים): רווח ריאלי משוער ${currency}${historyGainEstimate.realGain.toLocaleString()} (נומינלי ${currency}${historyGainEstimate.nominalGain.toLocaleString()})`
                                                        : `From profile history (${historyGainEstimate.entriesUsed} snapshots · ${historyGainEstimate.monthsElapsed} mo): est. real gain ${currency}${historyGainEstimate.realGain.toLocaleString()} (nominal ${currency}${historyGainEstimate.nominalGain.toLocaleString()})`}
                                                </div>
                                            )}
                                        </div>

                                        {/* Effective tax summary */}
                                        {(() => {
                                            const sav = parseFloat(inputs.currentSavings) || 0;
                                            const ex = Math.min(sav, parseFloat(inputs.taxExemptSavings) || 0);
                                            const gain = Math.min(sav, parseFloat(inputs.initialRealGain) || 0);
                                            const gainPct = sav > 0 ? (gain / sav) * 100 : 0;
                                            const taxPct = parseFloat(inputs.taxRate) || 0;
                                            const effTaxToday = sav > 0 ? (gain / sav) * (1 - ex / sav) * taxPct : 0;
                                            const sampleNet = 15000;
                                            const sampleGross = effTaxToday < 100 ? Math.round(sampleNet / (1 - effTaxToday / 100)) : sampleNet;
                                            return (
                                                <div className={`p-2.5 rounded-lg border flex flex-col gap-1 text-[11px] ${isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-white/5 border-white/10 text-slate-300'}`}>
                                                    <div className="flex items-center justify-between">
                                                        <span>{language === 'he' ? 'שיעור רווח ריאלי היום:' : 'Real gain share today:'}</span>
                                                        <span className="font-semibold">{gainPct.toFixed(1)}%</span>
                                                    </div>
                                                    <div className="flex items-center justify-between">
                                                        <span>{language === 'he' ? 'מס אפקטיבי על משיכה היום:' : 'Effective withdrawal tax today:'}</span>
                                                        <span className="font-semibold text-amber-400">{effTaxToday.toFixed(2)}%</span>
                                                    </div>
                                                    <div className="flex items-center justify-between opacity-80">
                                                        <span>{language === 'he' ? `לדוגמה, למשיכת ${currency}15,000 נטו:` : `E.g. for ${currency}15,000 net:`}</span>
                                                        <span className="font-semibold">{currency}{sampleGross.toLocaleString()} {language === 'he' ? 'ברוטו' : 'gross'}</span>
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </div>

                                    <div className={`flex justify-end px-4 py-2.5 border-t ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                                        <button
                                            type="button"
                                            onClick={() => setShowTaxExemptRow(false)}
                                            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                                        >
                                            {language === 'he' ? 'סגור' : 'Close'}
                                        </button>
                                    </div>
                                </div>
                            </div>,
                            document.body
                        )}

                        <div className="grid grid-cols-[1.3fr_0.7fr] gap-3">
                            <InputGroup language={language}
                                label={goalSeekWithdrawal != null
                                    ? (language === 'he' ? 'משיכה נטו ממוצעת לפי היעד' : 'Average net withdrawal for target')
                                    : t('monthlyNetIncomeDesired')}
                                name="monthlyNetIncomeDesired"
                                endAction={
                                    <div className="flex h-full">
                                        <button
                                            onClick={() => setShowIncomeSchedule(true)}
                                            title={language === 'he' ? 'הכנסה לפי שנים' : 'Income by year'}
                                            className={`p-1 h-full flex items-center justify-center transition-colors ${hasIncomeOverrides
                                                    ? 'text-amber-400 hover:text-amber-300'
                                                    : (isLight ? 'text-gray-400 hover:text-gray-600' : 'text-gray-500 hover:text-gray-300')
                                                }`}
                                        >
                                            <Calendar size={14} />
                                        </button>
                                        <button
                                            onClick={() => setShowAdditionalIncome(true)}
                                            title={t('additionalIncome')}
                                            className={`p-1 h-full flex items-center justify-center transition-colors ${(inputs.additionalYearlyIncome?.length > 0)
                                                    ? 'text-green-400 hover:text-green-300'
                                                    : (isLight ? 'text-gray-400 hover:text-gray-600' : 'text-gray-500 hover:text-gray-300')
                                                }`}
                                        >
                                            <PlusCircle size={14} />
                                        </button>
                                    </div>
                                }
                                value={
                                    goalSeekWithdrawal != null || (hasIncomeOverrides && averageYearlyIncomeOverride != null)
                                        ? ''
                                        : (inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.FOUR_PERCENT ||
                                            inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.PERCENTAGE ||
                                            inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.INTEREST_ONLY ||
                                            inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.VPW ||
                                            inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.CAPE)
                                            ? Math.round(netWithdrawal || 0)
                                            : inputs.monthlyNetIncomeDesired
                                }
                                onChange={handleChange}
                                prefix={(goalSeekWithdrawal != null || (hasIncomeOverrides && averageYearlyIncomeOverride != null)) ? null : currency}
                                prefixAction={!hasIncomeOverrides && goalSeekWithdrawal == null && hasParkedIncomeOverrides ? (() => {
                                    const restoreLabel = language === 'he' ? 'החזרת ההכנסה המשתנה לפי שנה' : 'Restore the per-year income';
                                    return (
                                        <button
                                            type="button"
                                            onClick={() => setInputs(prev => ({ ...prev, yearlyIncomeOverrides: prev.yearlyIncomeOverridesParked || {}, yearlyIncomeOverridesParked: {} }))}
                                            title={restoreLabel}
                                            aria-label={restoreLabel}
                                            className={`p-0.5 rounded transition-colors ${isLight ? 'text-blue-500 hover:text-blue-700 hover:bg-blue-50' : 'text-blue-400 hover:text-blue-200 hover:bg-white/10'}`}
                                        >
                                            <Undo2 size={12} />
                                        </button>
                                    );
                                })() : null}
                                icon={<Wallet size={14} className="text-green-400" />}
                                extraLabel={grossWithdrawal ? `(${t('gross')}: ${formatCurrency(grossWithdrawal)})` : null}
                                disabled={
                                    goalSeekWithdrawal != null ||
                                    inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.FOUR_PERCENT ||
                                    inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.PERCENTAGE ||
                                    inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.INTEREST_ONLY ||
                                    inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.VPW ||
                                    inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.CAPE
                                }
                                richContent={goalSeekWithdrawal != null ? (
                                    <bdi className={`text-xs font-medium ${isLight ? 'text-gray-900' : 'text-white'}`}>
                                        {formatCurrency(results?.goalSeekEffectiveWithdrawal ?? goalSeekWithdrawal)}
                                    </bdi>
                                ) : (hasIncomeOverrides && averageYearlyIncomeOverride != null ? (() => {
                                    const desired = parseFloat(inputs.monthlyNetIncomeDesired) || 0;
                                    const resetLabel = language === 'he'
                                        ? `חזרה להכנסה קבועה ${formatCurrency(desired)} (ההכנסה המשתנה נשמרת ואפשר להחזיר אותה)`
                                        : `Back to a fixed income of ${formatCurrency(desired)} (the per-year income is kept and can be restored)`;
                                    return (
                                        <div className="flex items-center gap-1 w-full text-xs" style={{ direction: language === 'he' ? 'rtl' : 'ltr' }}>
                                            <span className={`truncate ${isLight ? 'text-gray-900' : 'text-white'}`}>{formatCurrency(averageYearlyIncomeOverride)}</span>
                                            <span className={isLight ? 'text-gray-400' : 'text-gray-500'}>{language === 'he' ? '←' : '→'}</span>
                                            <span className={`truncate ${isLight ? 'text-gray-400' : 'text-gray-500'}`}>{formatCurrency(desired)}</span>
                                            {/* Clear the per-year income and return to the fixed desired income */}
                                            <button
                                                type="button"
                                                onClick={() => setInputs(prev => ({ ...prev, yearlyIncomeOverridesParked: prev.yearlyIncomeOverrides || {}, yearlyIncomeOverrides: {} }))}
                                                title={resetLabel}
                                                aria-label={resetLabel}
                                                className={`pointer-events-auto ms-auto shrink-0 -me-1 p-0.5 rounded transition-colors ${isLight ? 'text-gray-400 hover:text-red-600 hover:bg-red-50' : 'text-gray-500 hover:text-red-300 hover:bg-white/10'}`}
                                            >
                                                <X size={12} />
                                            </button>
                                        </div>
                                    );
                                })() : null)}
                            />
                            <InputGroup language={language}
                                label={t('inflationRate')}
                                name="inflationRate"
                                value={inputs.inflationRate}
                                onChange={handleChange}
                                icon={<TrendingDown size={14} />}
                                endAction={
                                    <button
                                        type="button"
                                        onClick={() => setShowInflationAnalysis(true)}
                                        title={language === 'he' ? 'ניתוח אינפלציה היסטורית ובחירת אינפלציה' : 'Historical inflation analysis & picker'}
                                        aria-label={language === 'he' ? 'ניתוח אינפלציה היסטורית' : 'Historical inflation analysis'}
                                        className={`p-1 h-full flex items-center justify-center transition-colors ${
                                            isLight ? 'text-amber-600 hover:text-amber-700' : 'text-amber-400/80 hover:text-amber-300'
                                        }`}
                                    >
                                        <History size={14} />
                                    </button>
                                }
                            />
                        </div>

                        <div className="grid grid-cols-[1.3fr_0.7fr] gap-3">
                            <div className="relative">
                                <InputGroup language={language}
                                    label={inputs.enableBuckets ? t('accumulationRate') : t('annualReturnRate')}
                                    name="annualReturnRate"
                                    value={inputs.annualReturnRate}
                                    onChange={handleChange}
                                    icon={<BarChart3 size={14} />}
                                    endAction={
                                        <div className="flex h-full">
                                            <button
                                                onClick={() => {
                                                    variableRatesSnapshotRef.current = { variableRates: inputs.variableRates, safeVariableRates: inputs.safeVariableRates, surplusVariableRates: inputs.surplusVariableRates, variableRatesEnabled: inputs.variableRatesEnabled };
                                                    setActiveVRType('accumulation');
                                                    setShowVariableRates(true);
                                                }}
                                                disabled={!inputs.variableRatesEnabled}
                                                className={`p-1 transition-colors h-full flex items-center justify-center ${!inputs.variableRatesEnabled
                                                    ? 'text-gray-500 cursor-not-allowed opacity-40'
                                                    : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')}`}
                                                title={t ? t('variableRates') : 'Variable Rates'}
                                            >
                                                <Activity size={16} />
                                            </button>
                                            <div className={`w-px mx-0.5 ${isLight ? 'bg-gray-300' : 'bg-gray-700'}`}></div>
                                            <button
                                                onClick={() => {
                                                    if (inputs.enableBuckets) {
                                                        setInputs(prev => ({ ...prev, enableBuckets: false }));
                                                    } else {
                                                        setInputs(prev => ({
                                                            ...prev,
                                                            enableBuckets: true,
                                                            bucketSafeRate: prev.bucketSafeRate !== undefined ? prev.bucketSafeRate : 2,
                                                            bucketSurplusRate: prev.bucketSurplusRate !== undefined ? prev.bucketSurplusRate : 7
                                                        }));
                                                    }
                                                }}
                                                className={`p-1 rounded transition-colors h-full flex items-center justify-center ${inputs.enableBuckets
                                                    ? (isLight ? 'bg-indigo-100 text-indigo-600' : 'bg-indigo-500/20 text-indigo-400')
                                                    : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')
                                                    }`}
                                                title={t('bucketStrategy')}
                                            >
                                                <Layers size={16} />
                                            </button>
                                            <div className={`w-px mx-0.5 ${isLight ? 'bg-gray-300' : 'bg-gray-700'}`}></div>
                                            <button
                                                onClick={() => { scenarioSnapshotRef.current = { scenarioEnabled: inputs.scenarioEnabled, scenario: inputs.scenario }; setShowScenario(true); }}
                                                className={`p-1 transition-colors h-full flex items-center justify-center ${inputs.scenarioEnabled
                                                    ? 'text-orange-400'
                                                    : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')}`}
                                                title={language === 'he' ? 'תרחיש שוק' : 'Market Scenario'}
                                            >
                                                <TrendingDown size={16} />
                                            </button>
                                        </div>
                                    }
                                />
                            </div>
                            <InputGroup language={language}
                                label={t('taxRate')}
                                name="taxRate"
                                value={inputs.taxRate}
                                onChange={handleChange}
                                icon={<Landmark size={14} />}
                            />
                        </div>

                        {/* Bucket Strategy Details (Greyed out when Buckets mode is off) */}
                        <div className={`grid grid-cols-2 gap-3 p-1 rounded-lg border transition-all ${inputs.enableBuckets
                            ? (isLight ? 'bg-indigo-50/60 border-indigo-200' : 'bg-indigo-900/20 border-indigo-400/40')
                            : (isLight ? 'bg-gray-100/60 border-gray-200 opacity-50 grayscale' : 'bg-white/5 border-white/10 opacity-45 grayscale')
                            }`}>
                            <InputGroup language={language}
                                label={t('safeRate')}
                                name="bucketSafeRate"
                                value={inputs.bucketSafeRate}
                                onChange={handleChange}
                                disabled={!inputs.enableBuckets}
                                disabledStyle={!inputs.enableBuckets}
                                icon={<ShieldCheck size={14} className={inputs.enableBuckets ? 'text-emerald-500' : 'text-gray-400'} />}
                                prefix="%"
                                endAction={
                                    <div className="flex items-center h-full">
                                        <button
                                            onClick={() => {
                                                variableRatesSnapshotRef.current = { variableRates: inputs.variableRates, safeVariableRates: inputs.safeVariableRates, surplusVariableRates: inputs.surplusVariableRates, variableRatesEnabled: inputs.variableRatesEnabled };
                                                setActiveVRType('safe');
                                                setShowVariableRates(true);
                                            }}
                                            disabled={!inputs.enableBuckets || !inputs.variableRatesEnabled}
                                            className={`p-1 transition-colors h-full flex items-center justify-center ${(!inputs.enableBuckets || !inputs.variableRatesEnabled)
                                                ? 'text-gray-500 cursor-not-allowed opacity-40'
                                                : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')}`}
                                            title={t ? t('variableRates') : 'Variable Rates'}
                                        >
                                            <Activity size={15} />
                                        </button>
                                        <div className={`w-px h-4 mx-0.5 ${isLight ? 'bg-gray-300' : 'bg-gray-700'}`}></div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                safeBucketSnapshotRef.current = {
                                                    bucketSafeAmount: inputs.bucketSafeAmount ?? null,
                                                    bucketSafeDrawMode: inputs.bucketSafeDrawMode || 'weak',
                                                    bucketSafeWeakOrder: inputs.bucketSafeWeakOrder || 'chronological',
                                                    bucketSafeRefill: Boolean(inputs.bucketSafeRefill),
                                                    bucketSafeRefillTaxable: inputs.bucketSafeRefillTaxable !== false,
                                                };
                                                setShowSafeBucketAmount(true);
                                            }}
                                            disabled={!inputs.enableBuckets}
                                            className={`p-1 rounded transition-colors h-full flex items-center justify-center ${!inputs.enableBuckets
                                                ? 'text-gray-500 cursor-not-allowed opacity-40'
                                                : (inputs.bucketSafeAmount !== null && inputs.bucketSafeAmount !== undefined && inputs.bucketSafeAmount !== '')
                                                    ? (isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400')
                                                    : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')}`}
                                            title={inputs.bucketSafeAmount !== null && inputs.bucketSafeAmount !== undefined && inputs.bucketSafeAmount !== ''
                                                ? (language === 'he'
                                                    ? `סכום דלי בטוח: ₪${Math.round(parseFloat(inputs.bucketSafeAmount) || 0).toLocaleString()}`
                                                    : `Safe Bucket: $${Math.round(parseFloat(inputs.bucketSafeAmount) || 0).toLocaleString()}`)
                                                : (language === 'he' ? 'קביעת סכום לדלי הבטוח (אוטומטי: מקסימום נדרש)' : 'Set Safe Bucket amount (Auto: max required)')}
                                        >
                                            <SlidersHorizontal size={14} />
                                        </button>
                                        <div className={`w-px h-4 mx-0.5 ${isLight ? 'bg-gray-300' : 'bg-gray-700'}`}></div>
                                        {(() => {
                                            const hasCustomTax = inputs.bucketSafeTaxRate !== null && inputs.bucketSafeTaxRate !== undefined && inputs.bucketSafeTaxRate !== '';
                                            const effectiveTax = hasCustomTax ? parseFloat(inputs.bucketSafeTaxRate) : (parseFloat(inputs.taxRate) || 0);
                                            const isNominal = inputs.bucketSafeTaxMode === 'nominal';
                                            const safeVal = Number.isFinite(effectiveTax) ? effectiveTax : 0;
                                            return (
                                                <button
                                                    ref={safeTaxBtnRef}
                                                    type="button"
                                                    disabled={!inputs.enableBuckets}
                                                    onClick={() => {
                                                        if (safeTaxPopoverPos) {
                                                            setSafeTaxPopoverPos(null);
                                                            return;
                                                        }
                                                        const rect = safeTaxBtnRef.current?.getBoundingClientRect();
                                                        if (!rect) return;
                                                        const popW = 248;
                                                        const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left + rect.width / 2 - popW / 2));
                                                        const top = Math.min(window.innerHeight - 230, rect.bottom + 6);
                                                        setSafeTaxPopoverPos({ top, left });
                                                    }}
                                                    title={language === 'he'
                                                        ? `מס רווחי הון לדלי הבטוח: ${safeVal}% (${isNominal ? 'נומינלי — פיקדון/מק״מ שקלי' : 'ריאלי — צמוד מדד'}) — לחץ לשינוי`
                                                        : `Safe Bucket capital gains tax: ${safeVal}% (${isNominal ? 'nominal — unindexed shekel' : 'real — CPI-indexed'}) — click to change`}
                                                    className={`px-1 rounded text-[10px] leading-none font-medium tabular-nums whitespace-nowrap h-full flex items-center justify-center transition-colors ${!inputs.enableBuckets
                                                        ? 'text-gray-500 cursor-not-allowed opacity-40'
                                                        : (hasCustomTax || isNominal)
                                                            ? (isLight ? 'bg-amber-100/90 text-amber-800 hover:bg-amber-200/80' : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30')
                                                            : (isLight ? 'text-slate-500 hover:text-slate-800 hover:bg-slate-200/70' : 'text-gray-400 hover:text-gray-200 hover:bg-white/10')
                                                        }`}
                                                >
                                                    {safeVal}%
                                                </button>
                                            );
                                        })()}
                                    </div>
                                }
                            />
                            <InputGroup language={language}
                                label={t('surplusRate')}
                                name="bucketSurplusRate"
                                value={inputs.bucketSurplusRate}
                                onChange={handleChange}
                                disabled={!inputs.enableBuckets}
                                disabledStyle={!inputs.enableBuckets}
                                icon={<Gem size={14} className={inputs.enableBuckets ? 'text-purple-500' : 'text-gray-400'} />}
                                prefix="%"
                                endAction={
                                    <button
                                        onClick={() => {
                                            variableRatesSnapshotRef.current = { variableRates: inputs.variableRates, safeVariableRates: inputs.safeVariableRates, surplusVariableRates: inputs.surplusVariableRates, variableRatesEnabled: inputs.variableRatesEnabled };
                                            setActiveVRType('surplus');
                                            setShowVariableRates(true);
                                        }}
                                        disabled={!inputs.enableBuckets || !inputs.variableRatesEnabled}
                                        className={`p-1 transition-colors flex items-center justify-center ${(!inputs.enableBuckets || !inputs.variableRatesEnabled)
                                            ? 'text-gray-500 cursor-not-allowed opacity-40'
                                            : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')}`}
                                        title={t ? t('variableRates') : 'Variable Rates'}
                                    >
                                        <Activity size={16} />
                                    </button>
                                }
                            />
                        </div>

                        {/* Withdrawal Strategy Selector */}
                        <div className={`${containerClass} rounded-xl p-2 space-y-1 !mt-2.5`}>
                            <div className="flex items-center gap-1 mb-1">
                                <PiggyBank size={14} className={isLight ? 'text-emerald-600' : 'text-emerald-400'} />
                                <label className={`text-xs font-medium ${headerLabelClass}`}>{t('withdrawalStrategy')}</label>
                                {/* Variable rates: independent of the withdrawal strategy (any strategy can run on per-year rates) */}
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={!!inputs.variableRatesEnabled}
                                    onClick={() => setInputs(prev => ({ ...prev, variableRatesEnabled: !prev.variableRatesEnabled }))}
                                    title={t('variableRatesDesc')}
                                    className={`ms-auto inline-flex items-center gap-1.5 h-4 text-[10px] md:text-xs font-medium leading-none transition-colors ${inputs.variableRatesEnabled
                                        ? (isLight ? 'text-blue-700' : 'text-blue-300')
                                        : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')
                                        }`}
                                >
                                    {t ? t('variableRates') : 'Variable Rates'}
                                    <span className={`relative inline-block w-6 h-3.5 rounded-full transition-colors ${inputs.variableRatesEnabled ? 'bg-blue-600' : (isLight ? 'bg-slate-300' : 'bg-white/15')}`}>
                                        <span className={`absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white shadow transition-all ${inputs.variableRatesEnabled ? 'start-3' : 'start-0.5'}`} />
                                    </span>
                                </button>
                            </div>
                            <div className="grid grid-cols-3 gap-1">
                                {[
                                    { id: WITHDRAWAL_STRATEGIES.FIXED, label: t('withdrawalFixed'), desc: t('withdrawalFixedDesc') },
                                    { id: WITHDRAWAL_STRATEGIES.FOUR_PERCENT, label: t('withdrawalFourPercent'), desc: t('withdrawalFourPercentDesc') },
                                    { id: WITHDRAWAL_STRATEGIES.PERCENTAGE, label: t('withdrawalPercentage'), desc: t('withdrawalPercentageDesc') },
                                    { id: WITHDRAWAL_STRATEGIES.DYNAMIC, label: t('withdrawalDynamic'), desc: t('withdrawalDynamicDesc') },
                                    { id: WITHDRAWAL_STRATEGIES.INTEREST_ONLY, label: t('withdrawalInterestOnly'), desc: t('withdrawalInterestOnlyDesc') },
                                    { id: WITHDRAWAL_STRATEGIES.GUARDRAILS, label: t('withdrawalGuardrails'), desc: t('withdrawalGuardrailsDesc') },
                                    { id: WITHDRAWAL_STRATEGIES.VPW, label: t('withdrawalVpw'), desc: t('withdrawalVpwDesc') },
                                    {
                                        id: WITHDRAWAL_STRATEGIES.CAPE,
                                        label: t('withdrawalCape'),
                                        desc: `${t('withdrawalCapeDesc')}${capeRatio ? ` — CAPE: ${Number(capeRatio).toFixed(1)}${capeIsLive ? '' : ' (est.)'} → ${(Math.max(0.025, 0.5 / capeRatio + 0.015) * 100).toFixed(1)}%/yr` : ''}`
                                    }
                                ].map(strategy => (
                                    <button
                                        key={strategy.id}
                                        title={strategy.desc}
                                        onClick={() => setInputs(prev => ({ ...prev, withdrawalStrategy: strategy.id }))}
                                        className={`px-2 py-1.5 rounded-lg text-[10px] md:text-xs font-medium transition-all ${(inputs.withdrawalStrategy || WITHDRAWAL_STRATEGIES.FIXED) === strategy.id
                                            ? 'bg-emerald-600 text-white shadow-md'
                                            : (isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/5 text-gray-400 hover:bg-white/10')
                                            }`}
                                    >
                                        {strategy.label}
                                    </button>
                                ))}
                            </div>
                            <p className={`text-[10px] px-1 ${labelClass}`}>
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.FOUR_PERCENT && t('withdrawalFourPercentDesc')}
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.PERCENTAGE && t('withdrawalPercentageDesc')}
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC && t('withdrawalDynamicDesc')}
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.INTEREST_ONLY && t('withdrawalInterestOnlyDesc')}
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.GUARDRAILS && t('withdrawalGuardrailsDesc')}
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.VPW && t('withdrawalVpwDesc')}
                                {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.CAPE && (
                                    <>{t('withdrawalCapeDesc')}{capeRatio ? ` — CAPE: ${Number(capeRatio).toFixed(1)}${capeIsLive ? '' : ' (est.)'} → ${(Math.max(0.025, 0.5 / capeRatio + 0.015) * 100).toFixed(1)}%/yr` : ''}</>
                                )}
                                {(!inputs.withdrawalStrategy || inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.FIXED) && t('withdrawalFixedDesc')}
                            </p>


                            {/* Percentage Rate Input (only for percentage strategy) */}
                            {inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.PERCENTAGE && (
                                <InputGroup language={language}
                                    label={t('withdrawalPercentageRate')}
                                    name="withdrawalPercentage"
                                    value={inputs.withdrawalPercentage || 4}
                                    onChange={handleChange}
                                    icon={<BarChart3 size={14} />}
                                />
                            )}
                        </div>
                    </div>
                    ) : (
                    <div className="animate-in fade-in slide-in-from-right-2 duration-200 flex-1 flex flex-col min-h-0">
                        {/* Life Events Timeline */}
                        <LifeEventsManager
                            events={inputs.lifeEvents || []}
                            onChange={(newEvents) => {
                                setInputs(prev => ({ ...prev, lifeEvents: newEvents }));
                            }}
                            t={t}
                            language={language}
                            currentAge={parseFloat(inputs.currentAge) || 0}
                            retirementAge={parseFloat(inputs.retirementStartAge) || 67}
                            retirementEndAge={parseFloat(inputs.retirementEndAge) || 100}
                            birthDate={inputs.birthdate}
                            results={results}
                            setInputs={setInputs}
                            calculationMode={calculationMode}
                            simulationType={simulationType}
                            profiles={profiles}
                            updateProfile={updateProfile}
                            currentProfileId={currentProfileId}
                            currentInputs={inputs}
                            autoDisablePastEvents={autoDisablePastEvents}
                        />
                    </div>
            )}
                    {showSafeBucketAmount && (
                        <Suspense fallback={null}>
                            <SafeBucketAmountModal
                                isOpen={showSafeBucketAmount}
                                onClose={() => setShowSafeBucketAmount(false)}
                                onCancel={() => {
                                    if (safeBucketSnapshotRef.current) {
                                        setInputs(prev => ({ ...prev, ...safeBucketSnapshotRef.current }));
                                    }
                                }}
                                onPreview={(updates) => {
                                    setInputs(prev => ({ ...prev, ...updates }));
                                }}
                                onSave={(updates) => {
                                    setInputs(prev => ({ ...prev, ...updates }));
                                }}
                                onApplyScenario={(scenarioUpdates) => {
                                    setInputs(prev => ({ ...prev, ...scenarioUpdates }));
                                }}
                                inputs={inputs}
                                results={results}
                                language={language}
                            />
                        </Suspense>
                    )}
                    {showVariableRates && (
                        <Suspense fallback={null}>
                            <VariableRatesModal
                                isOpen={true}
                                onClose={() => setShowVariableRates(false)}
                                onCancel={() => {
                                    if (variableRatesSnapshotRef.current) setInputs(prev => ({ ...prev, ...variableRatesSnapshotRef.current }));
                                    setShowVariableRates(false);
                                }}
                                onPreview={(newRates) => {
                                    const key = activeVRType === 'accumulation' ? 'variableRates' :
                                        activeVRType === 'safe' ? 'safeVariableRates' : 'surplusVariableRates';
                                    setInputs(prev => ({ ...prev, [key]: newRates, variableRatesEnabled: true }));
                                }}
                                startYear={inputs.enableBuckets ? (activeVRType === 'accumulation' ? currentYear : startYear) : currentYear}
                                endYear={inputs.enableBuckets ? (activeVRType === 'accumulation' ? startYear : endYear) : endYear}
                                retirementStartYear={startYear}
                                retirementEndYear={endYear}
                                currentRate={
                                    activeVRType === 'accumulation' ? inputs.annualReturnRate :
                                        activeVRType === 'safe' ? inputs.bucketSafeRate :
                                            inputs.bucketSurplusRate
                                }
                                variableRates={
                                    activeVRType === 'accumulation' ? (inputs.variableRates || {}) :
                                        activeVRType === 'safe' ? (inputs.safeVariableRates || {}) :
                                            (inputs.surplusVariableRates || {})
                                }
                                bucketType={activeVRType}
                                onSave={(newRates) => {
                                    const key = activeVRType === 'accumulation' ? 'variableRates' :
                                        activeVRType === 'safe' ? 'safeVariableRates' : 'surplusVariableRates';
                                    setInputs(prev => ({ ...prev, [key]: newRates, variableRatesEnabled: true }));
                                }}
                                language={language}
                                t={t}
                                inputs={inputs}
                            />
                        </Suspense>
                    )}

                    {showScenario && (
                        <Suspense fallback={null}>
                            <ScenarioModal
                                isOpen={true}
                                onClose={() => setShowScenario(false)}
                                onSave={(updates) => setInputs(prev => ({ ...prev, ...updates }))}
                                onPreview={(updates) => setInputs(prev => ({ ...prev, ...updates }))}
                                onCancel={() => { if (scenarioSnapshotRef.current) setInputs(prev => ({ ...prev, ...scenarioSnapshotRef.current })); setShowScenario(false); }}
                                inputs={inputs}
                                language={language}
                                t={t}
                                aiProvider={aiProvider}
                                aiModel={aiModel}
                                apiKeyOverride={apiKeyOverride}
                            />
                        </Suspense>
                    )}

                    {showAdditionalIncome && (
                        <Suspense fallback={null}>
                            <AdditionalIncomeModal
                                isOpen={true}
                                onClose={() => setShowAdditionalIncome(false)}
                                inputs={inputs}
                                setInputs={setInputs}
                                t={t}
                                language={language}
                                currency={currency}
                            />
                        </Suspense>
                    )}
                    {showIncomeSchedule && (
                        <Suspense fallback={null}>
                            <IncomeScheduleModal
                                isOpen={true}
                                onClose={() => setShowIncomeSchedule(false)}
                                inputs={inputs}
                                setInputs={setInputs}
                                language={language}
                                currency={currency}
                                startYear={startYear}
                                endYear={endYear}
                            />
                        </Suspense>
                    )}
                    {showInflationAnalysis && (
                        <Suspense fallback={null}>
                            <InflationAnalysisModal
                                isOpen={true}
                                onClose={() => setShowInflationAnalysis(false)}
                                inputs={inputs}
                                onApplyInflation={(rate) => setInputs(prev => ({ ...prev, inflationRate: rate }))}
                                language={language}
                            />
                        </Suspense>
                    )}

                    {/* Safe Bucket Separate Tax Popover */}
                    {safeTaxPopoverPos && createPortal(
                        <div
                            ref={safeTaxPopoverRef}
                            dir={language === 'he' ? 'rtl' : 'ltr'}
                            style={{ top: safeTaxPopoverPos.top, left: safeTaxPopoverPos.left, width: 248 }}
                            className={`fixed z-[120000] rounded-xl p-3 shadow-2xl border space-y-2.5 text-xs ${isLight
                                ? 'bg-white border-slate-200 text-slate-800'
                                : 'bg-slate-900 border-white/15 text-gray-100'}`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-bold flex items-center gap-1.5">
                                    <ShieldCheck size={13} className="text-emerald-500" />
                                    {language === 'he' ? 'מס רווחי הון — דלי בטוח' : 'Safe Bucket Capital Gains Tax'}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setSafeTaxPopoverPos(null)}
                                    className={`p-0.5 rounded ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                                >
                                    <X size={13} />
                                </button>
                            </div>

                            {/* Quick Presets */}
                            <div className="grid grid-cols-3 gap-1">
                                {[
                                    {
                                        id: 'inherit',
                                        label: language === 'he' ? `כללי (${parseFloat(inputs.taxRate) || 0}%)` : `General (${parseFloat(inputs.taxRate) || 0}%)`,
                                        active: (inputs.bucketSafeTaxRate === null || inputs.bucketSafeTaxRate === undefined || inputs.bucketSafeTaxRate === '') && (inputs.bucketSafeTaxMode || 'real') === 'real',
                                        apply: () => setInputs(prev => ({ ...prev, bucketSafeTaxRate: null, bucketSafeTaxMode: 'real' })),
                                    },
                                    {
                                        id: 'nominal15',
                                        label: language === 'he' ? '15% נומ׳' : '15% nom',
                                        active: parseFloat(inputs.bucketSafeTaxRate) === 15 && inputs.bucketSafeTaxMode === 'nominal',
                                        apply: () => setInputs(prev => ({ ...prev, bucketSafeTaxRate: 15, bucketSafeTaxMode: 'nominal' })),
                                    },
                                    {
                                        id: 'exempt0',
                                        label: language === 'he' ? '0% פטור' : '0% free',
                                        active: inputs.bucketSafeTaxRate !== null && inputs.bucketSafeTaxRate !== '' && parseFloat(inputs.bucketSafeTaxRate) === 0,
                                        apply: () => setInputs(prev => ({ ...prev, bucketSafeTaxRate: 0, bucketSafeTaxMode: 'real' })),
                                    },
                                ].map(preset => (
                                    <button
                                        key={preset.id}
                                        type="button"
                                        onClick={preset.apply}
                                        className={`px-1.5 py-1.5 rounded-lg text-[10px] font-semibold transition-colors border ${preset.active
                                            ? (isLight ? 'bg-emerald-50 border-emerald-400 text-emerald-800' : 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200')
                                            : (isLight ? 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>

                            {/* Custom rate + Real/Nominal toggle */}
                            <div className="flex items-center gap-2">
                                <div className="relative flex-1">
                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.5"
                                        placeholder={`${parseFloat(inputs.taxRate) || 0}`}
                                        value={inputs.bucketSafeTaxRate === null || inputs.bucketSafeTaxRate === undefined ? '' : inputs.bucketSafeTaxRate}
                                        onChange={(e) => {
                                            const raw = e.target.value;
                                            if (raw === '') {
                                                setInputs(prev => ({ ...prev, bucketSafeTaxRate: null }));
                                            } else {
                                                const n = Math.min(100, Math.max(0, parseFloat(raw)));
                                                if (!isNaN(n)) setInputs(prev => ({ ...prev, bucketSafeTaxRate: n }));
                                            }
                                        }}
                                        className={`w-full rounded-lg py-1 px-2 text-xs tabular-nums border ${isLight
                                            ? 'bg-slate-50 border-slate-300 text-slate-900'
                                            : 'bg-black/30 border-white/20 text-white'}`}
                                    />
                                    <span className={`absolute top-1/2 -translate-y-1/2 text-[10px] pointer-events-none ${language === 'he' ? 'left-2' : 'right-2'} ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>%</span>
                                </div>
                                <div className={`flex rounded-lg p-0.5 border text-[10px] ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-black/30 border-white/10'}`}>
                                    <button
                                        type="button"
                                        onClick={() => setInputs(prev => ({ ...prev, bucketSafeTaxMode: 'real' }))}
                                        className={`px-2 py-0.5 rounded-md font-medium transition-colors ${(inputs.bucketSafeTaxMode || 'real') === 'real'
                                            ? (isLight ? 'bg-white text-slate-900 shadow-sm' : 'bg-white/15 text-white')
                                            : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                    >
                                        {language === 'he' ? 'ריאלי' : 'Real'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setInputs(prev => ({ ...prev, bucketSafeTaxMode: 'nominal' }))}
                                        className={`px-2 py-0.5 rounded-md font-medium transition-colors ${inputs.bucketSafeTaxMode === 'nominal'
                                            ? (isLight ? 'bg-white text-amber-800 shadow-sm' : 'bg-amber-500/25 text-amber-200')
                                            : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                    >
                                        {language === 'he' ? 'נומינלי' : 'Nom.'}
                                    </button>
                                </div>
                            </div>

                            <p className={`text-[10px] leading-snug ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {inputs.bucketSafeTaxMode === 'nominal'
                                    ? (language === 'he'
                                        ? 'מס נומינלי (למשל 15% בפיקדון/מק״מ/כספית שקלית) חל גם על חלק האינפלציה.'
                                        : 'Nominal tax (e.g. 15% on unindexed deposits/Makam) taxes inflation gains as well.')
                                    : (language === 'he'
                                        ? 'מס ריאלי (למשל 25% צמוד מדד) חל רק על הרווח שמעל האינפלציה.'
                                        : 'Real tax (e.g. 25% CPI-indexed) applies only to gains above inflation.')}
                            </p>
                        </div>,
                        document.body
                    )}

                    {/* Prompt Preview Overlay */}
                    {promptText && createPortal(
                        <div className="fixed inset-0 flex items-center justify-center bg-black/55 backdrop-blur-sm" style={promptOverlayStyle} dir={language === 'he' ? 'rtl' : 'ltr'} onClick={() => setPromptText(null)}>
                            <div data-draggable-modal style={promptDragStyle} className={`relative w-full max-w-lg mx-4 rounded-2xl overflow-hidden shadow-2xl max-h-[70vh] flex flex-col ${isLight ? 'bg-white ring-1 ring-slate-200' : 'bg-gradient-to-br from-gray-900 to-blue-950 ring-1 ring-white/15'}`} onClick={e => e.stopPropagation()}>
                                <div onMouseDown={onPromptDragMouseDown} className={`flex items-center justify-between p-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'border-gray-200' : 'border-white/10'}`}>
                                    <span className={`text-sm font-bold ${isLight ? 'text-gray-900' : 'text-white'}`}>AI Prompt</span>
                                    <button onClick={() => setPromptText(null)} className={`p-1 rounded-lg transition-colors ${isLight ? 'hover:bg-gray-100' : 'hover:bg-white/10'}`}>
                                        <X size={16} className={isLight ? 'text-gray-500' : 'text-gray-400'} />
                                    </button>
                                </div>
                                <pre className={`p-3 text-xs overflow-auto custom-scrollbar scrollbar-right flex-1 whitespace-pre-wrap font-mono ${isLight ? 'text-gray-700' : 'text-gray-300'}`}>{promptText}</pre>
                            </div>
                        </div>,
                        document.body
                    )}
                </div>
            );
}

            function InputGroup({label, name, value, onChange, icon, prefix, prefixAction, type = "text", extraLabel, extraContent, titleActions, disabled = false, error, disabledStyle = false, language, endAction, richContent}) {
    const {theme} = useTheme();
            const isLight = theme === 'light';

            return (
            // min-w-0 everywhere: in a narrow grid column the title actions must not spill into the next column
            <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex justify-between items-center gap-1 min-h-6 min-w-0">
                    <label className={`text-xs font-medium flex items-center gap-1 h-4 whitespace-nowrap min-w-0 ${isLight ? 'text-gray-700' : 'text-gray-200'}`} title={typeof label === 'string' ? label : undefined}>
                        {icon && <span className="shrink-0 flex">{icon}</span>}
                        <span className="truncate">{label}</span>
                    </label>
                    {(extraLabel || titleActions) && (
                        <div className="flex items-center gap-0.5 shrink-0">
                            {extraLabel && (
                                <span className="text-[10px] text-yellow-400 font-medium">
                                    {extraLabel}
                                </span>
                            )}
                            {titleActions}
                        </div>
                    )}
                </div>
                <div className="flex gap-1">
                    <div className="relative flex-1">
                        {prefix && (
                            <span className={`absolute left-2 top-1/2 -translate-y-1/2 text-xs ${disabled ? 'text-gray-500' : 'text-gray-400'}`}>
                                {prefix}
                            </span>
                        )}
                        {prefixAction && (
                            <span className="absolute left-5 top-1/2 -translate-y-1/2 z-10 flex">
                                {prefixAction}
                            </span>
                        )}
                        {type === 'date' ? (
                            <LocalizedDateInput
                                name={name}
                                value={value}
                                onChange={(val, e) => onChange?.(e || { target: { name, value: val } })}
                                language={language}
                                disabled={disabled}
                                isLight={isLight}
                                className={`w-full rounded-lg py-1 px-2 text-xs transition-all ${error
                                    ? 'border-red-500 focus:ring-red-500'
                                    : ''
                                    } ${disabled
                                        ? (isLight
                                            ? 'bg-gray-100 border border-gray-200 text-gray-500 cursor-not-allowed'
                                            : 'bg-white/5 border border-white/20 text-gray-400 cursor-not-allowed')
                                        : (isLight
                                            ? 'bg-white border border-gray-300 text-gray-900'
                                            : 'bg-black/20 border border-white/50 text-white')
                                    } ${disabledStyle ? 'opacity-50 grayscale' : ''}`}
                            />
                        ) : (
                        <input
                            type={type}
                            name={name}
                            value={value}
                            onChange={onChange}
                            disabled={disabled}
                            autoComplete="off"
                            dir={language === 'he' ? 'rtl' : 'ltr'}
                            className={`w-full rounded-lg py-1 px-2 text-xs transition-all ${prefixAction ? 'pl-10' : (prefix ? 'pl-5' : '')} ${extraContent ? (language === 'he' ? '' : 'pr-16') : ''} ${error
                                ? 'border-red-500 focus:ring-red-500'
                                : ''
                                } ${disabled
                                    ? (isLight
                                        ? 'bg-gray-100 border border-gray-200 text-gray-500 cursor-not-allowed'
                                        : 'bg-white/5 border border-white/20 text-gray-400 cursor-not-allowed')
                                    : (isLight
                                        ? 'bg-white border border-gray-300 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500'
                                        : 'bg-black/20 border border-white/50 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500')
                                } ${disabledStyle ? 'opacity-50 grayscale' : ''} ${richContent ? 'text-transparent' : ''}`}
                        />
                        )}
                        {richContent && (
                            <div className="absolute inset-0 flex items-center px-2 pointer-events-none">
                                {richContent}
                            </div>
                        )}
                        {extraContent}
                    </div>
                    {endAction}
                </div>
                {error && (
                    <span className="text-[10px] text-red-400">{error}</span>
                )}
            </div>
            );
}
