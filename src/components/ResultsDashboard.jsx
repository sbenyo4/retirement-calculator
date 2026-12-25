import React, { useState, useMemo, useCallback, useEffect, useRef, Suspense } from 'react';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useProfileHistory } from '../hooks/useProfileHistory';
import { calculateRetirementProjection } from '../utils/calculator';
import { applyChartScenarioInput } from '../utils/chartScenarioInputs';
import { applyResolvedWithdrawalTarget } from '../utils/calculators/goalSeek';
import { getProjectedYear } from '../utils/dateUtils';
import { computeEndBalanceRange, getAvailableEndBalanceRangeModes, readSavedEndBalanceRangeMode, saveEndBalanceRangeMode } from '../utils/endBalanceRange';
import { WITHDRAWAL_STRATEGIES } from '../constants';
import { LayoutDashboard, BrainCircuit, Wallet, ClipboardList } from 'lucide-react';
import { canShowPurchasingPower, toPurchasingPower } from '../utils/valueView';
import { useDisplayPref } from '../utils/displayPrefs';
import { useDelayedFlag } from '../hooks/useDelayedFlag';
import { EndBalanceTargetModal } from './results/EndBalanceTargetModal';
import { RetirementTargetModal } from './results/RetirementTargetModal';
import { Assumptions } from './results/Assumptions';
import { AccumulationBreakdownModal } from './results/AccumulationBreakdownModal';
import { BalanceChart } from './results/BalanceChart';
import { FundingSummary } from './results/FundingSummary';
import { ComparisonTable } from './results/ComparisonTable';
import { PlanSummaryCards } from './results/PlanSummaryCards';
import ErrorBoundary from './common/ErrorBoundary';

const AmortizationTableModal = React.lazy(() => import('./AmortizationTable').then(m => ({ default: m.AmortizationTableModal })));
const SensitivityRangeModal = React.lazy(() => import('./SensitivityRangeChart').then(m => ({ default: m.SensitivityRangeModal })));
const SensitivityHeatmapModal = React.lazy(() => import('./SensitivityHeatmap').then(m => ({ default: m.SensitivityHeatmapModal })));
const InflationModal = React.lazy(() => import('./InflationRealityCheck').then(m => ({ default: m.InflationModal })));
const HistoricalBacktestModal = React.lazy(() => import('./HistoricalBacktestModal'));
const StrategyComparison = React.lazy(() => import('./results/StrategyComparison'));
const AIInsightsView = React.lazy(() => import('./AIInsightsView'));
const BudgetPlanner = React.lazy(() => import('./BudgetPlanner'));
const TaxEfficiencyModal = React.lazy(() => import('./TaxEfficiencyModal'));
const LeversModal = React.lazy(() => import('./LeversModal'));
const PensionIncomeModal = React.lazy(() => import('./PensionIncomeModal'));
const FiscalUpdateModal = React.lazy(() => import('./FiscalUpdateModal').then(m => ({ default: m.FiscalUpdateModal })));
const AgeHorizonModal = React.lazy(() => import('./AgeHorizonModal'));
const TotalBalancesModal = React.lazy(() => import('./TotalBalancesModal'));
const WithdrawalFrequencyModal = React.lazy(() => import('./WithdrawalFrequencyModal'));
const ProfileJourney = React.lazy(() => import('./results/ProfileJourney'));
const RetirementSummaryView = React.lazy(() => import('./RetirementSummaryView'));

export const ResultsDashboard = React.memo(function ResultsDashboard({ results: rawResults, inputs, setInputs, t, language, calculationMode, aiResults, simulationResults, aiLoading, aiError, profiles, selectedProfileIds, setSelectedProfileIds, profileResults, profileContext, showInterestSensitivity, setShowInterestSensitivity, showIncomeSensitivity, setShowIncomeSensitivity, showAgeSensitivity, setShowAgeSensitivity, aiProvider, aiModel, apiKeyOverride, aiInsightsData, setAiInsightsData, fiscalParameters, fiscalParametersUpdatedAt, familyStatus, onUpdateFiscalData, saveGlobalPension, geminiApiKey, onFullWidthChange, activeProfileId, onOpenActualsCheckIn, onOpenProfileHistory, onOpenLifeEvents }) {
    // ALL HOOKS MUST BE AT THE TOP - React rules of hooks
    const { theme } = useTheme();
    const { currentUser } = useAuth();
    const isLight = theme === 'light';
    // Amounts view (switched next to the inflation field): 'account' = the shekels the account will show
    // (engine output, default); 'today' = the same money in today's purchasing power (an estimate).
    // Main results only, not in compare mode.
    const [valueView] = useDisplayPref('valueView');
    const purchasingPowerView = valueView === 'today' && canShowPurchasingPower(inputs) && calculationMode !== 'compare';
    const results = useMemo(
        () => (purchasingPowerView ? toPurchasingPower(rawResults, inputs) : rawResults),
        [purchasingPowerView, rawResults, inputs]
    );
    // State hooks
    const [orderedSelections, setOrderedSelections] = useState([]);
    const [showSensitivityModal, setShowSensitivityModal] = useState(false);
    const [showHeatmapModal, setShowHeatmapModal] = useState(false);
    const [showAmortizationModal, setShowAmortizationModal] = useState(false);
    const [showInflationModal, setShowInflationModal] = useState(false);
    const [showPensionModal, setShowPensionModal] = useState(false);
    const [showFiscalModal, setShowFiscalModal] = useState(false);
    const [showProfileJourney, setShowProfileJourney] = useState(false);
    const [showAgeHorizonModal, setShowAgeHorizonModal] = useState(false);
    const [showTotalBalancesModal, setShowTotalBalancesModal] = useState(false);
    const [showWithdrawalFrequencyModal, setShowWithdrawalFrequencyModal] = useState(false);
    const pensionAiCacheRef = useRef(new Map());
    const [activeTab, setActiveTab] = useState('numerical'); // 'numerical' | 'insights' | 'budget'
    const [showStrategyComparison, setShowStrategyComparison] = useState(false);
    const [strategyTable, setStrategyTable] = useState(false);
    const [fanSelected, setFanSelected] = useState(false);
    const [showRetirementTargetModal, setShowRetirementTargetModal] = useState(false);
    const [showEndBalanceTargetModal, setShowEndBalanceTargetModal] = useState(false);
    const [showAccumulationBreakdownModal, setShowAccumulationBreakdownModal] = useState(false);
    const [showTaxEfficiencyModal, setShowTaxEfficiencyModal] = useState(false);
    const [showLeversModal, setShowLeversModal] = useState(false);
    const [showHistoricalBacktestModal, setShowHistoricalBacktestModal] = useState(false);
    const [showActualTrend, setShowActualTrend] = useState(false);
    const profileHistoryState = useProfileHistory(currentUser?.uid, activeProfileId);

    const showAiLoadingSpinner = useDelayedFlag(aiLoading);

    useEffect(() => {
        setActiveTab(calculationMode === 'ai' ? 'insights' : 'numerical');
        setShowProfileJourney(false);
    }, [calculationMode]);

    // The journey of the compared profiles takes the whole page: no parameters panel and no tabs, only the way back
    const journeyOpen = calculationMode === 'compare' && showProfileJourney && activeTab === 'numerical';
    useEffect(() => {
        onFullWidthChange?.(activeTab === 'summary' || journeyOpen);
        return () => onFullWidthChange?.(false);
    }, [activeTab, journeyOpen, onFullWidthChange]);

    useEffect(() => {
        const handler = () => setActiveTab('budget');
        window.addEventListener('rc-open-budget-tab', handler);
        return () => window.removeEventListener('rc-open-budget-tab', handler);
    }, []);

    // Persisted toggle for End-Balance Range display:
    // 'custom' = reordered user variable rates | 'market' = realistic market volatility at same avg rate | 'bucket' = Safe Bucket 0..Max range
    const [endBalanceRangeMode, setEndBalanceRangeMode] = useState(readSavedEndBalanceRangeMode);
    const hasCustomVariableRates = Boolean(inputs?.variableRatesEnabled);
    const hasBucketsEnabled = Boolean(inputs?.enableBuckets);
    const availableRangeModes = useMemo(
        () => getAvailableEndBalanceRangeModes({ variableRatesEnabled: hasCustomVariableRates, enableBuckets: hasBucketsEnabled }),
        [hasCustomVariableRates, hasBucketsEnabled]
    );
    const effectiveRangeMode = availableRangeModes.includes(endBalanceRangeMode)
        ? endBalanceRangeMode
        : availableRangeModes[0];
    const toggleEndBalanceRangeMode = useCallback(() => {
        setEndBalanceRangeMode((prev) => {
            const cur = availableRangeModes.includes(prev) ? prev : availableRangeModes[0];
            const next = availableRangeModes[(availableRangeModes.indexOf(cur) + 1) % availableRangeModes.length];
            saveEndBalanceRangeMode(next);
            return next;
        });
    }, [availableRangeModes]);

    useEffect(() => {
        const handler = (e) => {
            const id = e.detail;
            if (id === 'tab:budget')            setActiveTab('budget');
            if (id === 'tab:insights')          setActiveTab('insights');
            if (id === 'tab:summary')           setActiveTab('summary');
            if (id === 'tab:results')           setActiveTab('numerical');
            if (id === 'open:pension')          setShowPensionModal(true);
            if (id === 'open:fiscal')           setShowFiscalModal(true);
            if (id === 'open:sensitivityRange') setShowSensitivityModal(true);
            if (id === 'open:heatmap')          setShowHeatmapModal(true);
            if (id === 'open:amortization')     setShowAmortizationModal(true);
            if (id === 'open:accumulationBreakdown') setShowAccumulationBreakdownModal(true);
            if (id === 'open:inflationCheck')   setShowInflationModal(true);
            if (id === 'open:levers')           setShowLeversModal(true);
            if (id === 'open:taxEfficiency')    setShowTaxEfficiencyModal(true);
            if (id === 'open:strategyComparison') { setActiveTab('numerical'); setShowStrategyComparison(true); }
            if (id === 'open:withdrawalFrequency') setShowWithdrawalFrequencyModal(true);
            if (id === 'open:ageHorizon')       setShowAgeHorizonModal(true);
            if (id === 'open:totalBalances')    setShowTotalBalancesModal(true);
            if (id === 'open:journey') {
                setActiveTab('summary');
                setTimeout(() => window.dispatchEvent(new CustomEvent('app:summaryCommand', { detail: 'open:journey' })), 150);
            }
            if (id === 'open:historicalBacktest') setShowHistoricalBacktestModal(true);
            if (id === 'open:actualsCheckIn')   onOpenActualsCheckIn?.();
            if (id === 'open:budgetAI' || id === 'open:budgetStats' || id === 'open:budgetFixedVar' || id === 'open:budgetLocations') {
                setActiveTab('budget');
                // BudgetPlanner may not be mounted yet — re-fire after it renders
                setTimeout(() => window.dispatchEvent(new CustomEvent('app:budgetCommand', { detail: id })), 350);
            }
        };
        window.addEventListener('app:command', handler);
        return () => window.removeEventListener('app:command', handler);
    }, [onOpenActualsCheckIn]);

    // Note: showInterestSensitivity and showIncomeSensitivity are now received as props

    // Keep profile selections in UI order synchronized with parent state so
    // multi-select never collapses to a single visible profile column.
    useEffect(() => {
        setOrderedSelections(prev => {
            const nonProfileSelections = prev.filter(sel => !sel.startsWith('profile_'));
            const prevProfileSelections = prev.filter(sel => sel.startsWith('profile_'));
            const selectedProfileTokens = selectedProfileIds.map(id => `profile_${id}`);

            const keptProfiles = prevProfileSelections.filter(sel => selectedProfileTokens.includes(sel));
            const addedProfiles = selectedProfileTokens.filter(sel => !keptProfiles.includes(sel));

            return [...nonProfileSelections, ...keptProfiles, ...addedProfiles];
        });
    }, [selectedProfileIds]);

    // Determine which results to display
    let activeResults = results;
    let isAiMode = calculationMode === 'ai';
    const isCompareMode = calculationMode === 'compare';
    const singleComparison = isCompareMode && selectedProfileIds?.length === 1
        ? profileResults?.find(r => r.id === selectedProfileIds[0])
        : null;
    const modalInputs = singleComparison?.inputs ?? inputs;
    let isMathMode = calculationMode === 'mathematical';

    // Dynamic strategy in math mode should use simulation results
    const isDynamicInMathMode = isMathMode && results?.goalSeekBaseWithdrawal == null &&
        inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
    const wantsSimulation = calculationMode === 'simulations' || isDynamicInMathMode;
    const isSimMode = wantsSimulation && Boolean(simulationResults);

    // Get ordered columns for display (combines basic selections and profile selections)
    const orderedColumns = useMemo(() => {
        try {
            const columns = [];

            orderedSelections.forEach(sel => {
                if (sel === 'math') {
                    columns.push({ type: 'math', data: results, name: t('mathematical'), color: '#60a5fa', bgClass: 'bg-blue-500/5' });
                } else if (sel === 'sim') {
                    columns.push({ type: 'sim', data: simulationResults, name: t('simulations'), color: '#f472b6', bgClass: 'bg-pink-500/5' });
                } else if (sel === 'ai') {
                    columns.push({ type: 'ai', data: aiResults, name: t('aiMode'), color: '#a78bfa', bgClass: 'bg-purple-500/5' });
                } else if (sel.startsWith('profile_')) {
                    const profileId = sel.replace('profile_', '');
                    const pr = profileResults?.find(p => p.id === profileId);
                    if (pr) {
                        const idx = profileResults.findIndex(p => p.id === profileId);
                        columns.push({
                            type: 'profile',
                            id: profileId,
                            data: pr.results,
                            pending: pr.pending,
                            name: pr.name,
                            color: `hsl(${idx * 137.5 % 360}, 70%, 60%)`,
                            bgClass: 'bg-white/5',
                            profileData: pr.inputs ?? profiles?.find(p => p.id === profileId)?.data
                        });
                    }
                }
            });

            return columns;
        } catch {
            // Silently handle expected errors during profile loading
            return [];
        }
    }, [orderedSelections, results, simulationResults, aiResults, profileResults, profiles, t]);

    // When a target end balance is set, the main projection uses the goal-seek resolved
    // withdrawal (FIXED strategy). Side analyses must start from the same base.
    const goalSeekBaseWithdrawal = results?.goalSeekBaseWithdrawal ?? null;
    const analysisInputs = useMemo(
        () => applyResolvedWithdrawalTarget(inputs, goalSeekBaseWithdrawal),
        [inputs, goalSeekBaseWithdrawal]
    );

    const sensitivityResults = useMemo(() => {
        try {
            if (!showInterestSensitivity && !showIncomeSensitivity && !showAgeSensitivity) return null;

            let baseInputs, baseName, color;

            if (isCompareMode) {
                // Use the first visible column for sensitivity
                if (orderedColumns.length === 0) return null;

                const firstCol = orderedColumns[0];
                color = firstCol.color;
                baseName = firstCol.name;

                if (firstCol.type === 'math') {
                    baseInputs = analysisInputs;
                } else if (firstCol.type === 'sim' || firstCol.type === 'ai') {
                    baseInputs = analysisInputs; // Simulations and AI are based on same inputs
                } else if (firstCol.type === 'profile' && firstCol.profileData) {
                    baseInputs = firstCol.profileData;
                } else {
                    return null;
                }
            } else if (isMathMode) {
                // Use current inputs for mathematical mode
                baseInputs = analysisInputs;
                baseName = t('currentInputs') || 'Current';
                color = '#60a5fa'; // Blue like math mode
            } else {
                return null; // Sensitivity not supported in other modes
            }

            let inputsMinus, inputsPlus, minusLabel, plusLabel, canShowMinus = true;

            if (showInterestSensitivity) {
                inputsMinus = applyChartScenarioInput(baseInputs, 'annualReturnRate', parseFloat(baseInputs.annualReturnRate) - 1);
                inputsPlus = applyChartScenarioInput(baseInputs, 'annualReturnRate', parseFloat(baseInputs.annualReturnRate) + 1);
                minusLabel = t('returnMinus1');
                plusLabel = t('returnPlus1');
            } else if (showIncomeSensitivity) {
                inputsMinus = applyChartScenarioInput(baseInputs, 'monthlyNetIncomeDesired', parseFloat(baseInputs.monthlyNetIncomeDesired) - 1000);
                inputsPlus = applyChartScenarioInput(baseInputs, 'monthlyNetIncomeDesired', parseFloat(baseInputs.monthlyNetIncomeDesired) + 1000);
                minusLabel = t('incomeMinus1000');
                plusLabel = t('incomePlus1000');
            } else if (showAgeSensitivity) {
                const currentAge = parseFloat(baseInputs.currentAge);
                const retireAge = parseFloat(baseInputs.retirementStartAge);
                // Can only show -1 if retirement age - 1 > current age
                canShowMinus = (retireAge - 1) > currentAge;
                if (canShowMinus) {
                    inputsMinus = { ...baseInputs, retirementStartAge: retireAge - 1 };
                }
                inputsPlus = { ...baseInputs, retirementStartAge: retireAge + 1 };
                minusLabel = t('retireMinus1');
                plusLabel = t('retirePlus1');
            }

            return {
                minus: canShowMinus && inputsMinus ? calculateRetirementProjection(inputsMinus, t) : null,
                plus: calculateRetirementProjection(inputsPlus, t),
                baseName,
                minusLabel,
                plusLabel,
                color,
                canShowMinus
            };
        } catch {
            // Silently return null for expected validation errors during profile loading
            return null;
        }
    }, [showInterestSensitivity, showIncomeSensitivity, showAgeSensitivity, isCompareMode, isMathMode, orderedColumns, analysisInputs, t]);

    if (isAiMode && aiResults) {
        activeResults = aiResults;
    } else if (isSimMode && simulationResults) {
        activeResults = simulationResults;
    }
    // In compare mode, we stick with 'results' (Math) as the primary active set for the summary cards (if shown) 
    // or just use all 3 for the table/chart.

    // IMPORTANT: All hooks must be called BEFORE any early returns!
    // Memoized currency formatter for performance
    const currencyFormatter = useMemo(() => {
        return new Intl.NumberFormat(language === 'he' ? 'he-IL' : 'en-US', {
            style: 'currency',
            currency: language === 'he' ? 'ILS' : 'USD',
            maximumFractionDigits: 0
        });
    }, [language]);

    const formatCurrency = useCallback((value) => {
        if (!Number.isFinite(value)) return '∞';
        return currencyFormatter.format(value);
    }, [currencyFormatter]);

    const STRATEGY_LINES = useMemo(() => [
        { key: WITHDRAWAL_STRATEGIES.FIXED,         label: language === 'he' ? 'לפי היעד'    : 'Target',         color: '#60a5fa' },
        { key: WITHDRAWAL_STRATEGIES.FOUR_PERCENT,  label: language === 'he' ? 'כלל 4%'      : '4% Rule',       color: '#34d399' },
        { key: WITHDRAWAL_STRATEGIES.PERCENTAGE,    label: language === 'he' ? '% מהתיק'     : '% of Portfolio', color: '#a78bfa' },
        { key: WITHDRAWAL_STRATEGIES.DYNAMIC,       label: language === 'he' ? 'דינמי'       : 'Dynamic',       color: '#fb923c' },
        { key: WITHDRAWAL_STRATEGIES.GUARDRAILS,    label: language === 'he' ? 'גדרות'       : 'Guardrails',    color: '#f472b6' },
        { key: WITHDRAWAL_STRATEGIES.INTEREST_ONLY, label: language === 'he' ? 'ריבית בלבד'  : 'Interest Only', color: '#facc15' },
        { key: WITHDRAWAL_STRATEGIES.VPW,           label: 'VPW',                                               color: '#2dd4bf' },
        { key: WITHDRAWAL_STRATEGIES.CAPE,          label: 'CAPE',                                              color: '#f87171' },
    ], [language]);

    // In comparison mode, use the first selected profile/scenario. Fallback to current inputs.
    const sensitivityInputs = useMemo(() => {
        if (!isCompareMode) return inputs;

        if (orderedColumns.length > 0) {
            const firstCol = orderedColumns[0];
            if (firstCol.type === 'profile' && firstCol.profileData) {
                return firstCol.profileData;
            }
            // For math/sim/ai types, they use the current 'inputs' prop
            return inputs;
        }

        return inputs;
    }, [isCompareMode, inputs, orderedColumns]);

    const variableRatesBounds = useMemo(() => {
        if (activeTab !== 'numerical' || isCompareMode || activeResults?.simulationRange) return null;
        // Range must be built around the same base as the displayed (possibly goal-seek resolved) projection
        return computeEndBalanceRange({ inputs: analysisInputs, activeResults, mode: effectiveRangeMode });
    }, [analysisInputs, activeTab, isCompareMode, activeResults, effectiveRangeMode]);

    const sensitivitySourceName = useMemo(() => {
        if (!isCompareMode) return t('currentInputs') || 'Current Inputs';

        if (orderedColumns.length > 0) {
            return orderedColumns[0].name;
        }

        return t('currentInputs') || 'Current Inputs';
    }, [isCompareMode, orderedColumns, t]);

    // NOW we can have early returns (after all hooks are called)
    // Loading State
    if (showAiLoadingSpinner) {
        return (
            <div className={`p-8 text-center space-y-4 rounded-2xl border animate-pulse ${isLight ? 'bg-white border-slate-200' : 'bg-white/5 border-white/10'}`}>
                <div className={`inline-block animate-spin rounded-full h-8 w-8 border-b-2 ${isLight ? 'border-blue-600' : 'border-white'}`}></div>
                <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{t('calculatingWithAI')}</p>
            </div>
        );
    }

    // Error State
    if (aiError) {
        return (
            <div className={`p-6 text-center space-y-2 rounded-2xl border ${isLight ? 'bg-red-50 border-red-200' : 'bg-red-500/10 border-red-500/30'}`}>
                <div className={`font-bold text-lg ${isLight ? 'text-red-700' : 'text-red-400'}`}>{t('aiError')}</div>
                <p className={`text-sm ${isLight ? 'text-red-600' : 'text-red-200'}`}>{aiError}</p>
            </div>
        );
    }

    if (!activeResults) return null;

    const { history } = activeResults;
    const explain = metric => <Assumptions inputs={inputs} result={activeResults} language={language}
        light={isLight} ai={isAiMode && !!aiResults} today={purchasingPowerView && activeResults === results}
        metric={metric} name={metric === 'funding' ? (language === 'he' ? 'כיסוי המשיכות' : 'Funding') : t(metric)}
        fiscalUpdatedAt={fiscalParametersUpdatedAt} />;

    const startYear = getProjectedYear(inputs.retirementStartAge, inputs.currentAge, inputs.birthdate, inputs.manualAge);

    return (
        <div className="space-y-3 flex flex-col lg:flex-1 lg:min-h-0">
            {wantsSimulation && !simulationResults && activeTab === 'numerical' && (
                <p role="status" className="text-xs opacity-75">
                    {language === 'he'
                        ? 'הסימולציה עדיין אינה זמינה. מוצגת התחזית המתמטית.'
                        : 'The simulation is unavailable. Showing the mathematical projection.'}
                </p>
            )}
            {/* View Toggle */}
            {!journeyOpen && <div className={`flex p-1.5 gap-1.5 rounded-xl shrink-0 border ${isLight ? 'bg-slate-200/70 border-slate-200/80' : 'bg-slate-900/50 border-white/10'}`}>
                <button
                    onClick={() => setActiveTab('numerical')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-[15px] transition-all ${activeTab === 'numerical'
                        ? (isLight
                            ? 'bg-white text-blue-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                        : (isLight
                            ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                            : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                        }`}
                >
                    <LayoutDashboard size={18} className={activeTab === 'numerical' && !isLight ? 'text-blue-400' : ''} />
                    {t('numericalResults') || 'Numerical Results'}
                </button>
                <button
                    onClick={() => setActiveTab('insights')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-[15px] transition-all ${activeTab === 'insights'
                        ? (isLight
                            ? 'bg-white text-purple-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                        : aiInsightsData?.readinessScore != null
                            ? (isLight
                                ? 'font-medium text-purple-700/80 hover:text-purple-900 hover:bg-white/60'
                                : 'font-medium text-purple-300/80 hover:text-purple-200 hover:bg-white/5')
                            : (isLight
                                ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                        }`}
                >
                    <BrainCircuit size={18} className={activeTab === 'insights' && !isLight ? 'text-purple-400' : ''} />
                    {t('aiInsights') || 'AI Insights'}
                    {aiInsightsData?.readinessScore != null && (
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full leading-none tabular-nums ${
                            aiInsightsData.readinessScore > 75
                                ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                                : aiInsightsData.readinessScore > 50
                                    ? (isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300')
                                    : (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                        }`}>
                            {aiInsightsData.readinessScore}
                        </span>
                    )}
                </button>
                <button
                    onClick={() => setActiveTab('budget')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-[15px] transition-all ${activeTab === 'budget'
                        ? (isLight
                            ? 'bg-white text-emerald-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                        : (isLight
                            ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                            : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                        }`}
                >
                    <Wallet size={18} className={activeTab === 'budget' && !isLight ? 'text-emerald-400' : ''} />
                    {t('budget') || 'Budget'}
                </button>
                <button
                    onClick={() => setActiveTab('summary')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-[15px] transition-all ${activeTab === 'summary'
                        ? (isLight
                            ? 'bg-white text-indigo-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                        : (isLight
                            ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                            : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                        }`}
                >
                    <ClipboardList size={18} className={activeTab === 'summary' && !isLight ? 'text-indigo-400' : ''} />
                    {language === 'he' ? 'סיכום' : 'Summary'}
                </button>
            </div>}

            {activeTab === 'summary' ? (
                <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-indigo-400" /></div>}>
                    <RetirementSummaryView
                        profileHistoryState={profileHistoryState}
                        profileName={profiles?.find(profile => profile.id === activeProfileId)?.name}
                        purchasingPowerView={purchasingPowerView}
                        inputs={inputs}
                        valueViewEnabled={calculationMode !== 'compare'}
                        results={results}
                        accountResults={rawResults}
                        language={language}
                        aiInsightsData={aiInsightsData}
                        fiscalParameters={fiscalParameters}
                        fiscalParametersUpdatedAt={fiscalParametersUpdatedAt}
                        familyStatus={familyStatus}
                        onOpenBudget={() => setActiveTab('budget')}
                        onOpenInsights={() => setActiveTab('insights')}
                        onOpenPension={() => setShowPensionModal(true)}
                        onOpenAgeHorizon={() => setShowAgeHorizonModal(true)}
                        onOpenTotalBalances={() => setShowTotalBalancesModal(true)}
                        onOpenTaxEfficiency={() => setShowTaxEfficiencyModal(true)}
                        onOpenLevers={() => setShowLeversModal(true)}
                        onOpenHistoricalBacktest={() => setShowHistoricalBacktestModal(true)}
                        onOpenActualsCheckIn={onOpenActualsCheckIn}
                        onOpenInflation={() => setShowInflationModal(true)}
                        onOpenSensitivity={() => setShowSensitivityModal(true)}
                        onOpenHeatmap={() => setShowHeatmapModal(true)}
                        onOpenSafeBucket={() => window.dispatchEvent(new Event('rc-open-safe-bucket-modal'))}
                        onOpenScenario={() => window.dispatchEvent(new CustomEvent('app:command', { detail: 'open:scenario' }))}
                        onOpenChecklist={() => window.dispatchEvent(new CustomEvent('rc-navigate-to-item', { detail: { source: 'checklist' } }))}
                        activeProfileId={activeProfileId}
                        onOpenProfileHistory={onOpenProfileHistory}
                        onOpenLifeEvents={() => {
                            setActiveTab('numerical');
                            onOpenLifeEvents?.();
                        }}
                    />
                </Suspense>
            ) : activeTab === 'insights' ? (
                <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-purple-400" /></div>}>
                    {/* Desktop: fill the column down to the bottom of the parameters panel and scroll inside,
                        without adding height of its own (the row height stays set by the parameters panel) */}
                    <div className="lg:relative lg:flex-1 lg:min-h-0">
                        <div className="lg:absolute lg:inset-0">
                        <AIInsightsView
                            inputs={inputs}
                            results={rawResults}
                            aiProvider={aiProvider}
                            aiModel={aiModel}
                            apiKeyOverride={apiKeyOverride}
                            language={language}
                            t={t}
                            insightsData={aiInsightsData}
                            onInsightsChange={setAiInsightsData}
                        />
                        </div>
                    </div>
                </Suspense>
            ) : activeTab === 'budget' ? (
                <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-emerald-400" /></div>}>
                    <BudgetPlanner
                        inputs={inputs}
                        setInputs={setInputs}
                        results={results}
                        t={t}
                        language={language}
                        isLight={isLight}
                        aiProvider={aiProvider}
                        aiModel={aiModel}
                        apiKeyOverride={apiKeyOverride}
                    />
                </Suspense>
            ) : journeyOpen ? (
                <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-indigo-400" /></div>}>
                    <ProfileJourney
                        profiles={profiles} comparedIds={selectedProfileIds} context={profileContext}
                        language={language} isLight={isLight} onBack={() => setShowProfileJourney(false)}
                    />
                </Suspense>
            ) : (
                <div className="space-y-3">
                    {/* Funding and income coverage */}
                    {!isCompareMode && (
                        <FundingSummary
                            activeResults={activeResults} isLight={isLight} language={language} t={t}
                            isAiMode={isAiMode} isSimMode={isSimMode} explain={explain} inputs={inputs}
                            formatCurrency={formatCurrency}
                            setShowEndBalanceTargetModal={setShowEndBalanceTargetModal}
                            purchasingPowerView={purchasingPowerView} rawResults={rawResults}
                            variableRatesBounds={variableRatesBounds} availableRangeModes={availableRangeModes}
                            toggleEndBalanceRangeMode={toggleEndBalanceRangeMode}
                        />
                    )}

                    {/* Comparison View or Standard Summary Cards */}
                    {isCompareMode ? (
                        <ComparisonTable
                            selectedProfileIds={selectedProfileIds} orderedSelections={orderedSelections}
                            setOrderedSelections={setOrderedSelections}
                            setSelectedProfileIds={setSelectedProfileIds}
                            setShowInterestSensitivity={setShowInterestSensitivity}
                            setShowIncomeSensitivity={setShowIncomeSensitivity}
                            setShowAgeSensitivity={setShowAgeSensitivity} orderedColumns={orderedColumns}
                            isLight={isLight} t={t} aiResults={aiResults}
                            setShowSensitivityModal={setShowSensitivityModal}
                            setShowHeatmapModal={setShowHeatmapModal}
                            setShowInflationModal={setShowInflationModal}
                            setShowPensionModal={setShowPensionModal}
                            setShowAgeHorizonModal={setShowAgeHorizonModal} language={language}
                            onCompareJourneys={() => setShowProfileJourney(true)}
                            showInterestSensitivity={showInterestSensitivity}
                            showIncomeSensitivity={showIncomeSensitivity}
                            showAgeSensitivity={showAgeSensitivity} profiles={profiles} inputs={inputs}
                            sensitivityResults={sensitivityResults}
                            fiscalParametersUpdatedAt={fiscalParametersUpdatedAt}
                            formatCurrency={formatCurrency}
                        />
                    ) : (
                        <PlanSummaryCards
                            activeResults={activeResults} inputs={inputs} language={language}
                            formatCurrency={formatCurrency} t={t}
                            setShowRetirementTargetModal={setShowRetirementTargetModal} isLight={isLight}
                            setShowAccumulationBreakdownModal={setShowAccumulationBreakdownModal}
                            explain={explain} setShowTaxEfficiencyModal={setShowTaxEfficiencyModal}
                            startYear={startYear}
                        />
                    )}

                    {/* Chart */}
                    <BalanceChart
                        isCompareMode={isCompareMode} isSimMode={isSimMode} activeResults={activeResults}
                        fanSelected={fanSelected} showStrategyComparison={showStrategyComparison}
                        profileHistoryState={profileHistoryState} inputs={inputs}
                        showActualTrend={showActualTrend} analysisInputs={analysisInputs}
                        purchasingPowerView={purchasingPowerView} language={language}
                        orderedColumns={orderedColumns} isLight={isLight} t={t} isAiMode={isAiMode}
                        sensitivityResults={sensitivityResults} strategies={STRATEGY_LINES}
                        formatCurrency={formatCurrency} setShowAmortizationModal={setShowAmortizationModal}
                        setShowStrategyComparison={setShowStrategyComparison} setFanSelected={setFanSelected}
                        setStrategyTable={setStrategyTable}
                        setShowHistoricalBacktestModal={setShowHistoricalBacktestModal}
                        setShowActualTrend={setShowActualTrend} activeProfileId={activeProfileId}
                        onOpenActualsCheckIn={onOpenActualsCheckIn}
                    />

                </div >
            )}
            {/* Modals — outside the tab ternary so they work from any tab */}
            {strategyTable && (
                <Suspense fallback={null}>
                    <StrategyComparison inputs={analysisInputs} strategies={STRATEGY_LINES} language={language}
                        light={isLight} formatCurrency={formatCurrency} onClose={() => setStrategyTable(false)} />
                </Suspense>
            )}
            {showAmortizationModal && (
                <Suspense fallback={null}>
                    <AmortizationTableModal
                        isOpen={true}
                        onClose={() => setShowAmortizationModal(false)}
                        history={history}
                        t={t}
                        language={language}
                    />
                </Suspense>
            )}

            <ErrorBoundary t={t}>
            {showSensitivityModal && (
                <Suspense fallback={null}>
                    <SensitivityRangeModal
                        isOpen={true}
                        onClose={() => setShowSensitivityModal(false)}
                        inputs={sensitivityInputs}
                        t={t}
                        language={language}
                        aiProvider={aiProvider}
                        aiModel={aiModel}
                        apiKeyOverride={apiKeyOverride}
                    />
                </Suspense>
            )}

            {showHeatmapModal && (
                <Suspense fallback={null}>
                    <SensitivityHeatmapModal
                        isOpen={true}
                        onClose={() => setShowHeatmapModal(false)}
                        inputs={sensitivityInputs === inputs ? analysisInputs : sensitivityInputs}
                        t={t}
                        language={language}
                        sourceName={sensitivitySourceName}
                    />
                </Suspense>
            )}

            {showInflationModal && (
                <Suspense fallback={null}>
                    <InflationModal
                        isOpen={true}
                        onClose={() => setShowInflationModal(false)}
                        t={t}
                        language={language}
                    />
                </Suspense>
            )}

            {showHistoricalBacktestModal && (
                <Suspense fallback={null}>
                    <HistoricalBacktestModal
                        isOpen={true}
                        onClose={() => setShowHistoricalBacktestModal(false)}
                        inputs={analysisInputs}
                        results={rawResults}
                        language={language}
                    />
                </Suspense>
            )}

            {showFiscalModal && <Suspense fallback={null}>
                <FiscalUpdateModal isOpen onClose={() => setShowFiscalModal(false)} onSave={onUpdateFiscalData}
                    currentParameters={fiscalParameters ?? inputs.fiscalParameters} currentFamilyStatus={familyStatus ?? inputs.familyStatus}
                    t={t} language={language} aiProvider={aiProvider} aiModel={aiModel} apiKeyOverride={apiKeyOverride} geminiApiKey={geminiApiKey} />
            </Suspense>}
            {showPensionModal && (
                <Suspense fallback={null}>
                    <PensionIncomeModal
                        inputs={modalInputs}
                        {...(() => {
                            // Account amounts of whatever is shown (math / dynamic simulation / AI / one compared profile);
                            // the capital, the expenses and the calculated pension amounts follow the purchasing-power view.
                            // Available in every mode, so the button is always in the pension window.
                            const accountView = singleComparison?.results || (activeResults === results ? rawResults : activeResults);
                            return {
                                results: valueView === 'today' ? toPurchasingPower(accountView, modalInputs) : accountView,
                                accountResults: accountView,
                                valueViewEnabled: true,
                            };
                        })()}
                        onClose={() => setShowPensionModal(false)}
                        onSave={async (newIncomeSources, newInterestRate, newAIInsight, newMaslekaSummary, pensionSettings = {}) => {
                            await saveGlobalPension(newIncomeSources, newInterestRate, newAIInsight, newMaslekaSummary ?? null, {
                                ...pensionSettings,
                                saveSourcesGlobally: !activeProfileId,
                            });
                            setInputs(prev => ({
                                ...prev,
                                pensionIncomeSources: newIncomeSources,
                                pensionInterestRate: newInterestRate,
                                ...(pensionSettings.rateStartAge !== undefined ? { pensionRateStartAge: pensionSettings.rateStartAge } : {}),
                                ...(pensionSettings.officialRetirementAge !== undefined ? { pensionOfficialRetirementAge: pensionSettings.officialRetirementAge } : {}),
                                ...(pensionSettings.managerInsuranceAge !== undefined ? { pensionManagerInsuranceAge: pensionSettings.managerInsuranceAge } : {}),
                                ...(pensionSettings.form161d !== undefined ? { pensionForm161d: pensionSettings.form161d } : {}),
                                ...(newAIInsight != null ? { pensionAIInsight: newAIInsight } : {}),
                                pensionMaslekaSummary: newMaslekaSummary ?? null
                            }));
                        }}
                        onUpdateFiscalData={(data) => {
                            if (onUpdateFiscalData) {
                                onUpdateFiscalData(data);
                            } else {
                                setInputs(prev => ({
                                    ...prev,
                                    fiscalParameters: data.parameters,
                                    familyStatus: data.familyStatus
                                }));
                            }
                        }}
                        fiscalParameters={fiscalParameters ?? inputs.fiscalParameters}
                        familyStatus={familyStatus ?? inputs.familyStatus}
                        t={t}
                        language={language}
                        aiProvider={aiProvider}
                        aiModel={aiModel}
                        apiKeyOverride={apiKeyOverride}
                        geminiApiKey={geminiApiKey}
                        getCachedAIAnalysis={(key) => pensionAiCacheRef.current.get(key) || null}
                        onCacheAIAnalysis={(key, analysis) => pensionAiCacheRef.current.set(key, analysis)}
                    />
                </Suspense>
            )}
            {showAgeHorizonModal && (
                <Suspense fallback={null}>
                    <AgeHorizonModal
                        inputs={modalInputs}
                        onClose={() => setShowAgeHorizonModal(false)}
                        t={t}
                        language={language}
                    />
                </Suspense>
            )}
            {showTotalBalancesModal && (
                <Suspense fallback={null}>
                    <TotalBalancesModal
                        inputs={modalInputs}
                        accountResults={rawResults}
                        onClose={() => setShowTotalBalancesModal(false)}
                        onOpenPension={() => setShowPensionModal(true)}
                        language={language}
                    />
                </Suspense>
            )}
            {showWithdrawalFrequencyModal && (
                <Suspense fallback={null}>
                    <WithdrawalFrequencyModal
                        inputs={modalInputs}
                        accountResults={rawResults}
                        onClose={() => setShowWithdrawalFrequencyModal(false)}
                        language={language}
                    />
                </Suspense>
            )}
            <RetirementTargetModal
                isOpen={showRetirementTargetModal}
                onClose={() => setShowRetirementTargetModal(false)}
                inputs={inputs}
                results={activeResults}
                language={language}
                currency={language === 'he' ? '₪' : '$'}
            />
            <EndBalanceTargetModal
                isOpen={showEndBalanceTargetModal}
                onClose={() => setShowEndBalanceTargetModal(false)}
                inputs={inputs}
                results={activeResults}
                language={language}
                currency={language === 'he' ? '₪' : '$'}
            />
            <AccumulationBreakdownModal
                isOpen={showAccumulationBreakdownModal}
                onClose={() => setShowAccumulationBreakdownModal(false)}
                inputs={inputs}
                results={activeResults}
                language={language}
                formatCurrency={formatCurrency}
            />
            {showLeversModal && (
                <Suspense fallback={null}>
                    <LeversModal
                        isOpen={showLeversModal}
                        onClose={() => setShowLeversModal(false)}
                        inputs={analysisInputs}
                        language={language}
                        retirementStartYear={startYear}
                    />
                </Suspense>
            )}
            {showTaxEfficiencyModal && (
                <Suspense fallback={null}>
                    <TaxEfficiencyModal
                        isOpen={showTaxEfficiencyModal}
                        onClose={() => setShowTaxEfficiencyModal(false)}
                        inputs={inputs}
                        results={activeResults}
                        language={language}
                    />
                </Suspense>
            )}
            </ErrorBoundary>
        </div>
    );
});
