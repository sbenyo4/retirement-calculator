import React, { useState, useMemo, useCallback, useEffect, useRef, useDeferredValue, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getProfileHistory } from '../utils/db';
import { calculateRetirementProjection } from '../utils/calculator';
import { applyChartScenarioInput } from '../utils/chartScenarioInputs';
import { applyResolvedWithdrawalTarget } from '../utils/calculators/goalSeek';
import { getProjectedYear } from '../utils/dateUtils';
import { isPlanFunded } from '../utils/calculators/helpers';
import { computeEndBalanceRange, getAvailableEndBalanceRangeModes, readSavedEndBalanceRangeMode, saveEndBalanceRangeMode, getDisplayedRangeMin } from '../utils/endBalanceRange';
import { mergeGlobalPensionFields } from '../utils/pensionFields';
import { summarizeAccumulation } from '../utils/accumulationSummary';
import { summarizePlanVsActual } from '../utils/retirementSummary';
import { AmortizationTableButton, SensitivityRangeButton, SensitivityHeatmapButton, InflationButton, HistoricalBacktestButton } from './ResultsToolbarButtons';
const AmortizationTableModal = React.lazy(() => import('./AmortizationTable').then(m => ({ default: m.AmortizationTableModal })));
const SensitivityRangeModal = React.lazy(() => import('./SensitivityRangeChart').then(m => ({ default: m.SensitivityRangeModal })));
const SensitivityHeatmapModal = React.lazy(() => import('./SensitivityHeatmap').then(m => ({ default: m.SensitivityHeatmapModal })));
const InflationModal = React.lazy(() => import('./InflationRealityCheck').then(m => ({ default: m.InflationModal })));
const HistoricalBacktestModal = React.lazy(() => import('./HistoricalBacktestModal'));
import { PensionIncomeButton } from './PensionIncomeButton';
import { MonthlyBreakEven } from './MonthlyBreakEven';
import { RetirementIncomeCoverageStatus } from './RetirementIncomeCoverageStatus';
import { WITHDRAWAL_STRATEGIES } from '../constants';
import { LayoutDashboard, BrainCircuit, Wallet, Info, X, TrendingUp, PlusCircle, Landmark, Flag, Table2, ReceiptText, ArrowUpDown, Activity, ShieldCheck, CalendarRange, ClipboardList, GripVertical, BookmarkCheck } from 'lucide-react';
import { useDraggable } from '../hooks/useDraggable';
import { canShowPurchasingPower, toPurchasingPower } from '../utils/valueView';
import { useDisplayPref } from '../utils/displayPrefs';
import { ValueViewToggle } from './common/ValueViewToggle';
import { isNominalModel } from '../utils/calculator';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDelayedFlag } from '../hooks/useDelayedFlag';
const AIInsightsView = React.lazy(() => import('./AIInsightsView'));
const BudgetPlanner = React.lazy(() => import('./BudgetPlanner'));
const TaxEfficiencyModal = React.lazy(() => import('./TaxEfficiencyModal'));
const LeversModal = React.lazy(() => import('./LeversModal'));
const PensionIncomeModal = React.lazy(() => import('./PensionIncomeModal'));
const AgeHorizonModal = React.lazy(() => import('./AgeHorizonModal'));
const RetirementSummaryView = React.lazy(() => import('./RetirementSummaryView'));
import { Line } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
} from 'chart.js';

ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
);

const makeAreaGradient = (topRgba, bottomRgba) => (context) => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return topRgba;
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, topRgba);
    gradient.addColorStop(1, bottomRgba);
    return gradient;
};

const retirementMarkerPlugin = {
    id: 'retirementMarker',
    afterDatasetsDraw(chart) {
        const cfg = chart.options?.plugins?.retirementMarker;
        if (!cfg || cfg.index == null || cfg.index < 0) return;
        const { ctx, chartArea, scales: { x } } = chart;
        if (!chartArea || !x) return;

        const floorIdx = Math.floor(cfg.index);
        const ceilIdx = Math.ceil(cfg.index);
        const frac = cfg.index - floorIdx;
        const x1 = x.getPixelForValue(floorIdx);
        const x2 = x.getPixelForValue(ceilIdx);
        if (!Number.isFinite(x1)) return;
        const xPos = Number.isFinite(x2) ? x1 + (x2 - x1) * frac : x1;
        if (xPos < chartArea.left || xPos > chartArea.right) return;

        ctx.save();
        // Dashed vertical line
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = cfg.isLight ? 'rgba(234, 88, 12, 0.55)' : 'rgba(251, 146, 60, 0.65)';
        ctx.moveTo(xPos, chartArea.top + 20);
        ctx.lineTo(xPos, chartArea.bottom);
        ctx.stroke();
        ctx.setLineDash([]);

        // Top pill badge
        if (cfg.label) {
            ctx.font = '600 10px system-ui, -apple-system, sans-serif';
            const textW = ctx.measureText(cfg.label).width;
            const padX = 7;
            const pillW = textW + padX * 2;
            const pillH = 18;
            const pillX = Math.max(chartArea.left + 2, Math.min(chartArea.right - pillW - 2, xPos - pillW / 2));
            const pillY = chartArea.top + 1;
            const r = 6;

            ctx.beginPath();
            ctx.roundRect(pillX, pillY, pillW, pillH, r);
            ctx.fillStyle = cfg.isLight ? 'rgba(255, 247, 237, 0.95)' : 'rgba(124, 45, 18, 0.75)';
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = cfg.isLight ? 'rgba(234, 88, 12, 0.4)' : 'rgba(251, 146, 60, 0.55)';
            ctx.stroke();

            ctx.fillStyle = cfg.isLight ? '#c2410c' : '#fdba74';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(cfg.label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
        }
        ctx.restore();
    }
};

export const ResultsDashboard = React.memo(function ResultsDashboard({ results: rawResults, inputs, setInputs, t, language, calculationMode, aiResults, simulationResults, aiLoading, aiError, profiles, selectedProfileIds, setSelectedProfileIds, profileResults, showInterestSensitivity, setShowInterestSensitivity, showIncomeSensitivity, setShowIncomeSensitivity, showAgeSensitivity, setShowAgeSensitivity, aiProvider, aiModel, apiKeyOverride, aiInsightsData, setAiInsightsData, fiscalParameters, familyStatus, onUpdateFiscalData, saveGlobalPension, geminiApiKey, onFullWidthChange, activeProfileId, onOpenActualsCheckIn, onOpenProfileHistory, onOpenLifeEvents }) {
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
    const [showAgeHorizonModal, setShowAgeHorizonModal] = useState(false);
    const pensionAiCacheRef = useRef(new Map());
    const [activeTab, setActiveTab] = useState('numerical'); // 'numerical' | 'insights' | 'budget'
    const [showStrategyComparison, setShowStrategyComparison] = useState(false);
    const [showRetirementTargetModal, setShowRetirementTargetModal] = useState(false);
    const [showEndBalanceTargetModal, setShowEndBalanceTargetModal] = useState(false);
    const [showAccumulationBreakdownModal, setShowAccumulationBreakdownModal] = useState(false);
    const [showTaxEfficiencyModal, setShowTaxEfficiencyModal] = useState(false);
    const [showLeversModal, setShowLeversModal] = useState(false);
    const [showHistoricalBacktestModal, setShowHistoricalBacktestModal] = useState(false);
    const [showActualTrend, setShowActualTrend] = useState(false);
    const [profileHistoryState, setProfileHistoryState] = useState({ entries: [], fetchedAt: 0 });
    const [historyRefreshTick, setHistoryRefreshTick] = useState(0);

    useEffect(() => {
        const onUpdated = () => setHistoryRefreshTick((n) => n + 1);
        window.addEventListener('rc-profile-history-updated', onUpdated);
        return () => window.removeEventListener('rc-profile-history-updated', onUpdated);
    }, []);

    useEffect(() => {
        const uid = currentUser?.uid;
        if (!uid || !activeProfileId) {
            setProfileHistoryState({ entries: [], fetchedAt: 0 });
            return undefined;
        }
        let cancelled = false;
        getProfileHistory(uid, activeProfileId)
            .then((entries) => {
                if (!cancelled) setProfileHistoryState({ entries: Array.isArray(entries) ? entries : [], fetchedAt: Date.now() });
            })
            .catch(() => {
                if (!cancelled) setProfileHistoryState({ entries: [], fetchedAt: 0 });
            });
        return () => { cancelled = true; };
    }, [currentUser?.uid, activeProfileId, historyRefreshTick]);

    const showAiLoadingSpinner = useDelayedFlag(aiLoading);

    useEffect(() => {
        setActiveTab(calculationMode === 'ai' ? 'insights' : 'numerical');
    }, [calculationMode]);

    useEffect(() => {
        onFullWidthChange?.(activeTab === 'summary');
        return () => onFullWidthChange?.(false);
    }, [activeTab, onFullWidthChange]);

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
            if (id === 'open:sensitivityRange') setShowSensitivityModal(true);
            if (id === 'open:heatmap')          setShowHeatmapModal(true);
            if (id === 'open:amortization')     setShowAmortizationModal(true);
            if (id === 'open:accumulationBreakdown') setShowAccumulationBreakdownModal(true);
            if (id === 'open:inflationCheck')   setShowInflationModal(true);
            if (id === 'open:levers')           setShowLeversModal(true);
            if (id === 'open:taxEfficiency')    setShowTaxEfficiencyModal(true);
            if (id === 'open:strategyComparison') { setActiveTab('numerical'); setShowStrategyComparison(true); }
            if (id === 'open:ageHorizon')       setShowAgeHorizonModal(true);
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
    let isSimMode = calculationMode === 'simulations';
    let isCompareMode = calculationMode === 'compare';
    let isMathMode = calculationMode === 'mathematical';

    // Dynamic strategy in math mode should use simulation results
    const isDynamicInMathMode = isMathMode && results?.goalSeekBaseWithdrawal == null &&
        inputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
    if (isDynamicInMathMode && simulationResults) {
        isSimMode = true;  // Treat as simulation mode for display
    }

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
                            name: pr.name,
                            color: `hsl(${idx * 137.5 % 360}, 70%, 60%)`,
                            bgClass: 'bg-white/5',
                            profileData: profiles?.find(p => p.id === profileId)?.data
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

    const actualsChartSeries = useMemo(() => {
        const hist = activeResults?.history;
        const { entries: profileHistoryEntries, fetchedAt: nowTs } = profileHistoryState;
        if (!Array.isArray(hist) || hist.length === 0 || !Array.isArray(profileHistoryEntries) || profileHistoryEntries.length === 0) {
            return { data: null, count: 0 };
        }
        const curAge = parseFloat(inputs?.currentAge);
        const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;
        const asc = [...profileHistoryEntries]
            .filter((e) => e && Number.isFinite(parseFloat(e.data?.currentSavings)))
            .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

        const series = new Array(hist.length).fill(null);
        let count = 0;
        for (const entry of asc) {
            const bal = Math.round(parseFloat(entry.data.currentSavings));
            const storedAge = parseFloat(entry.data.currentAge);
            const snapAge = Number.isFinite(storedAge)
                ? storedAge
                : (Number.isFinite(curAge) && entry.createdAt && nowTs
                    ? curAge - Math.max(0, (nowTs - entry.createdAt) / MS_PER_YEAR)
                    : NaN);
            if (!Number.isFinite(snapAge)) continue;

            let bestIdx = -1;
            let bestDiff = Infinity;
            for (let i = 0; i < hist.length; i++) {
                const diff = Math.abs((hist[i].age ?? 0) - snapAge);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    bestIdx = i;
                }
            }
            if (bestIdx !== -1 && bestDiff <= 0.75) {
                if (series[bestIdx] === null) count += 1;
                series[bestIdx] = bal;
            }
        }
        return count > 0 ? { data: series, count } : { data: null, count: 0 };
    }, [activeResults?.history, profileHistoryState, inputs?.currentAge]);

    const actualTrendMeta = useMemo(() => {
        const { entries, fetchedAt } = profileHistoryState;
        if (!Array.isArray(entries) || entries.length < 2) return null;
        const summary = summarizePlanVsActual(entries, inputs, fetchedAt || undefined);
        if (!summary?.hasData || summary.annualizedActualPct == null || !(summary.monthsTracked >= 1)) return null;
        const rawRate = summary.annualizedActualPct;
        const clampedRate = Math.round(Math.max(0, Math.min(12, rawRate)) * 10) / 10;
        return {
            rawRate,
            clampedRate,
            wasClamped: Math.abs(rawRate - clampedRate) >= 0.05,
            monthsTracked: summary.monthsTracked,
            shortWindow: summary.monthsTracked < 6,
        };
    }, [profileHistoryState, inputs]);

    const actualTrendProjection = useMemo(() => {
        if (!showActualTrend || !actualTrendMeta || !analysisInputs || isCompareMode) return null;
        try {
            const trendInputs = {
                ...analysisInputs,
                variableRatesEnabled: false,
                scenarioEnabled: false,
                annualReturnRate: actualTrendMeta.clampedRate,
                ...(analysisInputs.enableBuckets ? { bucketSurplusRate: actualTrendMeta.clampedRate } : {}),
            };
            const raw = calculateRetirementProjection(trendInputs);
            return purchasingPowerView ? toPurchasingPower(raw, trendInputs) : raw;
        } catch {
            return null;
        }
    }, [showActualTrend, actualTrendMeta, analysisInputs, isCompareMode, purchasingPowerView]);

    // Memoized Chart Data for performance
    const chartData = useMemo(() => {
        try {
            return {
                labels: activeResults?.history?.map(h => `${language === 'he' ? 'גיל' : 'Age'} ${Math.floor(h.age)}`) || [],
                datasets: [
                    // In compare mode, use orderedColumns for datasets
                    ...(isCompareMode ? orderedColumns.map((col, i) => ({
                        label: col.name,
                        data: col.data?.history?.map(h => h.balance) || [],
                        borderColor: col.color,
                        borderWidth: i === 0 ? 2.5 : 2,
                        borderDash: col.type !== 'math' ? [2, 2] : undefined,
                        backgroundColor: i === 0 ? makeAreaGradient('rgba(96, 165, 250, 0.25)', 'rgba(96, 165, 250, 0.0)') : 'transparent',
                        fill: i === 0,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHoverBackgroundColor: isLight ? '#ffffff' : '#0f172a',
                        pointHoverBorderWidth: 2.5,
                        pointHoverBorderColor: col.color,
                        pointHitRadius: 10,
                        clip: 10,
                    })) : [{
                        // Non-compare mode: single line
                        label: t('wealthProjection'),
                        data: activeResults?.history?.map(h => h.balance) || [],
                        borderColor: isAiMode ? '#a78bfa' : (isSimMode ? '#f472b6' : '#60a5fa'),
                        borderWidth: 2.5,
                        backgroundColor: isAiMode
                            ? makeAreaGradient('rgba(167, 139, 250, 0.28)', 'rgba(167, 139, 250, 0.0)')
                            : (isSimMode
                                ? makeAreaGradient('rgba(244, 114, 182, 0.28)', 'rgba(244, 114, 182, 0.0)')
                                : makeAreaGradient('rgba(96, 165, 250, 0.28)', 'rgba(96, 165, 250, 0.0)')),
                        fill: true,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHoverBackgroundColor: isLight ? '#ffffff' : '#0f172a',
                        pointHoverBorderWidth: 2.5,
                        pointHoverBorderColor: isLight
                            ? (isAiMode ? '#7c3aed' : (isSimMode ? '#db2777' : '#2563eb'))
                            : (isAiMode ? '#c4b5fd' : (isSimMode ? '#f9a8d4' : '#93c5fd')),
                        pointHitRadius: 10,
                        clip: 10,
                    }]),

                    // Sensitivity Datasets
                    ...(sensitivityResults?.minus?.history && sensitivityResults?.plus?.history ? [
                        {
                            label: `${sensitivityResults.baseName} (${sensitivityResults.minusLabel})`,
                            data: sensitivityResults.minus.history.map(h => h.balance),
                            borderColor: sensitivityResults.color,
                            borderDash: [5, 5],
                            backgroundColor: 'transparent',
                            fill: false,
                            tension: 0.4,
                            pointRadius: 0,
                            pointHitRadius: 10,
                            borderWidth: 1
                        },
                        {
                            label: `${sensitivityResults.baseName} (${sensitivityResults.plusLabel})`,
                            data: sensitivityResults.plus.history.map(h => h.balance),
                            borderColor: sensitivityResults.color,
                            borderDash: [10, 5],
                            backgroundColor: 'transparent',
                            fill: false,
                            tension: 0.4,
                            pointRadius: 0,
                            pointHitRadius: 10,
                            borderWidth: 1
                        }
                    ] : []),

                    {
                        label: t('accumulatedWithdrawals'),
                        data: activeResults?.history?.map(h => h.accumulatedWithdrawals) || [],
                        borderColor: '#facc15',
                        borderWidth: 2,
                        backgroundColor: makeAreaGradient('rgba(250, 204, 21, 0.18)', 'rgba(250, 204, 21, 0.0)'),
                        fill: true,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHoverBackgroundColor: isLight ? '#ffffff' : '#0f172a',
                        pointHoverBorderWidth: 2.5,
                        pointHoverBorderColor: isLight ? '#d97706' : '#fb923c',
                        pointHitRadius: 10,
                        clip: 10,
                    },
                    ...(!isCompareMode && actualTrendProjection?.history ? [{
                        label: language === 'he'
                            ? `מגמה בפועל (${actualTrendMeta?.clampedRate}%/שנה)`
                            : `Actual trend (${actualTrendMeta?.clampedRate}%/yr)`,
                        data: actualTrendProjection.history.map((h) => h.balance),
                        borderColor: '#10b981',
                        backgroundColor: 'transparent',
                        borderWidth: 2,
                        borderDash: [6, 4],
                        fill: false,
                        tension: 0.4,
                        pointRadius: 0,
                        pointHoverRadius: 5,
                        pointHitRadius: 10,
                        clip: 10,
                    }] : []),
                    ...(!isCompareMode && actualsChartSeries.data ? [{
                        label: language === 'he' ? 'בפועל (תיעוד)' : 'Actual (Check-ins)',
                        data: actualsChartSeries.data,
                        borderColor: '#10b981',
                        backgroundColor: '#10b981',
                        borderWidth: 2,
                        borderDash: [3, 3],
                        fill: false,
                        spanGaps: true,
                        pointRadius: 5,
                        pointHoverRadius: 7,
                        pointStyle: 'rectRot',
                        pointBorderColor: isLight ? '#ffffff' : '#0f172a',
                        pointBorderWidth: 1.5,
                        pointHitRadius: 12,
                    }] : [])
                ]
            };
        } catch {
            // Silently handle expected errors during profile loading
            return { labels: [], datasets: [] };
        }
    }, [activeResults?.history, isCompareMode, isAiMode, isSimMode, orderedColumns, sensitivityResults, actualsChartSeries.data, actualTrendProjection?.history, actualTrendMeta?.clampedRate, t, isLight, language]);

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

    const deferredStrategyInputs = useDeferredValue(showStrategyComparison ? analysisInputs : null);
    const strategyComparisonData = useMemo(() => {
        if (!deferredStrategyInputs) return null;
        const labels = results?.history?.map(h => `${language === 'he' ? 'גיל' : 'Age'} ${Math.floor(h.age)}`) || [];
        const datasets = STRATEGY_LINES.map(({ key, label, color }) => {
            try {
                const res = calculateRetirementProjection({ ...deferredStrategyInputs, withdrawalStrategy: key });
                return {
                    label,
                    data: res.history?.map(h => h.balance) || [],
                    borderColor: color,
                    backgroundColor: 'transparent',
                    fill: false,
                    tension: 0.4,
                    pointRadius: 0,
                    pointHitRadius: 10,
                    borderWidth: 2,
                };
            } catch { return null; }
        }).filter(Boolean);
        return { labels, datasets };
    }, [deferredStrategyInputs, results?.history, STRATEGY_LINES, language]);

    // Growth split (deposits / interest / life events) from the engine's own month-by-month accumulation
    const accumulationSummary = useMemo(
        () => (activeResults ? summarizeAccumulation(activeResults, inputs) : null),
        [activeResults, inputs]
    );

    // CoastFIRE: today's amount that grows (no further deposits) to the required capital,
    // over the same months and per-year rates the projection uses.
    const coastFireNumber = useMemo(() => {
        const target = activeResults?.requiredCapitalAtRetirement;
        if (!target || !accumulationSummary || accumulationSummary.months <= 0) return null;
        if (!(accumulationSummary.growthFactor > 0)) return null;
        return target / accumulationSummary.growthFactor;
    }, [activeResults?.requiredCapitalAtRetirement, accumulationSummary]);

    const fiAgeInfo = useMemo(() => {
        const target = activeResults?.requiredCapitalAtRetirement;
        const hist = activeResults?.history;
        if (!target || target <= 0 || !Array.isArray(hist) || hist.length === 0) return null;
        const curAge = parseFloat(inputs?.currentAge) || 0;
        const curSav = parseFloat(inputs?.currentSavings) || 0;
        if (curSav >= target) return { reached: true, already: true, age: curAge };

        const accumPts = hist.filter((h) => h.phase === 'accumulation');
        for (let i = 1; i < accumPts.length; i++) {
            const prev = accumPts[i - 1];
            const curr = accumPts[i];
            if (prev.balance < target && curr.balance >= target) {
                const span = curr.balance - prev.balance;
                const frac = span > 0 ? (target - prev.balance) / span : 0;
                return { reached: true, already: false, age: prev.age + frac * (curr.age - prev.age) };
            }
        }
        return { reached: false };
    }, [activeResults?.requiredCapitalAtRetirement, activeResults?.history, inputs?.currentAge, inputs?.currentSavings]);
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

    const retirementMarkerIndex = useMemo(() => {
        const hist = activeResults?.history;
        const retAge = parseFloat(inputs?.retirementStartAge);
        if (!Array.isArray(hist) || hist.length < 2 || !Number.isFinite(retAge)) return null;
        if (retAge <= hist[0].age || retAge >= hist[hist.length - 1].age) return null;
        for (let i = 0; i < hist.length - 1; i++) {
            const a0 = hist[i].age;
            const a1 = hist[i + 1].age;
            if (retAge >= a0 && retAge <= a1) {
                return a1 === a0 ? i : i + (retAge - a0) / (a1 - a0);
            }
        }
        return null;
    }, [activeResults?.history, inputs?.retirementStartAge]);

    const options = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: {
                display: false
            },
            datalabels: {
                display: false
            },
            retirementMarker: {
                index: showStrategyComparison ? null : retirementMarkerIndex,
                label: inputs?.retirementStartAge != null
                    ? (language === 'he' ? `פרישה · ${inputs.retirementStartAge}` : `Retire · ${inputs.retirementStartAge}`)
                    : '',
                isLight
            },
            tooltip: {
                mode: 'index',
                intersect: false,
                rtl: language === 'he',
                textDirection: language === 'he' ? 'rtl' : 'ltr',
                backgroundColor: isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(15, 23, 42, 0.94)',
                titleColor: isLight ? '#0f172a' : '#f8fafc',
                bodyColor: isLight ? '#334155' : '#cbd5e1',
                borderColor: isLight ? 'rgba(148, 163, 184, 0.45)' : 'rgba(255, 255, 255, 0.16)',
                borderWidth: 1,
                cornerRadius: 10,
                padding: 10,
                boxPadding: 5,
                usePointStyle: true,
                titleFont: { size: 12, weight: '700' },
                bodyFont: { size: 11, weight: '500' },
                callbacks: {
                    label: (context) => {
                        let label = context.dataset.label || '';
                        if (label) {
                            label += ': ';
                        }
                        if (context.parsed.y !== null) {
                            label += formatCurrency(context.parsed.y);
                        }
                        return label;
                    },
                    afterBody: (items) => {
                        if (showStrategyComparison || !items?.length) return '';
                        const idx = items[0].dataIndex;
                        const hist = activeResults?.history;
                        const entry = Array.isArray(hist) ? hist[idx] : null;
                        if (!entry || entry.phase !== 'decumulation') return '';
                        const yearlyGross = entry.yearlyGrossWithdrawal ?? entry.withdrawal ?? 0;
                        const startOfYearBal = (idx > 0 ? hist[idx - 1]?.balance : null) ?? activeResults?.balanceAtRetirement ?? 0;
                        if (yearlyGross <= 0 || startOfYearBal <= 0) return '';
                        const yearRatePct = (yearlyGross / startOfYearBal) * 100;
                        return language === 'he'
                            ? `שיעור משיכה שנתי: ${yearRatePct.toFixed(2)}%`
                            : `Annual withdrawal rate: ${yearRatePct.toFixed(2)}%`;
                    }
                }
            }
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#475569' : '#9ca3af', maxTicksLimit: 8 }
            },
            y: {
                grid: { color: isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.1)' },
                ticks: {
                    color: isLight ? '#475569' : '#9ca3af',
                    callback: (val) => {
                        const abs = Math.abs(val);
                        const sign = val < 0 ? '-' : '';
                        if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}M`;
                        if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}K`;
                        return `${sign}${Math.round(abs)}`;
                    }
                }
            }
        },
        interaction: {
            mode: 'nearest',
            axis: 'x',
            intersect: false
        }
    }), [formatCurrency, isLight, language, retirementMarkerIndex, showStrategyComparison, inputs?.retirementStartAge, activeResults?.history, activeResults?.balanceAtRetirement]);

    // Break-even fixes when the plan depletes / ends at 0:
    // 1) Minimum monthly contribution to end with a positive balance
    // 2) Maximum sustainable monthly withdrawal to end with a positive balance
    const breakEvenFix = useMemo(() => {
        if (!activeResults || isCompareMode) return null;
        const depleted = !isPlanFunded(activeResults) || (activeResults.balanceAtEnd ?? 0) <= 0;
        if (!depleted || !inputs) return null;

        const isBalanced = (modInputs) => {
            try {
                const res = calculateRetirementProjection(modInputs);
                return Boolean(res && !res.ranOutAtAge && (res.balanceAtEnd ?? 0) > 0);
            } catch {
                return false;
            }
        };

        const currentAge = parseFloat(inputs.currentAge) || 0;
        const retStartAge = parseFloat(inputs.retirementStartAge) || 0;
        const currentContrib = Math.max(0, parseFloat(inputs.monthlyContribution) || 0);
        const currentDesired = Math.max(0, parseFloat(inputs.monthlyNetIncomeDesired) || 0);

        let minContribution = null;
        if (retStartAge > currentAge + 0.05) {
            let lo = currentContrib;
            let hi = Math.max(currentContrib * 2, 10000);
            while (!isBalanced({ ...inputs, monthlyContribution: hi }) && hi < 500000) {
                hi *= 2;
            }
            if (isBalanced({ ...inputs, monthlyContribution: hi })) {
                for (let i = 0; i < 16; i++) {
                    const mid = (lo + hi) / 2;
                    if (isBalanced({ ...inputs, monthlyContribution: mid })) hi = mid;
                    else lo = mid;
                }
                minContribution = Math.ceil(hi / 50) * 50;
            }
        }

        let balancedWithdrawal = null;
        if (currentDesired > 0) {
            const testWithdraw = (m) => isBalanced({
                ...applyChartScenarioInput(inputs, 'monthlyNetIncomeDesired', m),
                withdrawalStrategy: 'fixed',
            });
            if (testWithdraw(1)) {
                let lo = 1;
                let hi = currentDesired;
                for (let i = 0; i < 16; i++) {
                    const mid = (lo + hi) / 2;
                    if (testWithdraw(mid)) lo = mid;
                    else hi = mid;
                }
                balancedWithdrawal = Math.floor(lo / 50) * 50;
            }
        }

        if (minContribution === null && balancedWithdrawal === null) return null;
        return {
            minContribution,
            contribDelta: minContribution !== null ? Math.max(0, minContribution - currentContrib) : null,
            balancedWithdrawal,
            withdrawalDelta: balancedWithdrawal !== null ? Math.max(0, currentDesired - balancedWithdrawal) : null,
        };
    }, [activeResults, isCompareMode, inputs]);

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

    const {
        history,
        balanceAtRetirement,
        balanceAtEnd,
        ranOutAtAge,
        requiredCapitalAtRetirement,
        requiredCapitalForPerpetuity,
        surplus,
        pvOfDeficit,
        initialGrossWithdrawal,
        initialNetWithdrawal,
        averageGrossWithdrawal,
        averageNetWithdrawal,
        simulationRange, // Only present in Monte Carlo
    } = activeResults;

    const grossMonthlyWithdrawal = averageGrossWithdrawal ?? initialGrossWithdrawal ?? 0;
    const planFunded = isPlanFunded(activeResults);
    const zeroTarget = activeResults.withdrawalAtZero;
    const withdrawalTarget = zeroTarget?.averageNetWithdrawal;
    const withdrawalTargetHint = zeroTarget
        ? (language === 'he'
            ? `משיכה חודשית ממוצעת מהחיסכון לפי יעד אפס. יתרה צפויה בסוף התקופה: ${formatCurrency(zeroTarget.balanceAtEnd)}`
            : `Average monthly portfolio withdrawal for a zero target. Projected end balance: ${formatCurrency(zeroTarget.balanceAtEnd)}`)
        : (language === 'he' ? 'אין יעד חודשי שמאזן את התוכנית בהגדרות הנוכחיות' : 'No monthly target balances the plan with the current settings');

    const startYear = getProjectedYear(inputs.retirementStartAge, inputs.currentAge, inputs.birthdate, inputs.manualAge);
    const endYear = getProjectedYear(inputs.retirementEndAge, inputs.currentAge, inputs.birthdate, inputs.manualAge);

    return (
        <div className="space-y-3 flex flex-col lg:flex-1 lg:min-h-0">
            {/* View Toggle */}
            <div className={`flex p-1.5 gap-1.5 rounded-xl shrink-0 border ${isLight ? 'bg-slate-200/70 border-slate-200/80' : 'bg-slate-900/50 border-white/10'}`}>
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
            </div>

            {activeTab === 'summary' ? (
                <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-indigo-400" /></div>}>
                    <RetirementSummaryView
                        inputs={inputs}
                        valueViewEnabled={calculationMode !== 'compare'}
                        results={results}
                        accountResults={rawResults}
                        language={language}
                        aiInsightsData={aiInsightsData}
                        fiscalParameters={fiscalParameters}
                        familyStatus={familyStatus}
                        onOpenBudget={() => setActiveTab('budget')}
                        onOpenInsights={() => setActiveTab('insights')}
                        onOpenPension={() => setShowPensionModal(true)}
                        onOpenAgeHorizon={() => setShowAgeHorizonModal(true)}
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
                            results={results}
                            aiProvider={aiProvider}
                            aiModel={aiModel}
                            apiKeyOverride={apiKeyOverride}
                            fiscalParameters={fiscalParameters}
                            familyStatus={familyStatus}
                            onUpdateFiscalData={onUpdateFiscalData}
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
            ) : (
                <div className="space-y-3">
                    {/* Funding and income coverage */}
                    {!isCompareMode && (
                        <div className={`mx-1 md:mx-0 px-3 md:px-4 py-3 rounded-xl border shadow-lg min-h-[72px] flex items-center ${planFunded ? 'bg-green-500/20 border-green-500/50' : 'bg-red-500/20 border-red-500/50'}`}>
                            <div className="flex justify-between items-center w-full gap-4">
                                <div className="flex flex-col gap-1">
                                    <div className="flex items-center gap-2">
                                        <span className={`text-sm md:text-lg font-bold ${planFunded ? (isLight ? 'text-green-700' : 'text-green-200') : (isLight ? 'text-red-700' : 'text-red-200')}`}>
                                            {planFunded
                                                ? (language === 'he' ? '✓ המשיכות לפי האסטרטגיה מכוסות' : '✓ Strategy withdrawals are funded')
                                                : `⚠️ ${t('warningFundingShortfall')}${ranOutAtAge == null ? '' : ` ${t('age')} ${ranOutAtAge.toFixed(1)}`}`}
                                        </span>
                                        {(isAiMode || isSimMode) && (
                                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full border ${isAiMode ? 'bg-purple-500/20 border-purple-500/50 text-purple-200' : 'bg-pink-500/20 border-pink-500/50 text-pink-200'}`}>
                                                {isAiMode ? 'AI' : 'SIM'}
                                            </span>
                                        )}
                                        <ValueViewToggle inputs={inputs} language={language} isLight={isLight} />
                                    </div>
                                    <RetirementIncomeCoverageStatus
                                        coverage={activeResults.retirementIncomeCoverage}
                                        isHe={language === 'he'}
                                        isLight={isLight}
                                        formatCurrency={formatCurrency}
                                    />
                                </div>
                                <div className={`relative px-4 py-2 rounded-lg border ${isLight ? 'bg-white/50 border-slate-200' : 'bg-black/20 border-white/10'}`}>
                                    {parseFloat(inputs.targetEndBalance) > 0 && (
                                        <button
                                            onClick={() => setShowEndBalanceTargetModal(true)}
                                            className={`absolute top-1 end-1 p-0.5 rounded transition-colors ${isLight ? 'text-slate-300 hover:text-emerald-500 hover:bg-emerald-50' : 'text-white/20 hover:text-emerald-400 hover:bg-emerald-500/15'}`}
                                            title={language === 'he' ? 'איך להגיע ליעד' : 'How to reach the target'}
                                        >
                                            <TrendingUp size={12} />
                                        </button>
                                    )}
                                    <div className="flex items-baseline gap-2">
                                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('balanceAtEnd')}:</span>
                                        <span
                                            className={`text-2xl font-bold ${!planFunded ? (isLight ? 'text-red-600' : 'text-red-300') : purchasingPowerView ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-slate-900' : 'text-white')}`}
                                            title={purchasingPowerView ? (language === 'he' ? `בכוח קנייה של היום (אינפלציה ${inputs.inflationRate}%, הערכה). בחשבון: ${formatCurrency(rawResults?.balanceAtEnd)}` : `In today's purchasing power (${inputs.inflationRate}% inflation, estimate). In the account: ${formatCurrency(rawResults?.balanceAtEnd)}`) : undefined}
                                        >
                                            {formatCurrency(balanceAtEnd)}
                                        </span>
                                    </div>
                                    {!simulationRange && variableRatesBounds ? (() => {
                                        const isMarketMode = variableRatesBounds.mode === 'market';
                                        const isBucketMode = variableRatesBounds.mode === 'bucket';
                                        const canCycleModes = availableRangeModes.length > 1;
                                        const dispMin = getDisplayedRangeMin(variableRatesBounds, balanceAtEnd);
                                        const dispMax = isMarketMode
                                            ? variableRatesBounds.maxBal
                                            : Math.max(variableRatesBounds.maxBal, balanceAtEnd ?? variableRatesBounds.maxBal);
                                        const avgLabel = `${(variableRatesBounds.avgRate ?? 0).toFixed(1)}%`;
                                        const fmtYrs = (y) => (Number.isInteger(y) ? String(y) : Number(y || 0).toFixed(1));

                                        const modeLabel = (m) => {
                                            if (m === 'bucket') return language === 'he' ? 'טווח דלי בטוח (0 עד מקסימום)' : 'Safe Bucket range (0 to Max)';
                                            if (m === 'market') return language === 'he' ? 'טווח שוק מלא (רע מול אידיאלי)' : 'Market volatility range';
                                            return language === 'he' ? 'טווח סדר הריביות שלך' : 'Your rates order range';
                                        };
                                        const nextMode = canCycleModes
                                            ? availableRangeModes[(availableRangeModes.indexOf(variableRatesBounds.mode) + 1) % availableRangeModes.length]
                                            : null;

                                        const rangeTooltip = isBucketMode
                                            ? (() => {
                                                const scNote = variableRatesBounds.isScenarioActive
                                                    ? (language === 'he' ? ' (כולל תרחיש פעיל)' : ' (incl. active scenario)')
                                                    : '';
                                                return language === 'he'
                                                    ? `טווח דלי בטוח (0 עד מקסימום)${scNote}\n• 0 שנים: ${formatCurrency(variableRatesBounds.zeroBal)}\n• שיא (${fmtYrs(variableRatesBounds.maxYears)} שנים): ${formatCurrency(variableRatesBounds.maxBal)}\n• מקסימום נדרש (${fmtYrs(variableRatesBounds.autoYears)} שנים): ${formatCurrency(variableRatesBounds.autoBal)}\nלחץ לפתיחת הגדרות הדלי הבטוח`
                                                    : `Safe Bucket range (0 to Max)${scNote}\n• 0 yrs: ${formatCurrency(variableRatesBounds.zeroBal)}\n• Peak (${fmtYrs(variableRatesBounds.maxYears)} yrs): ${formatCurrency(variableRatesBounds.maxBal)}\n• Max required (${fmtYrs(variableRatesBounds.autoYears)} yrs): ${formatCurrency(variableRatesBounds.autoBal)}\nClick to open Safe Bucket settings`;
                                            })()
                                            : isMarketMode
                                                ? (language === 'he'
                                                    ? `טווח שוק בתנודתיות מלאה בממוצע ${avgLabel}: כתום = רצף שוק רע בתחילת הפרישה ותיקון בסוף, תכלת = רצף אידיאלי בתחילת הפרישה וירידות בסוף${inputs.enableBuckets ? ' (הדלי הבטוח ללא שינוי)' : ''}\nלחץ לפתיחת הגדרות הריבית המשתנה`
                                                    : `Full market-volatility sequence range at ${avgLabel} avg: amber = bad early years + late rally, cyan = ideal early rally + late drop${inputs.enableBuckets ? ' (safe bucket unchanged)' : ''}\nClick to open Variable Rates settings`)
                                                : (language === 'he'
                                                    ? `טווח סדר הריביות שלך (ממוצע ${avgLabel}): אדום = הריביות הנמוכות שלך בהתחלה, ירוק = הריביות הגבוהות שלך בהתחלה\nלחץ לפתיחת הגדרות הריבית המשתנה`
                                                    : `Your variable rates order range (${avgLabel} avg): red = your lowest rates first, green = your highest rates first\nClick to open Variable Rates settings`);

                                        const toggleTooltip = canCycleModes
                                            ? (language === 'he'
                                                ? `מוצג: ${modeLabel(variableRatesBounds.mode)} · לחץ להחלפה ל${modeLabel(nextMode)}`
                                                : `Showing: ${modeLabel(variableRatesBounds.mode)} · Click to switch to ${modeLabel(nextMode)}`)
                                            : (language === 'he' ? `טווח שוק מלא בממוצע ${avgLabel} (מצב רע מול אידיאלי)` : `Full market volatility range at ${avgLabel} avg`);

                                        const minColorCls = isBucketMode
                                            ? (isLight ? 'text-slate-600' : 'text-slate-300')
                                            : isMarketMode
                                                ? (isLight ? 'text-amber-600' : 'text-amber-400')
                                                : (isLight ? 'text-red-600' : 'text-red-400');
                                        const maxColorCls = isBucketMode
                                            ? (isLight ? 'text-emerald-600 font-semibold' : 'text-emerald-400 font-semibold')
                                            : isMarketMode
                                                ? (isLight ? 'text-cyan-600' : 'text-cyan-400')
                                                : (isLight ? 'text-emerald-600' : 'text-green-400');
                                        const toggleBtnCls = isBucketMode
                                            ? (isLight ? 'text-emerald-600 hover:bg-emerald-100' : 'text-emerald-400 hover:bg-emerald-500/20')
                                            : isMarketMode
                                                ? (isLight ? 'text-cyan-600 hover:bg-cyan-100' : 'text-cyan-400 hover:bg-cyan-500/20')
                                                : (isLight ? 'text-slate-500 hover:bg-slate-200' : 'text-gray-400 hover:bg-white/10');

                                        return (
                                            <div className="text-[10px] font-mono mt-0.5 flex items-center gap-1" dir="ltr">
                                                {canCycleModes ? (
                                                    <button
                                                        type="button"
                                                        onClick={toggleEndBalanceRangeMode}
                                                        title={toggleTooltip}
                                                        aria-label={toggleTooltip}
                                                        className={`p-0.5 rounded transition-colors ${toggleBtnCls}`}
                                                    >
                                                        {isBucketMode ? <ShieldCheck size={11} /> : isMarketMode ? <Activity size={11} /> : <ArrowUpDown size={11} />}
                                                    </button>
                                                ) : (
                                                    <span
                                                        title={toggleTooltip}
                                                        className={`p-0.5 ${isLight ? 'text-cyan-600/80' : 'text-cyan-400/80'}`}
                                                    >
                                                        <Activity size={11} />
                                                    </span>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => window.dispatchEvent(new CustomEvent(isBucketMode ? 'rc-open-safe-bucket-modal' : 'rc-open-variable-rates-modal'))}
                                                    title={rangeTooltip}
                                                    className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                                                >
                                                    <bdi className={minColorCls}>{formatCurrency(dispMin)}</bdi>
                                                    <span className="opacity-40">–</span>
                                                    <bdi className={maxColorCls}>{formatCurrency(dispMax)}</bdi>
                                                </button>
                                            </div>
                                        );
                                    })() : (
                                        <div className={`text-[10px] text-gray-400 mt-0.5 ${!simulationRange ? 'invisible' : ''}`}>
                                            {simulationRange
                                                ? `${t('range')}: ${formatCurrency(simulationRange.p25Balance)} - ${formatCurrency(simulationRange.p75Balance)}`
                                                : '\u00A0'
                                            }
                                            {activeResults.simulationFundingRatePct != null && (
                                                <div className={isLight ? 'text-slate-600' : 'text-slate-300'}>
                                                    {language === 'he' ? 'מימון משיכות' : 'Withdrawals funded'} <bdi>{activeResults.simulationFundingRatePct}%</bdi>
                                                    {activeResults.simulationIncomeTargetCoverageRatePct != null && (
                                                        <> · {language === 'he' ? 'כיסוי יעד הכנסה' : 'Income target covered'} <bdi>{activeResults.simulationIncomeTargetCoverageRatePct}%</bdi></>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Comparison View or Standard Summary Cards */}
                    {isCompareMode ? (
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
                                        { label: t('capitalPreservation'), key: 'requiredCapitalForPerpetuity', highlightColor: 'cyan' },
                                        { label: t('neededToday'), key: 'pvOfCapitalPreservation', highlightColor: 'orange' },
                                    ].map((row, idx) => {
                                        const getRowStyles = (color) => {
                                            if (color === 'orange') return { bg: isLight ? 'bg-orange-50' : 'bg-orange-500/10', text: isLight ? 'text-orange-700 font-bold' : 'text-orange-300 font-bold' };
                                            if (color === 'emerald') return { bg: isLight ? 'bg-emerald-50' : 'bg-emerald-500/10', text: isLight ? 'text-emerald-700 font-bold' : 'text-emerald-300 font-bold' };
                                            if (color === 'cyan') return { bg: isLight ? 'bg-cyan-50' : 'bg-cyan-500/10', text: isLight ? 'text-cyan-700 font-bold' : 'text-cyan-300 font-bold' };
                                            // Zebra striping for light mode
                                            const zebraBg = isLight ? (idx % 2 === 0 ? 'bg-white hover:bg-slate-50' : 'bg-slate-50 hover:bg-slate-100') : 'hover:bg-white/5';
                                            return { bg: zebraBg, text: isLight ? 'text-slate-700' : 'text-gray-300' };
                                        };
                                        const styles = getRowStyles(row.highlightColor);
                                        const valueTextClass = row.highlightColor ? styles.text : (isLight ? 'text-slate-900' : 'text-white');

                                        return (
                                            <tr key={idx} className={`transition-colors ${styles.bg}`}>
                                                <td className={`p-2 text-sm ${styles.text}`}>{row.label}</td>

                                                {orderedColumns.map((col, i) => (
                                                    <React.Fragment key={col.type === 'profile' ? col.id : col.type}>
                                                        {/* Sensitivity -1 (Only for first column and if canShowMinus) */}
                                                        {i === 0 && sensitivityResults && sensitivityResults.canShowMinus && sensitivityResults.minus && (
                                                            <td className={`p-2 text-sm font-medium ${row.key === 'surplus' ? (sensitivityResults.minus[row.key] >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-red-600' : 'text-red-400')) : valueTextClass} bg-white/5 opacity-70`} dir="ltr">
                                                                {formatCurrency(sensitivityResults.minus[row.key])}
                                                            </td>
                                                        )}

                                                        {/* Column Data */}
                                                        <td className={`p-2 text-sm font-medium ${row.key === 'surplus' && col.data ? (col.data[row.key] >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-red-600' : 'text-red-400')) : valueTextClass} ${col.bgClass}`} dir="ltr">
                                                            {col.data ? (
                                                                formatCurrency(col.data[row.key])
                                                            ) : (
                                                                <span className="text-gray-600">-</span>
                                                            )}
                                                        </td>

                                                        {/* Sensitivity +1% (Only for first column) */}
                                                        {i === 0 && sensitivityResults && (
                                                            <td className={`p-2 text-sm font-medium ${row.key === 'surplus' ? (sensitivityResults.plus[row.key] >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-red-600' : 'text-red-400')) : valueTextClass} bg-white/5 opacity-70`} dir="ltr">
                                                                {formatCurrency(sensitivityResults.plus[row.key])}
                                                            </td>
                                                        )}
                                                    </React.Fragment>
                                                ))}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div
                            className="grid grid-cols-2 lg:grid-cols-3 gap-2"
                        >
                            <SummaryCard
                                label={(() => {
                                    const yearsLeft = Math.max(0, parseFloat(inputs.retirementStartAge || 67) - parseFloat(inputs.currentAge || 30));
                                    const formattedYears = Number.isInteger(yearsLeft) ? yearsLeft : Number(yearsLeft.toFixed(1));
                                    return (
                                        <span className="inline-flex items-baseline gap-1.5 max-w-full pe-5">
                                            <span className="truncate">{t('balanceAtRetirement')}</span>
                                            {yearsLeft > 0 && (
                                                <span className="text-[10px] md:text-xs opacity-75 shrink-0">
                                                    ({language === 'he'
                                                        ? (formattedYears === 1 ? 'עוד שנה' : `עוד ${formattedYears} שנים`)
                                                        : (formattedYears === 1 ? '1 yr' : `${formattedYears} yrs`)})
                                                </span>
                                            )}
                                        </span>
                                    );
                                })()}
                                value={formatCurrency(balanceAtRetirement)}
                                subtext={t('projectedSavings')}
                                color="text-blue-400"
                                onInfoClick={() => setShowRetirementTargetModal(true)}
                                extraContent={(() => {
                                    const accumulatedFromToday = accumulationSummary?.accumulated ?? 0;
                                    const totalContributions = accumulationSummary?.contributions ?? 0;
                                    const interestEarned = accumulationSummary?.interest ?? 0;
                                    const eventsNet = accumulationSummary?.events ?? 0;

                                    return (
                                        <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                            <div className="flex items-center justify-between gap-1">
                                                <div className="flex items-baseline gap-1 flex-wrap min-w-0">
                                                    <span className={`text-xs font-medium ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>{t('accumulatedFromToday') || 'נצבר מהיום'}:</span>
                                                    <span className={`text-sm font-bold ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>{formatCurrency(accumulatedFromToday)}</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setShowAccumulationBreakdownModal(true)}
                                                    title={language === 'he' ? 'פירוט צבירה לפי שנים' : 'Yearly accumulation breakdown'}
                                                    aria-label={language === 'he' ? 'פירוט צבירה לפי שנים' : 'Yearly accumulation breakdown'}
                                                    className={`p-1 -me-1.5 rounded-md transition-colors shrink-0 ${isLight ? 'text-slate-300 hover:text-cyan-600 hover:bg-cyan-50' : 'text-white/25 hover:text-cyan-300 hover:bg-cyan-500/15'}`}
                                                >
                                                    <Table2 size={13} />
                                                </button>
                                            </div>
                                            <div className="text-[9px] text-gray-400">
                                                ({t('deposits') || 'הפקדות'}: {formatCurrency(totalContributions)} | {t('interest') || 'ריבית'}: {formatCurrency(interestEarned)}
                                                {Math.abs(eventsNet) >= 1 && (
                                                    <> | {language === 'he' ? 'אירועים' : 'Events'}: {formatCurrency(eventsNet)}</>
                                                )})
                                            </div>
                                        </div>
                                    );
                                })()}
                            />
                            <SummaryCard
                                label={t('requiredCapital')}
                                value={formatCurrency(requiredCapitalAtRetirement)}
                                subtext={t('toEndWithZero')}
                                color="text-purple-400"
                                extraContent={(coastFireNumber != null || fiAgeInfo != null) ? (
                                    <div className="mt-1 pt-1 border-t border-white/10 flex items-end justify-between gap-2">
                                        {coastFireNumber != null ? (
                                            <div>
                                                <span className={`text-xs font-medium block ${isLight ? 'text-teal-600' : 'text-teal-400'}`}>
                                                    {language === 'he' ? 'CoastFIRE היום:' : 'CoastFIRE today:'}
                                                </span>
                                                <span className={`text-lg font-bold ${isLight ? 'text-teal-600' : 'text-teal-400'}`}>
                                                    {formatCurrency(Math.round(coastFireNumber))}
                                                </span>
                                            </div>
                                        ) : <div />}
                                        {fiAgeInfo && (
                                            <div className="text-end">
                                                <span className={`text-[10px] font-medium block ${isLight ? 'text-purple-600' : 'text-purple-300'}`}>
                                                    {language === 'he' ? 'עצמאות פיננסית:' : 'FI Age:'}
                                                </span>
                                                <span className={`text-xs font-bold tabular-nums ${fiAgeInfo.reached
                                                    ? (isLight ? 'text-emerald-600' : 'text-emerald-400')
                                                    : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                                >
                                                    {fiAgeInfo.reached
                                                        ? (fiAgeInfo.already
                                                            ? (language === 'he' ? '✓ הושג' : '✓ Reached')
                                                            : (language === 'he' ? `גיל ${fiAgeInfo.age.toFixed(1)}` : `Age ${fiAgeInfo.age.toFixed(1)}`))
                                                        : (language === 'he' ? 'לא עד פרישה' : 'After ret.')}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                ) : null}
                            />
                            <SummaryCard
                                label={t('capitalPreservation')}
                                value={formatCurrency(requiredCapitalForPerpetuity)}
                                subtext={t('preservePrincipal')}
                                color="text-emerald-400"
                                extraContent={
                                    <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                        <span className={`text-xs font-medium block ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{t('neededToday')}:</span>
                                        <span className={`text-lg font-bold ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{formatCurrency(activeResults.pvOfCapitalPreservation)}</span>
                                    </div>
                                }
                            />
                            <SummaryCard
                                label={surplus >= 0 ? t('surplus') : t('deficit')}
                                value={formatCurrency(Math.abs(surplus))}
                                subtext={surplus < 0 ? t('capitalNeeded') : null}
                                color={surplus >= 0 ? "text-green-400" : "text-red-400"}
                                extraContent={(surplus < 0 || activeResults.monthlyBreakEven || breakEvenFix) && (
                                    <>
                                        {surplus < 0 && !activeResults.monthlyBreakEven && (
                                            <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                                <span className={`text-xs font-medium block ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{t('neededToday')}:</span>
                                                <div className="flex flex-wrap items-baseline gap-x-1">
                                                    <bdi className={`text-base font-bold tabular-nums ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>
                                                        {formatCurrency(pvOfDeficit)}
                                                    </bdi>
                                                    <span className={`text-xs ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                                        ({language === 'he' ? 'סה״כ היום' : 'Total today'}: <bdi>{formatCurrency((parseFloat(inputs.currentSavings) || 0) + pvOfDeficit)}</bdi>)
                                                    </span>
                                                </div>
                                            </div>
                                        )}
                                        <MonthlyBreakEven
                                            amounts={activeResults.monthlyBreakEven}
                                            isHe={language === 'he'}
                                            isLight={isLight}
                                            formatCurrency={formatCurrency}
                                        />
                                        {breakEvenFix && (
                                            <div className={`mt-1.5 pt-1.5 border-t space-y-1 text-xs tabular-nums ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                                {breakEvenFix.minContribution !== null && (
                                                    <div className="flex items-baseline justify-between gap-1.5 flex-wrap">
                                                        <span className={`font-medium ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                                            {language === 'he' ? 'הפקדה מינ׳ לאיזון:' : 'Min contrib. to balance:'}
                                                        </span>
                                                        <span className={`font-bold ${isLight ? 'text-cyan-800' : 'text-cyan-200'}`}>
                                                            <bdi>{formatCurrency(breakEvenFix.minContribution)}</bdi>
                                                            {breakEvenFix.contribDelta > 0 && (
                                                                <span className={`text-[10px] font-normal ms-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                    (+<bdi>{formatCurrency(breakEvenFix.contribDelta)}</bdi>)
                                                                </span>
                                                            )}
                                                        </span>
                                                    </div>
                                                )}
                                                {breakEvenFix.balancedWithdrawal !== null && (
                                                    <div className="flex items-baseline justify-between gap-1.5 flex-wrap">
                                                        <span className={`font-medium ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                                            {language === 'he' ? 'משיכה מקס׳ לאיזון:' : 'Max balanced draw:'}
                                                        </span>
                                                        <span className={`font-bold ${isLight ? 'text-amber-800' : 'text-amber-200'}`}>
                                                            <bdi>{formatCurrency(breakEvenFix.balancedWithdrawal)}</bdi>
                                                            {breakEvenFix.withdrawalDelta > 0 && (
                                                                <span className={`text-[10px] font-normal ms-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                    (-<bdi>{formatCurrency(breakEvenFix.withdrawalDelta)}</bdi>)
                                                                </span>
                                                            )}
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}
                            />
                            <SummaryCard
                                label={t('estGrossWithdrawal')}
                                value={formatCurrency(grossMonthlyWithdrawal)}
                                color="text-yellow-400"
                                extraContent={
                                    <div className={`mt-1 pt-1 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                        {balanceAtRetirement > 0 && (
                                            <div className="flex items-center justify-between gap-1">
                                                <div className="flex items-baseline gap-1 flex-wrap">
                                                    <span className={`text-xs font-medium ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                                        {t('withdrawalRateFromPortfolio')}:
                                                    </span>
                                                    <span className={`text-sm font-bold ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                                        {((grossMonthlyWithdrawal * 12 / balanceAtRetirement) * 100).toFixed(1)}%
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setShowTaxEfficiencyModal(true)}
                                                    className={`p-0.5 rounded transition-colors shrink-0 ${isLight ? 'text-slate-400 hover:text-amber-600 hover:bg-amber-50' : 'text-gray-400 hover:text-amber-300 hover:bg-white/10'}`}
                                                    title={language === 'he' ? 'דוח מס מצטבר ויעילות משיכות' : 'Cumulative Tax & Withdrawal Efficiency'}
                                                >
                                                    <ReceiptText size={13} />
                                                </button>
                                            </div>
                                        )}
                                        <div className="flex items-baseline gap-1 flex-wrap">
                                            <span className={`text-xs font-medium ${isLight ? 'text-emerald-700' : 'text-green-300'}`}>
                                                {t('netWithdrawal')} {language === 'he' ? '(ממוצע)' : '(Avg)'}:
                                            </span>
                                            <span className={`text-sm font-bold ${isLight ? 'text-emerald-700' : 'text-green-300'}`}>{formatCurrency(averageNetWithdrawal ?? initialNetWithdrawal ?? 0)}</span>
                                        </div>
                                        {zeroTarget !== undefined && (
                                            <div className={`flex items-baseline gap-1 flex-wrap ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`} title={withdrawalTargetHint}>
                                                <span className="text-xs font-medium">{t('maxSustainableWithdrawal')}:</span>
                                                <span className="text-sm font-bold">
                                                    {withdrawalTarget == null ? (language === 'he' ? 'לא זמין' : 'Unavailable') : formatCurrency(withdrawalTarget)}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                }
                            />
                            <SummaryCard
                                label={t('timeHorizon')}
                                value={`${(inputs.retirementStartAge - inputs.currentAge).toFixed(1)} / ${(inputs.retirementEndAge - inputs.retirementStartAge).toFixed(1)}`}
                                subtext={`${t('yearsUntilRetirement')} / ${t('yearsOfRetirement')}`}
                                color="text-orange-400"
                                extraContent={
                                    <div className="mt-1 pt-1 border-t border-white/10">
                                        <span className="text-xs text-orange-300 font-medium block">{t('years')}:</span>
                                        <span className="text-lg font-bold text-orange-300">{startYear} - {endYear}</span>
                                    </div>
                                }
                            />
                        </div>
                    )
                    }

                    {/* Chart */}
                    <div className={`backdrop-blur-md border rounded-2xl p-4 shadow-xl ${isLight ? 'bg-white border-slate-300 shadow-md' : 'bg-white/10 border-white/40'}`}>
                        {/* Chart Title with Custom Legend */}
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                            <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                <h3 className={`text-lg font-semibold whitespace-nowrap shrink-0 ${isLight ? 'text-slate-900' : 'text-white'}`}>{t('wealthProjection')}</h3>
                                {/* Year-by-Year Progress Button */}
                                {!isCompareMode && !showStrategyComparison && history && (
                                    <AmortizationTableButton
                                        onClick={() => setShowAmortizationModal(true)}
                                        t={t}
                                    />
                                )}
                                {/* Strategy Comparison Toggle */}
                                <button
                                    onClick={() => setShowStrategyComparison(v => !v)}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap shrink-0 transition-all border ${showStrategyComparison
                                        ? (isLight ? 'bg-indigo-100 border-indigo-300 text-indigo-700' : 'bg-indigo-500/30 border-indigo-400/50 text-indigo-300')
                                        : (isLight ? 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200' : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10')
                                    }`}
                                >
                                    {language === 'he' ? 'השוואת אסטרטגיות' : 'Compare strategies'}
                                </button>
                                {!isCompareMode && (
                                    <HistoricalBacktestButton
                                        onClick={() => setShowHistoricalBacktestModal(true)}
                                        language={language}
                                    />
                                )}
                                {!isCompareMode && actualTrendMeta && !showStrategyComparison && (
                                    <button
                                        type="button"
                                        onClick={() => setShowActualTrend((v) => !v)}
                                        title={language === 'he'
                                            ? `תחזית לפי קצב התשואה בפועל מהיסטוריית השינויים (${actualTrendMeta.rawRate}%/שנה על פני ${actualTrendMeta.monthsTracked} חודשים${actualTrendMeta.wasClamped ? `, הוגבל ל-${actualTrendMeta.clampedRate}% לשפיות` : ''}${actualTrendMeta.shortWindow ? ' · תקופת מעקב קצרה' : ''})`
                                            : `Projection at your actual annualized return from history (${actualTrendMeta.rawRate}%/yr over ${actualTrendMeta.monthsTracked}m${actualTrendMeta.wasClamped ? `, capped at ${actualTrendMeta.clampedRate}%` : ''}${actualTrendMeta.shortWindow ? ' · short window' : ''})`}
                                        className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap shrink-0 transition-all border ${
                                            showActualTrend
                                                ? (isLight ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-emerald-500/30 border-emerald-400 text-emerald-200')
                                                : (isLight ? 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-emerald-500/15 hover:text-emerald-300')
                                        }`}
                                    >
                                        <TrendingUp size={12} />
                                        <span>
                                            {language === 'he' ? 'מגמה בפועל' : 'Actual trend'}{' '}
                                            <bdi dir="ltr">({actualTrendMeta.clampedRate}%)</bdi>
                                        </span>
                                    </button>
                                )}
                                {!isCompareMode && activeProfileId && onOpenActualsCheckIn && (
                                    <button
                                        type="button"
                                        onClick={onOpenActualsCheckIn}
                                        title={language === 'he' ? 'הוסף נקודת תיעוד בהיסטוריית השינויים להצגה על הגרף' : 'Add a snapshot in Change History to plot on chart'}
                                        className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap shrink-0 transition-all border ${
                                            isLight
                                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                                : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25'
                                        }`}
                                    >
                                        <BookmarkCheck size={12} />
                                        <span>{language === 'he' ? 'תעד מצב' : 'Check-in'}</span>
                                    </button>
                                )}
                            </div>
                            {showStrategyComparison ? (
                                <div className="flex flex-wrap gap-x-3 gap-y-1">
                                    {STRATEGY_LINES.map(({ key, label, color }) => (
                                        <div key={key} className="flex items-center gap-1">
                                            <span className="w-3 h-0.5 inline-block rounded" style={{ backgroundColor: color, display: 'inline-block', height: 2, width: 12 }}></span>
                                            <span className={`text-[10px] ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{label}</span>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="flex gap-6">
                                    <div className="flex items-center gap-1.5">
                                        <span className={`w-3 h-3 inline-block ${isAiMode ? 'bg-[#a78bfa]' : (isSimMode ? 'bg-[#f472b6]' : 'bg-[#60a5fa]')}`}></span>
                                        <span className={`text-sm ${isLight ? 'text-slate-700' : 'text-white'}`}>{t('wealthProjection')}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-3 h-3 bg-[#facc15] inline-block"></span>
                                        <span className={`text-sm ${isLight ? 'text-slate-700' : 'text-white'}`}>{t('accumulatedWithdrawals')}</span>
                                    </div>
                                    {!isCompareMode && actualTrendProjection && actualTrendMeta && (
                                        <div className="flex items-center gap-1.5">
                                            <span className="w-3.5 h-0.5 inline-block border-t-2 border-dashed border-emerald-500"></span>
                                            <span className={`text-sm ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                {language === 'he' ? 'מגמה בפועל' : 'Actual trend'}{' '}
                                                <bdi dir="ltr">({actualTrendMeta.clampedRate}%)</bdi>
                                            </span>
                                        </div>
                                    )}
                                    {!isCompareMode && actualsChartSeries.count > 0 && (
                                        <div className="flex items-center gap-1.5">
                                            <span className="w-2.5 h-2.5 bg-emerald-500 inline-block rotate-45"></span>
                                            <span className={`text-sm ${isLight ? 'text-slate-700' : 'text-white'}`}>
                                                {language === 'he' ? 'בפועל' : 'Actual'}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="h-52">
                            <Line
                                data={showStrategyComparison && strategyComparisonData ? strategyComparisonData : chartData}
                                options={options}
                                plugins={[retirementMarkerPlugin]}
                            />
                        </div>
                    </div>


                </div >
            )}
            {/* Modals — outside the tab ternary so they work from any tab */}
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

            {showPensionModal && (
                <Suspense fallback={null}>
                    <PensionIncomeModal
                        inputs={isCompareMode && selectedProfileIds.length === 1
                            ? mergeGlobalPensionFields(profiles.find(p => p.id === selectedProfileIds[0])?.data || inputs, inputs)
                            : inputs
                        }
                        {...(() => {
                            // Account amounts of whatever is shown (math / dynamic simulation / AI / one compared profile);
                            // the accumulated capital follows the purchasing-power view, pension sources never do.
                            // Available in every mode, so the button is always in the pension window.
                            const profileView = isCompareMode && selectedProfileIds.length === 1
                                ? profileResults?.find(r => r.id === selectedProfileIds[0])?.results
                                : null;
                            const accountView = profileView || (activeResults === results ? rawResults : activeResults);
                            const pensionInputs = isCompareMode && selectedProfileIds.length === 1
                                ? mergeGlobalPensionFields(profiles.find(p => p.id === selectedProfileIds[0])?.data || inputs, inputs)
                                : inputs;
                            return {
                                results: valueView === 'today' ? toPurchasingPower(accountView, pensionInputs) : accountView,
                                accountResults: accountView,
                                valueViewEnabled: true,
                            };
                        })()}
                        onClose={() => setShowPensionModal(false)}
                        onToggleIncludeInProjection={(checked) => {
                            setInputs(prev => ({ ...prev, includePensionInProjection: Boolean(checked) }));
                        }}
                        onSave={(newIncomeSources, newInterestRate, newAIInsight, newMaslekaSummary, pensionSettings = {}) => {
                            setInputs(prev => ({
                                ...prev,
                                pensionIncomeSources: newIncomeSources,
                                pensionInterestRate: newInterestRate,
                                ...(pensionSettings.officialRetirementAge !== undefined ? { pensionOfficialRetirementAge: pensionSettings.officialRetirementAge } : {}),
                                ...(pensionSettings.managerInsuranceAge !== undefined ? { pensionManagerInsuranceAge: pensionSettings.managerInsuranceAge } : {}),
                                ...(pensionSettings.form161d !== undefined ? { pensionForm161d: pensionSettings.form161d } : {}),
                                ...(newAIInsight != null ? { pensionAIInsight: newAIInsight } : {}),
                                pensionMaslekaSummary: newMaslekaSummary ?? null
                            }));
                            if (saveGlobalPension) {
                                saveGlobalPension(newIncomeSources, newInterestRate, newAIInsight, newMaslekaSummary ?? null, pensionSettings);
                            }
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
                        inputs={isCompareMode && selectedProfileIds.length === 1
                            ? mergeGlobalPensionFields(profiles.find(p => p.id === selectedProfileIds[0])?.data || inputs, inputs)
                            : inputs
                        }
                        onClose={() => setShowAgeHorizonModal(false)}
                        t={t}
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
        </div>
    );
});

// ─── Lever row used by EndBalanceTargetModal ────────────────────────────────
function LeverRow({ icon, iconBg, title, subtitle, currentLabel, neededLabel, deltaLabel, warning, impossible }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    if (impossible) {
        return (
            <div className={`rounded-xl px-4 py-3 opacity-40 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                <div className="flex items-center gap-2.5">
                    <div className={`p-1.5 rounded-lg shrink-0 ${iconBg}`}>{icon}</div>
                    <div>
                        <div className={`text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{title}</div>
                        <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{impossible}</div>
                    </div>
                </div>
            </div>
        );
    }
    return (
        <div className={`rounded-xl px-4 py-3 ${isLight ? 'bg-white border border-slate-200 shadow-sm' : 'bg-white/5 border border-white/10'}`}>
            <div className="flex items-center gap-3">
                <div className={`p-1.5 rounded-lg shrink-0 ${iconBg}`}>{icon}</div>
                <div className="flex-1 min-w-0">
                    <div className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{title}</div>
                    <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{subtitle}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`text-xs ${isLight ? 'text-slate-400' : 'text-gray-400'}`} dir="ltr">{currentLabel}</span>
                    <span className={`text-[10px] ${isLight ? 'text-slate-300' : 'text-white/25'}`}>→</span>
                    <span className={`text-sm font-bold ${isLight ? 'text-slate-800' : 'text-white'}`} dir="ltr">{neededLabel}</span>
                    <span className={`text-xs font-bold px-1.5 py-0.5 rounded-md ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`} dir="ltr">
                        {deltaLabel}
                    </span>
                </div>
            </div>
            {warning && (
                <p className={`mt-1.5 ms-9 text-[10px] ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>⚠ {warning}</p>
            )}
        </div>
    );
}

// ─── End-balance target modal ────────────────────────────────────────────────
function EndBalanceTargetModal({ isOpen, onClose, inputs, results, language, currency }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen);
    useBodyScrollLock(isOpen);

    const data = useMemo(() => {
        if (!isOpen || !inputs || !results) return null;
        const T = parseFloat(inputs.targetEndBalance);
        if (!T || T <= 0) return null;

        // Strip the target constraint so we see what the portfolio does at full desired withdrawal
        const baseInputs = { ...inputs, targetEndBalance: '' };
        const calcEnd = (overrides) => {
            try { return calculateRetirementProjection({ ...baseInputs, ...overrides }, null, { skipRequiredCapitalSearch: true })?.balanceAtEnd ?? 0; }
            catch { return 0; }
        };

        const baseEnd   = calcEnd({});
        const G         = T - baseEnd;
        const currentRate    = parseFloat(inputs.annualReturnRate)    || 7;
        const currentContrib = parseFloat(inputs.monthlyContribution) || 0;
        const currentSavings = parseFloat(inputs.currentSavings)      || 0;
        const yearsToRet     = Math.max(0, parseFloat(inputs.retirementStartAge) - parseFloat(inputs.currentAge));
        const N              = Math.max(1, parseFloat(inputs.retirementEndAge)   - parseFloat(inputs.retirementStartAge));
        const r_ret          = (results.effectiveRetirementRate ?? currentRate) / 100;
        const W              = Math.round(results.initialNetWithdrawal ?? parseFloat(inputs.monthlyNetIncomeDesired) ?? 0);

        if (G <= 0) return { T, baseEnd, G: 0, W, yearsToRet, N, r_ret, currentRate, currentContrib, currentSavings, F0_current: results.balanceAtRetirement || 0, F0_required: results.balanceAtRetirement || 0, F0_delta: 0 };

        const bisect = (fn, lo, hi, iters = 25) => {
            for (let i = 0; i < iters; i++) {
                const mid = (lo + hi) / 2;
                fn(mid) < T ? (lo = mid) : (hi = mid);
            }
            return (lo + hi) / 2;
        };
        const ceil = (v, step) => Math.ceil(v / step) * step;

        // Lever 1: annual return rate (combined — affects both accumulation & retirement)
        let rateResult = null;
        const maxRateEnd = calcEnd({ annualReturnRate: 25 });
        if (maxRateEnd >= T) {
            const needed = bisect(r => calcEnd({ annualReturnRate: r }), currentRate, 25);
            rateResult = { current: currentRate, needed: Math.round(needed * 100) / 100, delta: Math.round((needed - currentRate) * 100) / 100, aggressive: needed >= 12 };
        }

        // Lever 2: monthly contribution (only if pre-retirement)
        let contribResult = null;
        if (yearsToRet >= 1) {
            const maxContribEnd = calcEnd({ monthlyContribution: currentContrib + 500000 });
            if (maxContribEnd >= T) {
                const needed = bisect(c => calcEnd({ monthlyContribution: c }), currentContrib, currentContrib + 500000);
                contribResult = { current: currentContrib, needed: ceil(needed, 100), delta: ceil(needed - currentContrib, 100) };
            }
        }

        // Lever 3: current savings (lump sum today)
        let savingsResult = null;
        const maxSavingsEnd = calcEnd({ currentSavings: currentSavings + 50_000_000 });
        if (maxSavingsEnd >= T) {
            const needed = bisect(s => calcEnd({ currentSavings: s }), currentSavings, currentSavings + 50_000_000);
            savingsResult = { current: currentSavings, needed: ceil(needed, 10000), delta: ceil(needed - currentSavings, 10000) };
        }

        // Derived: required balance at retirement (analytical — based on effective retirement rate)
        const F0_current  = results.balanceAtRetirement || 0;
        const F0_delta    = G / Math.pow(1 + r_ret, N);
        const F0_required = F0_current + F0_delta;

        return { T, baseEnd, G, W, yearsToRet, N, r_ret, currentRate, currentContrib, currentSavings, F0_current, F0_required, F0_delta, levers: { rate: rateResult, contrib: contribResult, savings: savingsResult } };
    }, [isOpen, inputs, results]);

    if (!isOpen) return null;

    const fmt = (v) => {
        const abs = Math.abs(v), sign = v < 0 ? '-' : '';
        if (abs >= 1_000_000) return `${sign}${currency}${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
        if (abs >= 1_000)     return `${sign}${currency}${(abs / 1000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
        return `${sign}${currency}${Math.round(abs).toLocaleString()}`;
    };
    const fmtPlus = (v) => `${v >= 0 ? '+' : ''}${fmt(v)}`;
    const fmtPct  = (v, plus = false) => `${plus && v > 0 ? '+' : ''}${v.toFixed(1)}%`;

    const targetSet = data?.T > 0;
    const hasGap    = data?.G > 0;

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
            >
                {!isLight && (<><div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" /><div className="absolute inset-0 bg-white/10" /></>)}

                {/* Header */}
                <div className={`relative z-10 flex items-center justify-between px-5 py-4 border-b shrink-0 cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-300' : 'border-white/10'}`} onMouseDown={onDragMouseDown}>
                    <div className="flex items-center gap-2.5">
                        <div className={`p-1.5 rounded-lg ${isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}><TrendingUp size={16} /></div>
                        <div>
                            <span className={`font-bold text-base ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                {isHe ? 'איך להגיע ליתרה יעד בסיום' : 'How to Reach Your Target End Balance'}
                            </span>
                            {targetSet && <span className={`ms-2 text-xs ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>{isHe ? `יעד: ${fmt(data.T)}` : `Target: ${fmt(data.T)}`}</span>}
                        </div>
                    </div>
                    <button onClick={onClose} onMouseDown={e => e.stopPropagation()} className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}><X size={16} /></button>
                </div>

                {/* Body */}
                <div className="relative z-10 overflow-y-auto custom-scrollbar scrollbar-right p-5 space-y-4">
                    {!targetSet ? (
                        <p className={`text-center py-8 text-sm ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{isHe ? 'לא הוגדר יעד יתרה בסיום' : 'No target end balance set'}</p>
                    ) : !hasGap ? (
                        <p className={`text-center py-8 text-sm ${isLight ? 'text-green-600' : 'text-green-400'}`}>{isHe ? '✓ היתרה הנוכחית כבר עומדת ביעד' : '✓ Current balance already meets the target'}</p>
                    ) : (<>

                        {/* Gap summary */}
                        <div className={`rounded-xl p-4 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                            <p className={`text-[10px] font-medium mb-2.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe
                                    ? `ללא הגבלת יעד — משיכה חודשית מלאה: ${currency}${data.W.toLocaleString()}`
                                    : `Without target constraint — full monthly withdrawal: ${currency}${data.W.toLocaleString()}`}
                            </p>
                            <div className="flex items-center gap-3 flex-wrap">
                                <div>
                                    <div className={`text-[10px] mb-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{isHe ? 'יתרה בסיום' : 'Balance at end'}</div>
                                    <div className={`text-lg font-bold ${isLight ? 'text-slate-700' : 'text-gray-200'}`} dir="ltr">{fmt(data.baseEnd)}</div>
                                </div>
                                <span className={`text-xl font-light px-1 ${isLight ? 'text-slate-300' : 'text-white/25'}`}>→</span>
                                <div>
                                    <div className={`text-[10px] mb-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{isHe ? 'יעד' : 'Target'}</div>
                                    <div className={`text-lg font-bold ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} dir="ltr">{fmt(data.T)}</div>
                                </div>
                                <div className={`ms-auto px-3 py-2 rounded-lg ${isLight ? 'bg-red-50 border border-red-200' : 'bg-red-500/10 border border-red-500/20'}`}>
                                    <div className={`text-[10px] mb-0.5 ${isLight ? 'text-red-400' : 'text-red-400'}`}>{isHe ? 'פער לסגירה' : 'Gap to close'}</div>
                                    <div className={`text-lg font-bold ${isLight ? 'text-red-600' : 'text-red-400'}`} dir="ltr">{fmt(data.G)}</div>
                                </div>
                            </div>
                        </div>

                        <p className={`text-[10px] font-medium ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                            {isHe ? 'כל אחת מהאפשרויות הבאות סוגרת את הפער לבדה, ללא שינוי במשיכה החודשית' : 'Each option below closes the gap independently, without changing the monthly withdrawal'}
                        </p>

                        {/* Lever 1: Return rate */}
                        <LeverRow
                            icon={<TrendingUp size={14} />}
                            iconBg={isLight ? 'bg-blue-50 text-blue-500' : 'bg-blue-500/20 text-blue-400'}
                            title={isHe ? 'תשואה שנתית' : 'Annual return rate'}
                            subtitle={isHe ? 'משפיע על שלב הצבירה ועל שלב הפרישה' : 'Affects both accumulation & retirement phases'}
                            currentLabel={data.levers?.rate ? fmtPct(data.levers.rate.current) : undefined}
                            neededLabel={data.levers?.rate ? fmtPct(data.levers.rate.needed) : undefined}
                            deltaLabel={data.levers?.rate ? fmtPct(data.levers.rate.delta, true) : undefined}
                            warning={data.levers?.rate?.aggressive ? (isHe ? 'תשואה גבוהה — דורש רמת סיכון גבוהה' : 'High return — requires elevated risk') : null}
                            impossible={!data.levers?.rate ? (isHe ? 'דורש תשואה מעל 25% — לא ריאלי' : 'Requires return > 25% — not feasible') : null}
                        />

                        {/* Lever 2: Monthly contribution */}
                        {data.yearsToRet >= 1 && (
                            <LeverRow
                                icon={<PlusCircle size={14} />}
                                iconBg={isLight ? 'bg-purple-50 text-purple-500' : 'bg-purple-500/20 text-purple-400'}
                                title={isHe ? 'הפקדה חודשית' : 'Monthly contribution'}
                                subtitle={isHe ? `${Math.round(data.yearsToRet)} שנות צבירה עד פרישה` : `${Math.round(data.yearsToRet)} years of accumulation remaining`}
                                currentLabel={data.levers?.contrib ? fmt(data.levers.contrib.current) : undefined}
                                neededLabel={data.levers?.contrib ? fmt(data.levers.contrib.needed) : undefined}
                                deltaLabel={data.levers?.contrib ? fmtPlus(data.levers.contrib.delta) : undefined}
                                impossible={!data.levers?.contrib ? (isHe ? 'דורש הפקדה גבוהה מאוד — לא ריאלי' : 'Requires very high contribution — not feasible') : null}
                            />
                        )}

                        {/* Lever 3: Current savings */}
                        <LeverRow
                            icon={<Landmark size={14} />}
                            iconBg={isLight ? 'bg-amber-50 text-amber-500' : 'bg-amber-500/20 text-amber-400'}
                            title={isHe ? 'חסכונות ראשוניים' : 'Current savings (lump sum today)'}
                            subtitle={isHe ? 'הוספת הון עצמי היום' : 'Adding capital to the portfolio today'}
                            currentLabel={data.levers?.savings ? fmt(data.levers.savings.current) : undefined}
                            neededLabel={data.levers?.savings ? fmt(data.levers.savings.needed) : undefined}
                            deltaLabel={data.levers?.savings ? fmtPlus(data.levers.savings.delta) : undefined}
                            impossible={!data.levers?.savings ? (isHe ? 'דורש הון עצמי גבוה מאוד' : 'Requires very high initial capital') : null}
                        />

                        {/* Derived: required balance at retirement */}
                        <div className={`rounded-xl px-4 py-3 border-2 border-dashed ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                            <div className="flex items-start gap-2.5">
                                <div className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${isLight ? 'bg-teal-50 text-teal-500' : 'bg-teal-500/20 text-teal-400'}`}><Flag size={13} /></div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-baseline justify-between gap-2 mb-1">
                                        <span className={`text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                            {isHe ? 'יתרה נדרשת בגיל הפרישה' : 'Required balance at retirement'}
                                        </span>
                                        <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>≈ {isHe ? 'הערכה' : 'estimate'}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`} dir="ltr">{fmt(data.F0_current)}</span>
                                        <span className={`text-[10px] ${isLight ? 'text-slate-300' : 'text-white/25'}`}>→</span>
                                        <span className={`text-sm font-bold ${isLight ? 'text-teal-600' : 'text-teal-300'}`} dir="ltr">{fmt(data.F0_required)}</span>
                                        <span className={`text-xs font-semibold ${isLight ? 'text-teal-600' : 'text-teal-400'}`} dir="ltr">({fmtPlus(data.F0_delta)})</span>
                                    </div>
                                    <p className={`text-[10px] mt-1 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                        {isHe
                                            ? `מחושב לפי ריבית פרישה ${fmtPct(data.r_ret * 100)} על ${data.N} שנים — להגיע לזה השתמש בחסכון/הפקדה למעלה`
                                            : `Based on ${fmtPct(data.r_ret * 100)} retirement rate over ${data.N} yrs — use savings/contribution levers above to reach this`}
                                    </p>
                                </div>
                            </div>
                        </div>

                    </>)}
                </div>
            </div>
        </div>,
        document.body
    );
}

function RetirementTargetModal({ isOpen, onClose, inputs, results, language, currency }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen);
    useBodyScrollLock(isOpen);

    const derived = useMemo(() => {
        const projected = Math.round(results?.balanceAtRetirement || 0);
        const required  = Math.round(results?.requiredCapitalAtRetirement || 0);
        const yearsToRet = Math.max(0, parseFloat(inputs?.retirementStartAge) - parseFloat(inputs?.currentAge));
        const inf = parseFloat(inputs?.inflationRate) || 0;
        // Legacy real model: the target is in today's money, so grow it to retirement; nominal model: it is fixed
        const netFallback = Math.round((parseFloat(inputs?.monthlyNetIncomeDesired) || 0) * (isNominalModel(inputs) ? 1 : Math.pow(1 + inf / 100, yearsToRet)));
        const net = Math.round(results?.initialNetWithdrawal ?? netFallback);
        const gap  = projected - required;
        const isOk = gap >= 0;
        const pct  = required > 0 ? Math.min(Math.round(projected / required * 100), 200) : 100;
        return { projected, required, net, gap, isOk, pct };
    }, [inputs?.retirementStartAge, inputs?.currentAge, inputs?.inflationRate, inputs?.monthlyNetIncomeDesired,
        results?.balanceAtRetirement, results?.requiredCapitalAtRetirement, results?.initialNetWithdrawal]);

    const { projected, required, net, gap, isOk, pct } = derived;

    const fmt = useCallback(v => {
        const abs  = Math.abs(v);
        const sign = v < 0 ? '-' : '';
        if (abs >= 1_000_000) return `${sign}${currency}${(abs / 1_000_000).toFixed(1)}M`;
        if (abs >= 1_000)     return `${sign}${currency}${Math.round(abs / 1000).toLocaleString()}K`;
        return `${sign}${currency}${abs.toLocaleString()}`;
    }, [currency]);

    const benchmarks = useMemo(() => [
        { rate: '4%',   note: isHe ? 'כלל 4%' : '4% Rule',       mult: 25   },
        { rate: '3.5%', note: isHe ? 'שמרני' : 'Conservative',    mult: 28.6 },
        { rate: '3%',   note: isHe ? 'מאוד שמרני' : 'Very cons.', mult: 33.3 },
    ], [isHe]);

    if (!isOpen) return null;

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
            >
                {!isLight && (
                    <>
                        <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                        <div className="absolute inset-0 bg-white/10" />
                    </>
                )}

                {/* Header */}
                <div
                    className={`relative z-10 flex items-center justify-between px-5 py-4 border-b shrink-0 cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-300' : 'border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2.5">
                        <div className={`p-1.5 rounded-lg ${isLight ? 'bg-purple-50 text-purple-600' : 'bg-purple-500/20 text-purple-400'}`}>
                            <Info size={16} />
                        </div>
                        <div>
                            <span className={`font-bold text-base ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                {isHe ? 'יעד הון לגיל הפרישה' : 'Retirement Capital Target'}
                            </span>
                            <span className={`ms-2 text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe ? `גיל ${inputs?.retirementStartAge}` : `age ${inputs?.retirementStartAge}`}
                            </span>
                        </div>
                    </div>
                    <button onClick={onClose} className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}>
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                <div className="relative z-10 overflow-y-auto custom-scrollbar scrollbar-right p-5 space-y-5">

                    {/* Primary comparison */}
                    <div className={`rounded-xl p-4 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                        <div className="flex justify-between items-start gap-4 mb-3">
                            <div>
                                <div className={`text-[10px] mb-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                    {isHe ? 'תחזית בגיל הפרישה' : 'Projected at retirement'}
                                </div>
                                <div className={`text-xl font-bold ${isLight ? 'text-slate-800' : 'text-white'}`} dir="ltr">{fmt(projected)}</div>
                            </div>
                            {required > 0 && (
                                <div className={isHe ? 'text-start' : 'text-end'}>
                                    <div className={`text-[10px] mb-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                        {isHe ? 'הון נדרש (מחשבון)' : 'Required (calculator)'}
                                    </div>
                                    <div className={`text-xl font-bold ${isLight ? 'text-slate-600' : 'text-gray-300'}`} dir="ltr">{fmt(required)}</div>
                                </div>
                            )}
                        </div>
                        {required > 0 && (
                            <>
                                <div className={`w-full h-2.5 rounded-full overflow-hidden mb-2 ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                    <div
                                        className={`h-full rounded-full transition-all ${isOk ? 'bg-green-500' : pct > 80 ? 'bg-amber-500' : 'bg-red-500'}`}
                                        style={{ width: `${Math.min(pct, 100)}%` }}
                                    />
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className={`text-xs font-semibold ${isOk ? (isLight ? 'text-green-600' : 'text-green-400') : pct > 80 ? (isLight ? 'text-amber-600' : 'text-amber-400') : (isLight ? 'text-red-600' : 'text-red-400')}`}>
                                        {pct}% {isOk ? (isHe ? '✓ מכוסה' : '✓ on track') : (isHe ? '⚠ חסר' : '⚠ short')}
                                    </span>
                                    <span className={`text-xs font-medium ${isOk ? (isLight ? 'text-green-600' : 'text-green-400') : (isLight ? 'text-red-600' : 'text-red-400')}`} dir="ltr">
                                        {isOk ? '+' : ''}{fmt(gap)}
                                    </span>
                                </div>
                            </>
                        )}
                    </div>

                    {/* Rule-of-thumb benchmarks */}
                    {net > 0 && (
                        <div>
                            <div className={`text-[10px] font-medium mb-2 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe ? 'כללי אצבע לפי שיעור משיכה' : 'Rule-of-thumb by withdrawal rate'}
                            </div>
                            <div className="space-y-1.5">
                                {benchmarks.map(b => {
                                    const bTarget = Math.round(net * 12 * b.mult);
                                    const bGap    = projected - bTarget;
                                    const bPct    = Math.min(Math.round(projected / bTarget * 100), 100);
                                    const bOk     = bGap >= 0;
                                    return (
                                        <div key={b.rate} className={`flex items-center gap-2 rounded-lg px-3 py-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                            <div className="shrink-0" style={{ minWidth: 72 }}>
                                                <span className={`text-[11px] font-bold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{b.rate}</span>
                                                <span className={`ms-1 text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{b.note}</span>
                                            </div>
                                            <div className="flex-1">
                                                <div className={`w-full h-1.5 rounded-full ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                                    <div className={`h-full rounded-full ${bOk ? 'bg-green-500' : 'bg-amber-500'}`} style={{ width: `${bPct}%` }} />
                                                </div>
                                            </div>
                                            <div className="shrink-0" style={{ minWidth: 68 }}>
                                                <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`} dir="ltr">{fmt(bTarget)}</span>
                                            </div>
                                            <div className="shrink-0 text-end" style={{ minWidth: 56 }}>
                                                <span className={`text-[11px] font-medium ${bOk ? (isLight ? 'text-green-600' : 'text-green-400') : (isLight ? 'text-amber-600' : 'text-amber-400')}`} dir="ltr">
                                                    {bOk ? '+' : ''}{fmt(bGap)}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}

                                {/* Calculator row */}
                                {required > 0 && (() => {
                                    const bGap = projected - required;
                                    const bPct = Math.min(Math.round(projected / required * 100), 100);
                                    const bOk  = bGap >= 0;
                                    return (
                                        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 border ${isLight ? 'bg-purple-50 border-purple-100' : 'bg-purple-500/10 border-purple-500/20'}`}>
                                            <div className="shrink-0" style={{ minWidth: 72 }}>
                                                <span className={`text-[11px] font-bold ${isLight ? 'text-purple-600' : 'text-purple-400'}`}>
                                                    {isHe ? 'מחשבון' : 'Calc.'}
                                                </span>
                                            </div>
                                            <div className="flex-1">
                                                <div className={`w-full h-1.5 rounded-full ${isLight ? 'bg-purple-100' : 'bg-purple-900/30'}`}>
                                                    <div className={`h-full rounded-full ${bOk ? 'bg-purple-500' : 'bg-purple-400'}`} style={{ width: `${bPct}%` }} />
                                                </div>
                                            </div>
                                            <div className="shrink-0" style={{ minWidth: 68 }}>
                                                <span className={`text-[11px] font-semibold ${isLight ? 'text-purple-600' : 'text-purple-400'}`} dir="ltr">{fmt(required)}</span>
                                            </div>
                                            <div className="shrink-0 text-end" style={{ minWidth: 56 }}>
                                                <span className={`text-[11px] font-medium ${bOk ? (isLight ? 'text-green-600' : 'text-green-400') : (isLight ? 'text-amber-600' : 'text-amber-400')}`} dir="ltr">
                                                    {bOk ? '+' : ''}{fmt(bGap)}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>

                            <p className={`text-[10px] mt-3 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {(() => {
                                    const inf = parseFloat(inputs?.inflationRate) || 0;
                                    if (inf > 0 && isNominalModel(inputs)) {
                                        return isHe
                                            ? `* משיכה חודשית נטו: ${currency}${net.toLocaleString()} · ${results?.valueView === 'today' ? `כוח קנייה של היום (אינפלציה ${inf}%, הערכה)` : 'הסכומים שיופיעו בחשבון'}`
                                            : `* Net monthly withdrawal: ${currency}${net.toLocaleString()}/mo · ${results?.valueView === 'today' ? `today's purchasing power (${inf}% inflation, estimate)` : 'amounts as they will show in the account'}`;
                                    }
                                    if (inf > 0) {
                                        return isHe
                                            ? `* משיכה חודשית נטו: ${currency}${net.toLocaleString()} · ערכים ריאליים (כוח קנייה של היום, מנוכה אינפלציה ${inf}%)`
                                            : `* Net monthly withdrawal: ${currency}${net.toLocaleString()}/mo · Real values (today's purchasing power, ${inf}% inflation)`;
                                    }
                                    return isHe
                                        ? `* משיכה חודשית נטו: ${currency}${net.toLocaleString()} · ערכים נומינליים (אינפלציה 0%, גיל ${inputs?.retirementStartAge})`
                                        : `* Net monthly withdrawal: ${currency}${net.toLocaleString()}/mo · Nominal values (0% inflation, age ${inputs?.retirementStartAge})`;
                                })()}
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}

// ─── Yearly Accumulation Breakdown Modal ────────────────────────────────────
function AccumulationBreakdownModal({ isOpen, onClose, inputs, results, language, formatCurrency }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, onDragMouseDown } = useDraggable(isOpen);
    useBodyScrollLock(isOpen);

    const rows = useMemo(() => {
        if (!isOpen) return [];
        if (Array.isArray(results?.accumulationYearlyBreakdown) && results.accumulationYearlyBreakdown.length > 0) {
            return results.accumulationYearlyBreakdown;
        }
        if (!inputs) return [];
        try {
            return calculateRetirementProjection(inputs)?.accumulationYearlyBreakdown || [];
        } catch {
            return [];
        }
    }, [isOpen, results, inputs]);

    const totals = useMemo(() => {
        const months = rows.reduce((s, r) => s + r.months, 0);
        const contributions = rows.reduce((s, r) => s + r.contributions, 0);
        const interest = rows.reduce((s, r) => s + r.interest, 0);
        const oneTimeEvents = rows.reduce((s, r) => s + r.oneTimeEvents, 0);
        const totalAccumulated = rows.reduce((s, r) => s + r.totalAccumulated, 0);
        const hasOneTimeEvents = rows.some((r) => Math.abs(r.oneTimeEvents) >= 0.5);
        const startBalance = rows.length > 0 ? rows[0].startBalance : parseFloat(inputs?.currentSavings || 0);
        const endBalance = rows.length > 0 ? rows[rows.length - 1].endBalance : (results?.balanceAtRetirement ?? startBalance);
        return { months, contributions, interest, oneTimeEvents, totalAccumulated, hasOneTimeEvents, startBalance, endBalance };
    }, [rows, inputs, results]);

    if (!isOpen) return null;

    const fmtMonths = (m) => {
        if (isHe) return m === 1 ? 'חודש 1' : `${m} חודשים`;
        return m === 1 ? '1 mo' : `${m} mos`;
    };

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div
                className={`relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
            >
                {!isLight && (
                    <>
                        <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                        <div className="absolute inset-0 bg-white/10" />
                    </>
                )}

                {/* Header */}
                <div
                    className={`relative z-10 flex items-center justify-between px-5 py-4 border-b shrink-0 cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-200' : 'border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`p-1.5 rounded-lg shrink-0 ${isLight ? 'bg-cyan-50 text-cyan-600' : 'bg-cyan-500/20 text-cyan-300'}`}>
                            <Table2 size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 className={`font-bold text-base truncate ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                {isHe ? 'פירוט צבירה עד הפרישה לפי שנים' : 'Yearly Accumulation Breakdown'}
                            </h3>
                            <p className={`text-xs truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {isHe
                                    ? `יתרה כיום: ${formatCurrency(totals.startBalance)} ← יתרה בפרישה: ${formatCurrency(totals.endBalance)}`
                                    : `Current: ${formatCurrency(totals.startBalance)} → At Retirement: ${formatCurrency(totals.endBalance)}`}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                <div className="relative z-10 overflow-y-auto custom-scrollbar scrollbar-right p-5 space-y-4">
                    {rows.length === 0 ? (
                        <p className={`text-center py-8 text-sm ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {isHe ? 'אין תקופת צבירה נותרת עד גיל הפרישה.' : 'No remaining accumulation period until retirement age.'}
                        </p>
                    ) : (
                        <>
                            {/* Summary strip */}
                            <div className={`grid gap-2 ${totals.hasOneTimeEvents ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
                                <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-blue-50/70 border-blue-200' : 'bg-blue-500/10 border-blue-400/20'}`}>
                                    <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'סה״כ חיסכון (הפקדות)' : 'Total Savings'}
                                    </div>
                                    <div className={`text-sm md:text-base font-bold mt-0.5 ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                        {formatCurrency(totals.contributions)}
                                    </div>
                                </div>
                                <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-emerald-50/70 border-emerald-200' : 'bg-emerald-500/10 border-emerald-400/20'}`}>
                                    <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'סה״כ ריבית' : 'Total Interest'}
                                    </div>
                                    <div className={`text-sm md:text-base font-bold mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                        {formatCurrency(totals.interest)}
                                    </div>
                                </div>
                                {totals.hasOneTimeEvents && (
                                    <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-amber-500/10 border-amber-400/20'}`}>
                                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                            {isHe ? 'אירועי חיים' : 'Life Events'}
                                        </div>
                                        <div className={`text-sm md:text-base font-bold mt-0.5 ${totals.oneTimeEvents >= 0 ? (isLight ? 'text-amber-700' : 'text-amber-300') : 'text-red-400'}`}>
                                            {formatCurrency(totals.oneTimeEvents)}
                                        </div>
                                    </div>
                                )}
                                <div className={`rounded-xl p-3 border text-start ${isLight ? 'bg-cyan-50/70 border-cyan-200' : 'bg-cyan-500/10 border-cyan-400/20'}`}>
                                    <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? `נצבר מהיום (${fmtMonths(totals.months)})` : `Accumulated (${fmtMonths(totals.months)})`}
                                    </div>
                                    <div className={`text-sm md:text-base font-bold mt-0.5 ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                        {formatCurrency(totals.totalAccumulated)}
                                    </div>
                                </div>
                            </div>

                            {/* Yearly table */}
                            <div className={`rounded-xl overflow-x-auto border ${isLight ? 'border-slate-200' : 'border-white/15'}`}>
                                <table className="w-full text-xs whitespace-nowrap tabular-nums">
                                    <thead className={isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/5 text-gray-300'}>
                                        <tr>
                                            <th className="text-start px-3 py-2 font-semibold">{isHe ? 'שנה' : 'Year'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'יתרת פתיחה' : 'Opening'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'חיסכון (הפקדות)' : 'Savings'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'ריבית' : 'Interest'}</th>
                                            {totals.hasOneTimeEvents && (
                                                <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'אירועי חיים' : 'Events'}</th>
                                            )}
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'נצבר בשנה' : 'Yearly Gain'}</th>
                                            <th className={`${isHe ? 'text-start' : 'text-end'} px-3 py-2 font-semibold`}>{isHe ? 'יתרת סיום' : 'Closing'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {rows.map((r) => (
                                            <tr
                                                key={r.year}
                                                className={`border-t transition-colors ${isLight ? 'border-slate-100 hover:bg-slate-50' : 'border-white/10 hover:bg-white/5'}`}
                                            >
                                                <td className="px-3 py-2 font-semibold text-start">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        <span>{r.year}</span>
                                                        {r.isPartial && (
                                                            <span className={`text-[10px] font-normal px-1.5 py-0.5 rounded ${isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300'}`}>
                                                                {fmtMonths(r.months)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                                    {formatCurrency(r.startBalance)}
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-medium ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                                    {formatCurrency(r.contributions)}
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                    <div>{formatCurrency(r.interest)}</div>
                                                    {!isNaN(r.annualRate) && (
                                                        <div className={`text-[10px] font-normal ${isLight ? 'text-slate-400' : 'text-gray-400'}`}>
                                                            {r.annualRate.toFixed(1)}%
                                                        </div>
                                                    )}
                                                </td>
                                                {totals.hasOneTimeEvents && (
                                                    <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-medium ${r.oneTimeEvents === 0 ? (isLight ? 'text-slate-400' : 'text-gray-500') : r.oneTimeEvents > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                                        {Math.abs(r.oneTimeEvents) < 0.5 ? '—' : formatCurrency(r.oneTimeEvents)}
                                                    </td>
                                                )}
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-semibold ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                                    {formatCurrency(r.totalAccumulated)}
                                                </td>
                                                <td className={`px-3 py-2 ${isHe ? 'text-start' : 'text-end'} font-bold`}>
                                                    {formatCurrency(r.endBalance)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr className={`border-t-2 font-bold ${isLight ? 'border-slate-300 bg-slate-50' : 'border-white/20 bg-white/5'}`}>
                                            <td className="px-3 py-2.5 text-start">
                                                <div className="inline-flex items-center gap-1.5">
                                                    <span>{isHe ? 'סה״כ' : 'Total'}</span>
                                                    <span className={`text-[10px] font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                        ({fmtMonths(totals.months)})
                                                    </span>
                                                </div>
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                {formatCurrency(totals.startBalance)}
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-blue-700' : 'text-blue-300'}`}>
                                                {formatCurrency(totals.contributions)}
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                {formatCurrency(totals.interest)}
                                            </td>
                                            {totals.hasOneTimeEvents && (
                                                <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${totals.oneTimeEvents >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                                    {formatCurrency(totals.oneTimeEvents)}
                                                </td>
                                            )}
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'} ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
                                                {formatCurrency(totals.totalAccumulated)}
                                            </td>
                                            <td className={`px-3 py-2.5 ${isHe ? 'text-start' : 'text-end'}`}>
                                                {formatCurrency(totals.endBalance)}
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}

function SummaryCard({ label, value, subtext, color, extraContent, onInfoClick }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';

    return (
        <div className={`relative ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/10 border-white/40'} backdrop-blur-md border rounded-xl p-2 md:p-3`}>
            {onInfoClick && (
                <button
                    onClick={onInfoClick}
                    className={`absolute top-1.5 end-1.5 p-1 rounded-md transition-colors ${isLight ? 'text-slate-300 hover:text-purple-500 hover:bg-purple-50' : 'text-white/20 hover:text-purple-400 hover:bg-purple-500/15'}`}
                >
                    <Info size={13} />
                </button>
            )}
            <p className={`${isLight ? 'text-slate-500' : 'text-gray-400'} text-xs md:text-sm truncate`}>{label}</p>
            <p className={`text-lg md:text-2xl font-bold ${color} my-0.5 md:my-1 truncate`}>{value}</p>
            <p className={`${isLight ? 'text-slate-400' : 'text-gray-500'} text-[10px] md:text-xs truncate`}>{subtext}</p>
            {extraContent}
        </div>
    );
}


