import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import ReactDOM, { createPortal } from 'react-dom';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useTheme } from '../contexts/ThemeContext';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import { X, Wallet, Check, TrendingUp, Settings, Table, Sparkles, Loader2, Clock, BarChart3, Scale } from 'lucide-react';
import { getPensionAIInsights, classifyAiError } from '../utils/ai-insights';
import { calculateNationalInsurance, getNationalInsuranceSourceParameters, calculateIncomeAtAge, calculateRetirementIncomeSummary, createDefaultIncomeSources, projectCurrentPensionSource, resolveContributionYears } from '../utils/pensionCalculator';
import { FiscalUpdateModal } from './FiscalUpdateModal';
import { ValueViewToggle } from './common/ValueViewToggle';
import { ConfirmDialog } from './common/ConfirmDialog';
import { getTodayDateString } from './pension/pensionSourceUtils';
import { DEFAULT_OFFICIAL_RETIREMENT_AGE, DEFAULT_MANAGER_INSURANCE_AGE, getMaslekaDisplaySummaryByTargetAges } from './pension/maslekaDisplayUtils';
import { SourceStatsModal } from './pension/SourceStatsModal';
import { useCurrentAssetEditor } from './pension/useCurrentAssetEditor';
import { MaslekaPanel } from './pension/MaslekaPanel';
import { PensionAnalysisPanel } from './pension/PensionAnalysisPanel';
import { IncomeSourcesPanel } from './pension/IncomeSourcesPanel';
import { DeferralPanel } from './pension/DeferralPanel';
import { PensionMilestones } from './pension/PensionMilestones';
import { PensionBrackets } from './pension/PensionBrackets';
import { MaslekaSyncDialog } from './pension/MaslekaSyncDialog';
import { PensionExemptionPanel } from './pension/PensionExemptionPanel';

export { PensionIncomeButton } from './PensionIncomeButton';

/**
 * Main Pension Income Modal
 */
export function PensionIncomeModal({ inputs, results, valueViewEnabled = false, accountResults, onClose, onSave, onToggleIncludeInProjection, t, language, aiProvider, aiModel, apiKeyOverride, geminiApiKey, fiscalParameters, familyStatus, onUpdateFiscalData, getCachedAIAnalysis, onCacheAIAnalysis }) {

    const { theme } = useTheme();
    const isLight = theme === 'light';
    const { dragStyle, onDragMouseDown } = useDraggable(true, { onEscape: () => { if (maslekaApplyTarget) setMaslekaApplyTarget(null); else if (showBracketTable) setShowBracketTable(false); else onClose(); } });
    const [showFiscalModal, setShowFiscalModal] = useState(false);
    const [showBracketTable, setShowBracketTable] = useState(false);
    const [aiInsight, setAiInsight] = useState(null);
    const [aiPanelVisible, setAiPanelVisible] = useState(false);
    const [activeTab, setActiveTab] = useState('milestones');
    const [isLoadingAI, setIsLoadingAI] = useState(false);
    const [aiError, setAiError] = useState(null);
    const aiAbortRef = useRef(null);
    useEffect(() => () => { aiAbortRef.current?.abort(); }, []);
    const [maslekaAsOfDate, setMaslekaAsOfDate] = useState(() => inputs.pensionMaslekaSummary?.asOfDate || getTodayDateString());
    const [maslekaSummary, setMaslekaSummary] = useState(() => inputs.pensionMaslekaSummary || null);
    const [maslekaError, setMaslekaError] = useState(null);
    const [maslekaProductTypeFilter, setMaslekaProductTypeFilter] = useState('all');
    const [maslekaCompanyFilter, setMaslekaCompanyFilter] = useState('all');
    const [maslekaProductRateFilter, setMaslekaProductRateFilter] = useState('masleka');
    const [maslekaStatusFilter, setMaslekaStatusFilter] = useState('all');
    const [maslekaOpenCategory, setMaslekaOpenCategory] = useState(null);
    const [maslekaProjectionYears, setMaslekaProjectionYears] = useState(null);
    const [showMaslekaImportAllConfirm, setShowMaslekaImportAllConfirm] = useState(false);
    const [maslekaApplyTarget, setMaslekaApplyTarget] = useState(null);
    const [maslekaAppliedKey, setMaslekaAppliedKey] = useState(null);

    const [pensionOfficialRetirementAge, setPensionOfficialRetirementAge] = useState(() =>
        parseFloat(inputs.pensionOfficialRetirementAge) || DEFAULT_OFFICIAL_RETIREMENT_AGE);

    const calculateEffectiveNI = useCallback((sources, currentRetirementStartAge, extraDeferralYears = 0) => {
        const contributionYears = resolveContributionYears(inputs.contributionYears);
        const officialAge = parseFloat(pensionOfficialRetirementAge) || DEFAULT_OFFICIAL_RETIREMENT_AGE;
        const finalStartAge = Math.max(officialAge, currentRetirementStartAge) + extraDeferralYears;
        const niSource = sources.find(s => s.type === 'nationalInsurance');
        const niParams = getNationalInsuranceSourceParameters(
            { ...niSource, startAge: finalStartAge },
            { ...fiscalParameters, officialRetirementAge: officialAge }
        );
        const calculationDetails = calculateNationalInsurance(finalStartAge, contributionYears, niParams, familyStatus);

        return {
            amount: calculationDetails.totalMonthly,
            startAge: finalStartAge,
            calculationDetails
        };
    }, [inputs.contributionYears, fiscalParameters, familyStatus, pensionOfficialRetirementAge]);

    // Income sources state
    // Initialize from saved inputs if available, otherwise create defaults
    // Helper to get safe sources with NI guaranteed
    const getSafeSources = useCallback(() => {
        let sources = inputs.pensionIncomeSources || createDefaultIncomeSources(inputs);
        const pensionRate = inputs.pensionInterestRate !== undefined ? parseFloat(inputs.pensionInterestRate) : 4;
        const currentAge = parseFloat(inputs.currentAge) || 0;
        const defaultPensionAge = parseFloat(inputs.pensionOfficialRetirementAge) || parseFloat(inputs.retirementEndAge) || DEFAULT_OFFICIAL_RETIREMENT_AGE;
        sources = sources.map(source => {
            if (!source.currentAsset) return source;
            const projected = projectCurrentPensionSource(source, currentAge, defaultPensionAge, pensionRate);
            const {
                projectedBalance: _projectedBalance,
                appliedCoefficient: _appliedCoefficient,
                appliedReturnRate: _appliedReturnRate,
                coefficientCalculated: _coefficientCalculated,
                ...projectedSource
            } = projected;
            return {
                ...projectedSource,
                calculated: true,
                ...(projected.type === 'pension' && projected.appliedCoefficient
                    ? { pensionCoefficient: projected.appliedCoefficient }
                    : {})
            };
        });
        const niExists = sources.some(s => s.type === 'nationalInsurance');

        // Ensure NI exists
        if (!niExists) {
            try {
                const defaults = createDefaultIncomeSources(inputs);
                const niSource = defaults.find(s => s.type === 'nationalInsurance');
                if (niSource) {
                    sources = [...sources, niSource];
                }
            } catch (e) {
                console.error('Error adding default NI:', e);
            }
        }

        // Recalculate NI with current parameters using the same dynamic logic as the editor
        const retStartAge = parseFloat(inputs.retirementStartAge) || 67;
        sources = sources.map(s => {
            if (s.type === 'nationalInsurance' && s.autoCalculated) {
                const { amount, startAge, calculationDetails } = calculateEffectiveNI(sources, retStartAge, s.niDeferralYears || 0);
                return {
                    ...s,
                    amount,
                    startAge,
                    calculationDetails
                };
            }
            return s;
        });

        return sources;
    }, [inputs, calculateEffectiveNI]);

    // Income-sources undo/redo history
    const sourcesHistory = useRef([]);
    const sourcesHistoryIdx = useRef(-1);
    const [sourcesHistoryVersion, setSourcesHistoryVersion] = useState(0);

    const [incomeSources, setIncomeSources] = useState(() => {
        const initial = getSafeSources();
        sourcesHistory.current = [initial];
        sourcesHistoryIdx.current = 0;
        return initial;
    });

    // Tracked setter: records a history snapshot for user-initiated mutations
    const setIncomeSourcesTracked = useCallback((updater) => {
        setIncomeSources(prev => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            const trimmed = sourcesHistory.current.slice(0, sourcesHistoryIdx.current + 1);
            trimmed.push(next);
            if (trimmed.length > 40) trimmed.shift();
            sourcesHistory.current = trimmed;
            sourcesHistoryIdx.current = trimmed.length - 1;
            return next;
        });
        setSourcesHistoryVersion(v => v + 1);
    }, []);

    const undoSources = useCallback(() => {
        if (sourcesHistoryIdx.current <= 0) return;
        sourcesHistoryIdx.current--;
        setIncomeSources(sourcesHistory.current[sourcesHistoryIdx.current]);
        setSourcesHistoryVersion(v => v + 1);
    }, []);

    const redoSources = useCallback(() => {
        if (sourcesHistoryIdx.current >= sourcesHistory.current.length - 1) return;
        sourcesHistoryIdx.current++;
        setIncomeSources(sourcesHistory.current[sourcesHistoryIdx.current]);
        setSourcesHistoryVersion(v => v + 1);
    }, []);

    const canUndoSources = sourcesHistoryIdx.current > 0;
    const canRedoSources = sourcesHistoryIdx.current < sourcesHistory.current.length - 1;
    void sourcesHistoryVersion; // consumed only to trigger re-render
    const [pensionInterestRate, setPensionInterestRate] = useState(() => inputs.pensionInterestRate !== undefined ? parseFloat(inputs.pensionInterestRate) : 4);
    const [pensionManagerInsuranceAge, setPensionManagerInsuranceAge] = useState(() => inputs.pensionManagerInsuranceAge !== undefined ? parseFloat(inputs.pensionManagerInsuranceAge) : DEFAULT_MANAGER_INSURANCE_AGE);
    const [pensionForm161d, setPensionForm161d] = useState(() => ({
        pastExemptSeverance: parseFloat(inputs.pensionForm161d?.pastExemptSeverance) || 0,
        commutationAmount: parseFloat(inputs.pensionForm161d?.commutationAmount) || 0,
        commutationSource: inputs.pensionForm161d?.commutationSource === 'pension' ? 'pension' : 'provident',
    }));
    const [showRateTooltip, setShowRateTooltip] = useState(false);
    const rateTooltipRef = useRef(null);
    const clampPensionAge = (value, fallback) => Math.max(0, Math.min(120, parseFloat(value) || fallback));
    const adjustPensionAge = (setter, fallback, delta) => {
        setter(prev => clampPensionAge((parseFloat(prev) || fallback) + delta, fallback));
    };
    const [deferralYears, setDeferralYears] = useState(() => {
        const savedNiSource = inputs.pensionIncomeSources?.find(source => source.type === 'nationalInsurance');
        return parseInt(savedNiSource?.niDeferralYears, 10) || 0;
    });

    // Keyboard undo/redo scoped to the modal (only when income sources tab is active)
    useEffect(() => {
        if (activeTab !== 'sources') return;
        const handler = (e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            if (e.key === 'z' || e.key === 'Z') {
                e.preventDefault();
                if (e.shiftKey) redoSources(); else undoSources();
            } else if (e.key === 'y' || e.key === 'Y') {
                e.preventDefault();
                redoSources();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [activeTab, undoSources, redoSources]);

    // Lock body scroll when modal is open
    useBodyScrollLock(true);

    // Monthly expenses - use average from results (considers life events) if available
    // Falls back to initial value if no results yet
    // Expenses stay as in the account in every view (only the accumulated capital follows the purchasing-power view)
    const monthlyExpenses = (results?.valueView === 'today' ? accountResults?.averageNetWithdrawal : results?.averageNetWithdrawal)
        || parseFloat(inputs.monthlyNetIncomeDesired) || 10000;
    const retirementStartAge = parseFloat(inputs.retirementStartAge) || 67;
    const retirementEndAge = parseFloat(inputs.retirementEndAge) || 90;
    const effectiveOfficialRetirementAge = parseFloat(pensionOfficialRetirementAge) || DEFAULT_OFFICIAL_RETIREMENT_AGE;
    const effectiveManagerInsuranceAge = parseFloat(pensionManagerInsuranceAge) || DEFAULT_MANAGER_INSURANCE_AGE;
    const maslekaOfficialYears = Math.max(0, effectiveOfficialRetirementAge - (parseFloat(inputs.currentAge) || 0));
    const maslekaManagerYears = Math.max(0, effectiveManagerInsuranceAge - (parseFloat(inputs.currentAge) || 0));
    const maslekaTargetYears = Math.max(0, Math.max(maslekaOfficialYears, maslekaManagerYears));
    const maslekaDisplaySummary = useMemo(
        () => getMaslekaDisplaySummaryByTargetAges(
            maslekaSummary,
            inputs.currentAge,
            effectiveOfficialRetirementAge,
            effectiveManagerInsuranceAge,
            maslekaProjectionYears ?? maslekaTargetYears
        ),
        [maslekaSummary, inputs.currentAge, effectiveOfficialRetirementAge, effectiveManagerInsuranceAge, maslekaProjectionYears, maslekaTargetYears]
    );
    useEffect(() => {
        setMaslekaProjectionYears(prev => {
            if (prev === null || prev === undefined) return maslekaTargetYears;
            return Math.max(0, Math.min(prev, maslekaTargetYears));
        });
    }, [maslekaTargetYears]);

    // Use Balance at End of Period as requested by user
    // Purchasing-power view applies to the accumulated capital only; pension sources and amounts stay as entered
    const capitalInPurchasingPower = results?.valueView === 'today';
    const capitalAtRetirement = useMemo(() => {
        // Strict check: if balanceAtEnd exists (even if 0), use it.
        // It matches the dashboard's "Balance at End" box.
        if (results && typeof results.balanceAtEnd !== 'undefined') {
            return results.balanceAtEnd;
        }
        return results?.balanceAtRetirement || 0;
    }, [results]);

    // The capital keeps growing at the pension interest rate after the plan ends. In the purchasing-power
    // view the capital is in today's money, so it grows at the real rate (pension rate net of inflation):
    // otherwise later ages (e.g. 67) would mix today's money with future shekels.
    const cpiForCapital = parseFloat(inputs?.inflationRate) || 0;
    const capitalReturnRate = capitalInPurchasingPower && cpiForCapital > 0
        ? ((1 + pensionInterestRate / 100) / (1 + cpiForCapital / 100) - 1) * 100
        : pensionInterestRate;

    // Update National Insurance when age changes or income sources change
    const niSourceSettings = incomeSources.find(s => s.type === 'nationalInsurance');
    const { niQualifiedDeferralYears, niHealthInsuranceDeduction } = niSourceSettings || {};

    useEffect(() => {
        setIncomeSources(prev => {
            const niSource = prev.find(s => s.type === 'nationalInsurance');
            if (niSource && niSource.autoCalculated) {
                const { amount, startAge, calculationDetails } = calculateEffectiveNI(prev, retirementStartAge, deferralYears);

                // Only update if something actually changed to avoid extra renders
                if (niSource.amount !== amount || niSource.startAge !== startAge || niSource.niDeferralYears !== deferralYears
                    || niSource.calculationDetails?.netMonthly !== calculationDetails.netMonthly) {
                    return prev.map(s =>
                        s.type === 'nationalInsurance'
                            ? { ...s, amount, startAge, calculationDetails, niDeferralYears: deferralYears }
                            : s
                    );
                }
            }
            return prev;
        });
    }, [retirementStartAge, calculateEffectiveNI, deferralYears, niQualifiedDeferralYears, niHealthInsuranceDeduction]);

    // Calculate summary (Pshur exemption applies only from official retirement age, not early retirement)
    const summary = useMemo(() => {
        const officialAge = parseFloat(pensionOfficialRetirementAge) || 67;
        return calculateRetirementIncomeSummary({
            capitalIncludesProjectedLumpSums: Boolean(inputs?.includePensionInProjection),
            currentAge: parseFloat(inputs?.currentAge),
            incomeSources,
            retirementStartAge,
            retirementEndAge,
            capital: capitalAtRetirement,
            monthlyExpenses,
            capitalReturnRate,
            capitalGainsTaxRate: parseFloat(inputs?.taxRate) || 0,
            parameters: fiscalParameters
                ? { ...fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest: true, form161d: pensionForm161d }
                : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest: true, form161d: pensionForm161d }
        });
    }, [incomeSources, retirementStartAge, retirementEndAge, capitalAtRetirement, monthlyExpenses, capitalReturnRate, fiscalParameters, familyStatus, pensionOfficialRetirementAge, pensionForm161d, inputs?.includePensionInProjection, inputs?.currentAge, inputs?.taxRate]);

    const assetEditor = useCurrentAssetEditor({
        language, effectiveOfficialRetirementAge, inputs, pensionInterestRate, setIncomeSourcesTracked,
    });
    const [sourceStatsSource, setSourceStatsSource] = useState(null);

    // Update income source
    const updateIncomeSource = (id, updates) => {
        setIncomeSourcesTracked(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s));
    };

    const buildIncomeSourceFromMaslekaItem = (item, existingSource = null, idSuffix = 0) => {
        const isPensionCat = item.categoryKey === 'newPensionFunds' || item.categoryKey === 'insuranceCompanies';
        const isPension = existingSource ? existingSource.type === 'pension' : isPensionCat;
        const kind = existingSource?.currentAsset?.kind || (isPension ? 'pension' : 'provident');
        const defaultStartAge = item.categoryKey === 'insuranceCompanies'
            ? effectiveManagerInsuranceAge
            : effectiveOfficialRetirementAge;
        const startAge = existingSource?.startAge ?? defaultStartAge;
        const endAge = existingSource?.endAge ?? (isPension ? Math.max(startAge + 20, 87) : null);
        const coefficient = isPension && item.projectedNoContribAnnuity > 0
            ? String(Math.round(item.projectedNoContribBalance / item.projectedNoContribAnnuity))
            : (existingSource?.currentAsset?.coefficient ?? '');
        const returnRate = item.impliedNoDepositRate != null
            ? String(Math.round(item.impliedNoDepositRate * 10) / 10)
            : (existingSource?.currentAsset?.returnRate ?? '');
        const draft = {
            ...(existingSource || {}),
            id: existingSource?.id || `income_${Date.now()}_${idSuffix}`,
            type: isPension ? 'pension' : 'capital',
            name: existingSource?.name || item.nameHe,
            nameEn: existingSource?.nameEn || item.nameEn || item.nameHe,
            amount: 0,
            startAge,
            endAge,
            isTaxable: isPension,
            isLumpSum: !isPension,
            enabled: existingSource?.enabled ?? true,
            isEditable: true,
            maslekaCategoryKey: item.categoryKey,
            currentAsset: {
                kind,
                balance: Math.round(item.currentBalance || 0),
                coefficient,
                targetAnnuity: '',
                returnRate,
                asOfDate: maslekaDisplaySummary?.asOfDate || maslekaAsOfDate || getTodayDateString(),
                ageAtDate: inputs.currentAge ?? ''
            }
        };
        const projected = projectCurrentPensionSource(draft, inputs.currentAge, startAge, pensionInterestRate);
        const {
            projectedBalance: _projectedBalance,
            appliedCoefficient: _appliedCoefficient,
            appliedReturnRate: _appliedReturnRate,
            coefficientCalculated: _coefficientCalculated,
            autoCalculated: _autoCalculated,
            ...cleanSource
        } = projected;
        return {
            ...cleanSource,
            calculated: true,
            ...(cleanSource.type === 'pension' && projected.appliedCoefficient
                ? { pensionCoefficient: projected.appliedCoefficient }
                : {})
        };
    };

    const handleImportAllFromMasleka = () => {
        if (!maslekaDisplaySummary?.categories?.length) return;
        const importable = maslekaDisplaySummary.categories.filter(cat => (cat.currentBalance || 0) > 0);
        if (importable.length === 0) return;
        const newSources = importable.map((cat, idx) => buildIncomeSourceFromMaslekaItem({
            key: cat.key,
            categoryKey: cat.key,
            nameHe: cat.labelHe,
            nameEn: cat.labelEn,
            currentBalance: cat.currentBalance,
            projectedNoContribBalance: cat.projectedNoContribBalance,
            projectedNoContribAnnuity: cat.projectedNoContribAnnuity,
            impliedNoDepositRate: cat.impliedNoDepositRate
        }, null, idx));
        setIncomeSourcesTracked(prev => [
            ...prev.filter(s => s.type === 'nationalInsurance'),
            ...newSources
        ]);
        setShowMaslekaImportAllConfirm(false);
        setActiveTab('sources');
    };

    const maslekaSelectableItems = useMemo(() => {
        if (!maslekaDisplaySummary) return [];
        const cats = (maslekaDisplaySummary.categories || [])
            .filter(cat => (cat.currentBalance || 0) > 0)
            .map(cat => ({
                key: `cat_${cat.key}`,
                isCategory: true,
                categoryKey: cat.key,
                nameHe: cat.labelHe,
                nameEn: cat.labelEn,
                currentBalance: cat.currentBalance,
                projectedNoContribBalance: cat.projectedNoContribBalance,
                projectedNoContribAnnuity: cat.projectedNoContribAnnuity,
                impliedNoDepositRate: cat.impliedNoDepositRate
            }));
        const prods = (maslekaDisplaySummary.products || [])
            .filter(p => (p.currentBalance || 0) > 0)
            .map(p => ({
                key: `prod_${p.id}`,
                isCategory: false,
                categoryKey: p.categoryKey,
                nameHe: `${p.productName || p.company}${p.company && p.productName ? ` (${p.company})` : ''}`,
                nameEn: `${p.productName || p.company}${p.company && p.productName ? ` (${p.company})` : ''}`,
                currentBalance: p.currentBalance,
                projectedNoContribBalance: p.projectedNoContribBalance,
                projectedNoContribAnnuity: p.projectedNoContribAnnuity,
                impliedNoDepositRate: p.impliedNoDepositRate
            }));
        return [...cats, ...prods];
    }, [maslekaDisplaySummary]);

    const findMatchedMaslekaItem = useCallback((source) => {
        if (!maslekaSelectableItems.length || !source || source.type === 'nationalInsurance') return null;
        const exact = maslekaSelectableItems.find(item =>
            (source.maslekaCategoryKey && item.isCategory && item.categoryKey === source.maslekaCategoryKey) ||
            item.nameHe === source.name ||
            item.nameEn === source.nameEn
        );
        if (exact) return exact;
        const text = `${source.name || ''} ${source.nameEn || ''}`.toLowerCase();
        const kind = source.currentAsset?.kind;
        let inferredKey = null;
        if (text.includes('מנהלים') || text.includes('manager') || text.includes('ביטוח')) inferredKey = 'insuranceCompanies';
        else if (text.includes('השתלמות') || text.includes('study')) inferredKey = 'studyFunds';
        else if (text.includes('גמל להשקעה') || text.includes('investment provident')) inferredKey = 'investmentProvident';
        else if (text.includes('גמל') || text.includes('provident') || kind === 'provident') inferredKey = 'providentFunds';
        else if (text.includes('פנסיה') || text.includes('pension') || kind === 'pension') inferredKey = 'newPensionFunds';
        if (!inferredKey) return null;
        return maslekaSelectableItems.find(item => item.isCategory && item.categoryKey === inferredKey) || null;
    }, [maslekaSelectableItems]);

    const openMaslekaSyncForSource = (source) => {
        if (!maslekaSelectableItems.length) return;
        const matched = findMatchedMaslekaItem(source) || maslekaSelectableItems[0];
        setMaslekaApplyTarget({
            source,
            selectedItemKey: matched.key
        });
    };

    const maslekaAppliedTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            clearTimeout(maslekaAppliedTimerRef.current);
        };
    }, []);

    const confirmMaslekaApplySingle = () => {
        if (!maslekaApplyTarget) return;
        const { source, selectedItemKey } = maslekaApplyTarget;
        const item = maslekaSelectableItems.find(i => i.key === selectedItemKey);
        if (!item) return;
        setIncomeSourcesTracked(prev => prev.map(s =>
            s.id === source.id ? buildIncomeSourceFromMaslekaItem(item, s, 0) : s
        ));
        setMaslekaAppliedKey(source.id);
        clearTimeout(maslekaAppliedTimerRef.current);
        maslekaAppliedTimerRef.current = setTimeout(() => setMaslekaAppliedKey(prev => prev === source.id ? null : prev), 2200);
        setMaslekaApplyTarget(null);
    };

    const formatCurrency = useCallback((val) => formatCurrencyUtil(val, language), [language]);

    const sortedIncomeSources = useMemo(() =>
        [...incomeSources].sort((a, b) => {
            const ageDelta = (parseFloat(a.startAge) || 0) - (parseFloat(b.startAge) || 0);
            if (ageDelta !== 0) return ageDelta;
            return (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0);
        }),
    [incomeSources]);

    // Total gross annuity income (excluding lump sums) at pension period end
    const incomeAtPensionAge = useMemo(() => {
        const officialAge = parseFloat(pensionOfficialRetirementAge) || 67;
        // Filter only annuity sources (not lump sums)
        const annuitySources = incomeSources.filter(s => !s.isLumpSum);
        return calculateIncomeAtAge(annuitySources, retirementEndAge, fiscalParameters ? { ...fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus } : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge });
    }, [incomeSources, retirementEndAge, fiscalParameters, familyStatus, pensionOfficialRetirementAge]);

    const deferralCalc = useMemo(() => {
        const niSource = incomeSources.find(s => s.type === 'nationalInsurance' && s.enabled !== false);
        if (!niSource) return null;
        const baseNi = niSource.autoCalculated
            ? calculateEffectiveNI(incomeSources, retirementStartAge, 0)
            : {
                amount: parseFloat(niSource.amount) || 0,
                startAge: parseFloat(niSource.startAge) || 67
            };
        const deferredNi = niSource.autoCalculated
            ? calculateEffectiveNI(incomeSources, retirementStartAge, deferralYears)
            : niSource;
        const niStartAge = parseFloat(baseNi.startAge) || 67;
        const niGross = parseFloat(baseNi.amount) || 0;
        const deferredGross = parseFloat(deferredNi.amount) || niGross;
        const baseNet = baseNi.calculationDetails?.netMonthly ?? niGross;
        const deferredNet = deferredNi.calculationDetails?.netMonthly ?? deferredGross;
        const deltaNet = deferredNet - baseNet;

        // Compute the baseline (no-deferral) portfolio balance at NI start age.
        // We can't use summary.milestones because those already reflect the current
        // deferral setting (NI startAge pushed forward), creating a circular dependency.
        // Instead, build a separate no-deferral summary to get the true baseline balance.
        const noDeferralSources = incomeSources.map(s =>
            s.type === 'nationalInsurance'
                ? { ...s, amount: niGross, startAge: niStartAge, niDeferralYears: 0 }
                : s
        );
        const noDeferralSummary = calculateRetirementIncomeSummary({
            capitalIncludesProjectedLumpSums: Boolean(inputs?.includePensionInProjection),
            currentAge: parseFloat(inputs?.currentAge),
            incomeSources: noDeferralSources,
            retirementStartAge,
            retirementEndAge,
            capital: capitalAtRetirement,
            monthlyExpenses,
            capitalReturnRate,
            capitalGainsTaxRate: parseFloat(inputs?.taxRate) || 0,
            parameters: fiscalParameters
                ? { ...fiscalParameters, retirementAge: parseFloat(pensionOfficialRetirementAge) || 67, officialRetirementAge: parseFloat(pensionOfficialRetirementAge) || 67, familyStatus, ignoreIncomeTest: true }
                : { familyStatus, retirementAge: parseFloat(pensionOfficialRetirementAge) || 67, officialRetirementAge: parseFloat(pensionOfficialRetirementAge) || 67, ignoreIncomeTest: true }
        });
        const noDeferralMilestone = noDeferralSummary.milestones.find(m => m.age === niStartAge);
        const balAtNiAge = noDeferralMilestone?.accumulatedCapital ?? capitalAtRetirement;

        // Project the portfolio balance during deferral years.
        // During deferral, the user does NOT receive NI, so they must fund
        // the full expense gap from capital. We simulate: capital grows by
        // return, but the monthly deficit is higher by the missing NI amount.
        const returnRate = pensionInterestRate / 100;
        let projectedBalance = balAtNiAge;
        for (let y = 0; y < deferralYears; y++) {
            projectedBalance = projectedBalance * (1 + returnRate) - baseNet * 12;
        }
        const fundingCost = baseNet * 12 * deferralYears;
        const breakEvenAge = (deltaNet > 0 && deferralYears > 0)
            ? niStartAge + deferralYears + Math.ceil(fundingCost / deltaNet / 12)
            : null;
        return { niStartAge, niGross, deferredGross, baseNet, deferredNet, deltaNet, balAtNiAge, projectedBalance: Math.max(0, projectedBalance), fundingCost, breakEvenAge };
    }, [deferralYears, incomeSources, capitalAtRetirement, pensionInterestRate, calculateEffectiveNI, retirementStartAge, retirementEndAge, monthlyExpenses, capitalReturnRate, fiscalParameters, familyStatus, pensionOfficialRetirementAge, inputs?.includePensionInProjection, inputs?.currentAge, inputs?.taxRate]);

    // Guard against staying on a hidden tab (e.g., if NI is disabled while on 'deferral' or AI panel clears)
    useEffect(() => {
        if (activeTab === 'deferral' && !deferralCalc) {
            setActiveTab('milestones');
        } else if (activeTab === 'ai' && (!aiPanelVisible || (!aiInsight && !isLoadingAI && !aiError))) {
            setActiveTab('milestones');
        }
    }, [activeTab, deferralCalc, aiPanelVisible, aiInsight, isLoadingAI, aiError]);

    // Close per-row Masleka sync dialog on Escape
    useEffect(() => {
        if (!maslekaApplyTarget) return;
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setMaslekaApplyTarget(null);
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [maslekaApplyTarget]);

    // Track changes
    const [saving, setSaving] = useState(false);
    const [saveFailed, setSaveFailed] = useState(false);
    const savePension = async () => {
        setSaving(true);
        setSaveFailed(false);
        try {
            await onSave(incomeSources, pensionInterestRate, aiInsight, maslekaSummary, {
                officialRetirementAge: pensionOfficialRetirementAge,
                managerInsuranceAge: pensionManagerInsuranceAge,
                form161d: pensionForm161d
            });
        } catch {
            setSaveFailed(true);
        } finally {
            setSaving(false);
        }
    };

    const initialIncomeSources = useMemo(() => getSafeSources(), [getSafeSources]);
    const hasChanges = useMemo(() => {
        const clean = (sources) => sources.map(s => {
            const { calculationDetails: _calculationDetails, ...rest } = s;
            return rest;
        });
        const initialRate = inputs.pensionInterestRate !== undefined ? parseFloat(inputs.pensionInterestRate) : 4;
        const initialOfficialAge = inputs.pensionOfficialRetirementAge !== undefined ? parseFloat(inputs.pensionOfficialRetirementAge) : DEFAULT_OFFICIAL_RETIREMENT_AGE;
        const initialManagerAge = inputs.pensionManagerInsuranceAge !== undefined ? parseFloat(inputs.pensionManagerInsuranceAge) : DEFAULT_MANAGER_INSURANCE_AGE;
        const initialForm161d = {
            pastExemptSeverance: parseFloat(inputs.pensionForm161d?.pastExemptSeverance) || 0,
            commutationAmount: parseFloat(inputs.pensionForm161d?.commutationAmount) || 0,
            commutationSource: inputs.pensionForm161d?.commutationSource === 'pension' ? 'pension' : 'provident',
        };
        const sourcesChanged =
            JSON.stringify(clean(incomeSources)) !== JSON.stringify(clean(initialIncomeSources)) ||
            pensionInterestRate !== initialRate ||
            pensionOfficialRetirementAge !== initialOfficialAge ||
            pensionManagerInsuranceAge !== initialManagerAge ||
            pensionForm161d.pastExemptSeverance !== initialForm161d.pastExemptSeverance ||
            pensionForm161d.commutationAmount !== initialForm161d.commutationAmount ||
            pensionForm161d.commutationSource !== initialForm161d.commutationSource;
        const aiChanged = aiInsight !== null && JSON.stringify(aiInsight) !== JSON.stringify(inputs.pensionAIInsight ?? null);
        const maslekaChanged = JSON.stringify(maslekaSummary ?? null) !== JSON.stringify(inputs.pensionMaslekaSummary ?? null);
        return sourcesChanged || aiChanged || maslekaChanged;
    }, [incomeSources, initialIncomeSources, pensionInterestRate, pensionOfficialRetirementAge, pensionManagerInsuranceAge, pensionForm161d, inputs, aiInsight, maslekaSummary]);

    const pensionAIInputs = useMemo(() => {
        const { pensionAIInsight: _omit, ...restInputs } = inputs;
        return { ...restInputs, capitalAtRetirement, monthlyNetIncomeDesired: monthlyExpenses, fiscalParameters };
    }, [inputs, capitalAtRetirement, monthlyExpenses, fiscalParameters]);
    const pensionAICacheKey = useMemo(() => JSON.stringify({
        incomeSources: inputs.pensionIncomeSources,
        summary: summary?.milestones,
        pensionInputs: pensionAIInputs,
        aiProvider,
        aiModel,
        language
    }), [inputs.pensionIncomeSources, summary, pensionAIInputs, aiProvider, aiModel, language]);

    useEffect(() => {
        const analysis = getCachedAIAnalysis?.(pensionAICacheKey) || inputs.pensionAIInsight || null;
        if (!analysis) {
            setAiInsight(null);
            setAiError(null);
            return;
        }
        setAiInsight(analysis);
        setAiError(null);
        setAiPanelVisible(true);
    }, [getCachedAIAnalysis, pensionAICacheKey, inputs.pensionAIInsight]);

    // Clear AI insight when user modifies data — stale insight shouldn't linger
    useEffect(() => {
        const clean = (sources) => sources.map(({ calculationDetails: _cd, ...rest }) => rest);
        const initialRate = inputs.pensionInterestRate !== undefined ? parseFloat(inputs.pensionInterestRate) : 4;
        const dataChanged =
            JSON.stringify(clean(incomeSources)) !== JSON.stringify(clean(initialIncomeSources)) ||
            pensionInterestRate !== initialRate;
        if (dataChanged) {
            setAiInsight(null);
            setAiError(null);
            setAiPanelVisible(false);
            setActiveTab(prev => prev === 'ai' ? 'milestones' : prev);
        }
    // Only re-run when user-editable state changes, not when derived baselines update
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [incomeSources, pensionInterestRate]);

    const runAIAnalysis = useCallback(async () => {
        if (!aiProvider || isLoadingAI) return;
        const cachedAnalysis = getCachedAIAnalysis?.(pensionAICacheKey);
        if (cachedAnalysis) {
            setAiInsight(cachedAnalysis);
            setAiError(null);
            setAiPanelVisible(true);
            setActiveTab('ai');
            return;
        }
        aiAbortRef.current?.abort();
        const controller = new AbortController();
        aiAbortRef.current = controller;
        setAiPanelVisible(true);
        setActiveTab('ai');
        setIsLoadingAI(true);
        setAiError(null);
        setAiInsight(null);
        try {
            const result = await getPensionAIInsights(
                incomeSources, summary, pensionAIInputs,
                aiProvider, aiModel, apiKeyOverride, language,
                { signal: controller.signal }
            );
            setAiInsight(result);
            onCacheAIAnalysis?.(pensionAICacheKey, result);
        } catch (err) {
            if (err.name !== 'AbortError') setAiError(classifyAiError(err));
        } finally {
            setIsLoadingAI(false);
        }
    }, [aiProvider, aiModel, apiKeyOverride, incomeSources, summary, pensionAIInputs, pensionAICacheKey, getCachedAIAnalysis, onCacheAIAnalysis, language, isLoadingAI]);

    return createPortal(
        <>
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4" dir={language === 'he' ? 'rtl' : 'ltr'}>
                {/* Backdrop */}
                <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />

                {/* Modal */}
                <div className={`relative w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl ${isLight ? 'bg-white ring-1 ring-slate-200' : 'ring-1 ring-white/15'}`} style={{ ...dragStyle, overflow: 'hidden' }}>
                    {!isLight && (
                        <>
                            <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                            <div className="absolute inset-0 bg-white/10" />
                        </>
                    )}
                    {/* Header */}
                    <div className={`relative z-10 flex items-center justify-between p-4 border-b cursor-grab active:cursor-grabbing ${isLight ? 'border-slate-200 bg-gradient-to-r from-emerald-50 to-teal-50' : 'border-white/10 bg-gradient-to-r from-emerald-900/30 to-teal-900/30'}`} onMouseDown={onDragMouseDown}>
                        <div className="flex items-center gap-3">
                            <div className={`p-2 rounded-lg ${isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}>
                                <Wallet size={20} />
                            </div>
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className={`text-lg font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                        {t('pensionIncome') || 'הכנסות פנסיוניות'}
                                    </h2>
                                    <button
                                        onClick={() => setShowFiscalModal(true)}
                                        className={`p-1.5 rounded-full transition-colors ${isLight ? 'bg-slate-100 text-slate-500 hover:bg-slate-200' : 'bg-white/5 text-gray-400 hover:bg-white/10'}`}
                                        title={t('fiscalSettings') || 'הגדרות מיסוי'}
                                    >
                                        <Settings size={14} />
                                    </button>
                                    <button
                                        onClick={() => setShowBracketTable(true)}
                                        className={`p-1.5 rounded-full transition-colors ${isLight ? 'bg-slate-100 text-slate-500 hover:bg-slate-200' : 'bg-white/5 text-gray-400 hover:bg-white/10'}`}
                                        title={t('viewTaxBrackets') || 'צפה במדרגות המס'}
                                    >
                                        <Table size={14} />
                                    </button>
                                    {aiProvider && (
                                        <button
                                            onClick={runAIAnalysis}
                                            disabled={isLoadingAI}
                                            className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium transition-colors ${isLoadingAI ? 'opacity-60 cursor-wait' : ''} ${isLight ? 'bg-purple-100 text-purple-700 hover:bg-purple-200' : 'bg-purple-500/20 text-purple-300 hover:bg-purple-500/30'}`}
                                            title={language === 'he' ? 'ניתוח AI' : 'AI Analysis'}
                                        >
                                            {isLoadingAI ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                                            <span>{language === 'he' ? 'ניתוח AI' : 'AI'}</span>
                                        </button>
                                    )}
                                    {/* Interest Rate Input */}
                                    <div className={`relative flex items-center gap-1.5 px-2 py-1 rounded-full ${isLight ? 'bg-amber-50 border border-amber-200' : 'bg-amber-500/10 border border-amber-500/20'}`}
                                        ref={rateTooltipRef}
                                        onMouseEnter={() => setShowRateTooltip(true)}
                                        onMouseLeave={() => setShowRateTooltip(false)}
                                    >
                                        <span className={`text-[10px] ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>{t('pensionInterestRate') || 'ריבית'}</span>
                                        <input
                                            type="range"
                                            value={pensionInterestRate}
                                            onChange={(e) => setPensionInterestRate(parseFloat(e.target.value) || 0)}
                                            className="w-14 h-3 accent-amber-500 cursor-pointer"
                                            min="0"
                                            max="12"
                                            step="0.5"
                                        />
                                        <input
                                            type="number"
                                            value={pensionInterestRate}
                                            onChange={(e) => setPensionInterestRate(parseFloat(e.target.value) || 0)}
                                            className={`w-12 px-1 py-0 rounded text-xs text-center no-spinner bg-transparent ${isLight ? 'text-amber-800' : 'text-amber-300'} font-bold border ${isLight ? 'border-amber-200' : 'border-amber-500/30'}`}
                                            min="0"
                                            max="100"
                                            step="0.5"
                                        />
                                        <span className={`text-[10px] ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>%</span>
                                    </div>
                                    {/* Tooltip via Portal - rendered at body level */}
                                    {showRateTooltip && rateTooltipRef.current && ReactDOM.createPortal(
                                        <div
                                            dir={language === 'he' ? 'rtl' : 'ltr'}
                                            style={{
                                                position: 'fixed',
                                                zIndex: 99999,
                                                top: rateTooltipRef.current.getBoundingClientRect().bottom + 6,
                                                [language === 'he' ? 'right' : 'left']: language === 'he'
                                                    ? window.innerWidth - rateTooltipRef.current.getBoundingClientRect().right
                                                    : rateTooltipRef.current.getBoundingClientRect().left,
                                                width: 224,
                                                padding: '10px 12px',
                                                borderRadius: 8,
                                                fontSize: 11,
                                                lineHeight: 1.5,
                                                pointerEvents: 'none',
                                                backgroundColor: isLight ? '#ffffff' : '#111827',
                                                border: `1px solid ${isLight ? '#e2e8f0' : '#374151'}`,
                                                color: isLight ? '#475569' : '#d1d5db',
                                                boxShadow: isLight ? '0 4px 12px rgba(0,0,0,0.15)' : '0 4px 12px rgba(0,0,0,0.5)',
                                                direction: language === 'he' ? 'rtl' : 'ltr',
                                            }}
                                        >
                                            {language === 'he'
                                                ? 'שיעור התשואה השנתית על ההון הצבור בפרישה. משפיע על צמיחת ההון, גיל דלדול ההון, ועל שדה "קצבה מריבית בלבד" בפירוט לפי גיל.'
                                                : 'Annual return rate on accumulated capital in retirement. Affects capital growth, depletion age, and the "Interest-Only Income" field in age milestones.'
                                            }
                                        </div>,
                                        document.body
                                    )}
                                    <div className={`flex items-center gap-1.5 px-2 py-1 rounded-full ${isLight ? 'bg-sky-50 border border-sky-200' : 'bg-sky-500/10 border border-sky-500/20'}`}>
                                        <span className={`text-[10px] ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{language === 'he' ? 'פרישה רשמית' : 'Official age'}</span>
                                        <span className={`inline-flex items-center rounded border overflow-hidden ${isLight ? 'border-sky-200' : 'border-sky-500/30'}`}>
                                            <input
                                                type="number"
                                                value={pensionOfficialRetirementAge}
                                                onChange={(e) => setPensionOfficialRetirementAge(clampPensionAge(e.target.value, DEFAULT_OFFICIAL_RETIREMENT_AGE))}
                                                className={`w-10 px-1 py-0 text-xs text-center no-spinner bg-transparent font-bold border-0 focus:outline-none ${isLight ? 'text-sky-800' : 'text-sky-300'}`}
                                                min="0"
                                                max="120"
                                                step="0.5"
                                            />
                                            <span className={`flex flex-col border-s ${isLight ? 'border-sky-200' : 'border-sky-500/30'}`}>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => adjustPensionAge(setPensionOfficialRetirementAge, DEFAULT_OFFICIAL_RETIREMENT_AGE, 0.5)}
                                                    className={`h-3 w-4 text-[9px] leading-none ${isLight ? 'text-sky-700 hover:bg-sky-100' : 'text-sky-300 hover:bg-white/10'}`}
                                                    aria-label={language === 'he' ? 'הגדל גיל פרישה רשמית' : 'Increase official retirement age'}
                                                >
                                                    ▲
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => adjustPensionAge(setPensionOfficialRetirementAge, DEFAULT_OFFICIAL_RETIREMENT_AGE, -0.5)}
                                                    className={`h-3 w-4 text-[9px] leading-none ${isLight ? 'text-sky-700 hover:bg-sky-100' : 'text-sky-300 hover:bg-white/10'}`}
                                                    aria-label={language === 'he' ? 'הקטן גיל פרישה רשמית' : 'Decrease official retirement age'}
                                                >
                                                    ▼
                                                </button>
                                            </span>
                                        </span>
                                    </div>
                                    <div className={`flex items-center gap-1.5 px-2 py-1 rounded-full ${isLight ? 'bg-fuchsia-50 border border-fuchsia-200' : 'bg-fuchsia-500/10 border border-fuchsia-500/20'}`}>
                                        <span className={`text-[10px] ${isLight ? 'text-fuchsia-700' : 'text-fuchsia-300'}`}>{language === 'he' ? 'ביטוח מנהלים' : 'Managers age'}</span>
                                        <span className={`inline-flex items-center rounded border overflow-hidden ${isLight ? 'border-fuchsia-200' : 'border-fuchsia-500/30'}`}>
                                            <input
                                                type="number"
                                                value={pensionManagerInsuranceAge}
                                                onChange={(e) => setPensionManagerInsuranceAge(clampPensionAge(e.target.value, DEFAULT_MANAGER_INSURANCE_AGE))}
                                                className={`w-10 px-1 py-0 text-xs text-center no-spinner bg-transparent font-bold border-0 focus:outline-none ${isLight ? 'text-fuchsia-800' : 'text-fuchsia-300'}`}
                                                min="0"
                                                max="120"
                                                step="0.5"
                                            />
                                            <span className={`flex flex-col border-s ${isLight ? 'border-fuchsia-200' : 'border-fuchsia-500/30'}`}>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => adjustPensionAge(setPensionManagerInsuranceAge, DEFAULT_MANAGER_INSURANCE_AGE, 0.5)}
                                                    className={`h-3 w-4 text-[9px] leading-none ${isLight ? 'text-fuchsia-700 hover:bg-fuchsia-100' : 'text-fuchsia-300 hover:bg-white/10'}`}
                                                    aria-label={language === 'he' ? 'הגדל גיל ביטוח מנהלים' : 'Increase managers insurance age'}
                                                >
                                                    ▲
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => adjustPensionAge(setPensionManagerInsuranceAge, DEFAULT_MANAGER_INSURANCE_AGE, -0.5)}
                                                    className={`h-3 w-4 text-[9px] leading-none ${isLight ? 'text-fuchsia-700 hover:bg-fuchsia-100' : 'text-fuchsia-300 hover:bg-white/10'}`}
                                                    aria-label={language === 'he' ? 'הקטן גיל ביטוח מנהלים' : 'Decrease managers insurance age'}
                                                >
                                                    ▼
                                                </button>
                                            </span>
                                        </span>
                                    </div>
                                </div>
                                <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {t('pensionIncomeDesc') || 'סיכום הכנסות בפרישה לפי גיל'}
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            {valueViewEnabled && (
                                <ValueViewToggle inputs={inputs} language={language} isLight={isLight} variant="pill" />
                            )}
                            <button
                                onClick={onClose}
                                className={`p-2 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-gray-400'}`}
                            >
                                <X size={20} />
                            </button>
                        </div>
                    </div>

                    {/* Content - Fixed Height Main Container with Flex Layout */}
                    <div className="relative z-10 flex-1 flex flex-col min-h-0 overflow-y-auto custom-scrollbar scrollbar-right p-4 space-y-4">
                        {/* Summary Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className={`p-3 rounded-lg ${isLight ? 'bg-blue-50 border border-blue-100' : 'bg-blue-500/10 border border-blue-500/20'}`}>
                                <div className={`text-xs ${isLight ? 'text-blue-600' : 'text-blue-400'}`}>{t('capitalAtRetirement') || 'הון בסיום התקופה'}</div>
                                <div
                                    data-testid="pension-capital"
                                    className={`text-lg font-bold ${capitalInPurchasingPower ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-blue-700' : 'text-blue-300')}`}
                                    title={capitalInPurchasingPower ? (language === 'he'
                                        ? `בכוח קנייה של היום (הערכה).${Number.isFinite(accountResults?.balanceAtEnd) ? ` בחשבון: ${formatCurrency(accountResults.balanceAtEnd)}` : ''}`
                                        : `In today's purchasing power (estimate).${Number.isFinite(accountResults?.balanceAtEnd) ? ` In the account: ${formatCurrency(accountResults.balanceAtEnd)}` : ''}`) : undefined}
                                >
                                    {formatCurrency(capitalAtRetirement)}
                                </div>
                            </div>
                            <div className={`p-3 rounded-lg ${isLight ? 'bg-emerald-50 border border-emerald-100' : 'bg-emerald-500/10 border border-emerald-500/20'}`}>
                                <div className={`text-xs ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>
                                    {t('totalGrossPension') || 'קצבה ברוטו'}
                                    <span className="text-[10px] opacity-60 ms-1 font-normal">{language === 'he' ? '(ברוטו)' : '(Gross)'}</span>
                                </div>
                                <div className={`text-lg font-bold ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatCurrency(incomeAtPensionAge.totalGross)}</div>
                            </div>
                            <div className={`p-3 rounded-lg ${isLight ? 'bg-purple-50 border border-purple-100' : 'bg-purple-500/10 border border-purple-500/20'}`}>
                                <div className={`text-xs ${isLight ? 'text-purple-600' : 'text-purple-400'}`}>{t('totalNetPension') || 'קצבה נטו'}</div>
                                <div className={`text-lg font-bold ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>{formatCurrency(incomeAtPensionAge.totalNet)}</div>
                            </div>
                            <div className={`p-3 rounded-lg ${isLight ? 'bg-orange-50 border border-orange-100' : 'bg-orange-500/10 border border-orange-500/20'}`}>
                                <div className={`text-xs ${isLight ? 'text-orange-600' : 'text-orange-400'}`}>{t('monthlyExpenses') || 'הוצאות חודשיות'}</div>
                                <div className={`text-lg font-bold ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>{formatCurrency(monthlyExpenses)}</div>
                            </div>
                        </div>

                        {/* Toggle: integrate projected net pension + NI into main calculator projection */}
                        {onToggleIncludeInProjection && (
                            <div className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border ${inputs.includePensionInProjection
                                ? (isLight ? 'bg-emerald-50 border-emerald-200' : 'bg-emerald-500/10 border-emerald-500/30')
                                : (isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10')}`}
                            >
                                <div className="min-w-0">
                                    <div className={`text-xs font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                        {language === 'he' ? 'שלב קצבאות פנסיה וביטוח לאומי בתחזית הראשית' : 'Include pension & National Insurance in main projection'}
                                    </div>
                                    <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {language === 'he'
                                            ? 'מפחית אוטומטית את המשיכה הנדרשת מהתיק החל מגיל הזכאות (כולל דליים ומונטה-קרלו).'
                                            : 'Automatically reduces required portfolio withdrawals from eligibility age (including buckets & Monte Carlo).'}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    dir="ltr"
                                    role="switch"
                                    aria-checked={Boolean(inputs.includePensionInProjection)}
                                    onClick={() => onToggleIncludeInProjection(!inputs.includePensionInProjection)}
                                    className={`relative w-10 h-5 rounded-full transition-colors shrink-0 ${inputs.includePensionInProjection ? 'bg-emerald-500' : (isLight ? 'bg-slate-300' : 'bg-gray-600')}`}
                                >
                                    <span className={`absolute top-0.5 left-0 w-4 h-4 bg-white rounded-full shadow transition-transform ${inputs.includePensionInProjection ? 'translate-x-5' : 'translate-x-0.5'}`} />
                                </button>
                            </div>
                        )}

                        {/* Section Tabs (Segmented Control) */}
                        <div className={`flex flex-wrap sm:flex-nowrap p-1 gap-1 rounded-xl shrink-0 border ${isLight ? 'bg-slate-200/70 border-slate-200/80' : 'bg-slate-900/50 border-white/10'}`}>
                            <button
                                type="button"
                                onClick={() => setActiveTab('milestones')}
                                className={`flex-1 min-w-[110px] flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs transition-all ${activeTab === 'milestones'
                                    ? (isLight
                                        ? 'bg-white text-blue-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                                        : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                                    : (isLight
                                        ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                        : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                                    }`}
                            >
                                <TrendingUp size={14} className={activeTab === 'milestones' && !isLight ? 'text-blue-400' : ''} />
                                <span className="truncate">{t('incomeByAge') || 'הכנסה לפי גיל'}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setActiveTab('sources')}
                                className={`flex-1 min-w-[110px] flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs transition-all ${activeTab === 'sources'
                                    ? (isLight
                                        ? 'bg-white text-emerald-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                                        : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                                    : (isLight
                                        ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                        : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                                    }`}
                            >
                                <Wallet size={14} className={activeTab === 'sources' && !isLight ? 'text-emerald-400' : ''} />
                                <span className="truncate">{t('incomeSources') || 'מקורות הכנסה'}</span>
                                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none tabular-nums ${activeTab === 'sources'
                                    ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/25 text-emerald-300')
                                    : (isLight ? 'bg-slate-300/70 text-slate-700' : 'bg-white/10 text-slate-300')
                                    }`}>
                                    {incomeSources.length}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setActiveTab('masleka')}
                                className={`flex-1 min-w-[95px] flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs transition-all ${activeTab === 'masleka'
                                    ? (isLight
                                        ? 'bg-white text-cyan-700 font-semibold shadow-sm ring-1 ring-slate-200/80'
                                        : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                                    : (isLight
                                        ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                        : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                                    }`}
                            >
                                <BarChart3 size={14} className={activeTab === 'masleka' && !isLight ? 'text-cyan-400' : ''} />
                                <span className="truncate">{language === 'he' ? 'מסלקה' : 'Masleka'}</span>
                                {maslekaDisplaySummary && (
                                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none tabular-nums ${activeTab === 'masleka'
                                        ? (isLight ? 'bg-cyan-100 text-cyan-700' : 'bg-cyan-500/25 text-cyan-300')
                                        : (isLight ? 'bg-slate-300/70 text-slate-700' : 'bg-white/10 text-slate-300')
                                        }`}>
                                        {maslekaDisplaySummary.total.productCount}
                                    </span>
                                )}
                            </button>

                            {deferralCalc && (
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('deferral')}
                                    className={`flex-1 min-w-[115px] flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs transition-all ${activeTab === 'deferral'
                                        ? (isLight
                                            ? 'bg-white text-blue-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                                        : (isLight
                                            ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                            : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                                        }`}
                                >
                                    <Clock size={14} className={activeTab === 'deferral' && !isLight ? 'text-blue-400' : ''} />
                                    <span className="truncate">{language === 'he' ? 'דחיית ביטוח לאומי' : 'NI Deferral'}</span>
                                    {deferralYears > 0 && (
                                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none tabular-nums ${activeTab === 'deferral'
                                            ? (isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/25 text-blue-300')
                                            : (isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300')
                                            }`}>
                                            +{deferralYears}
                                        </span>
                                    )}
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={() => setActiveTab('form161d')}
                                className={`flex-1 min-w-[100px] flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs transition-all ${activeTab === 'form161d'
                                    ? (isLight
                                        ? 'bg-white text-indigo-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                                        : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                                    : (isLight
                                        ? 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                        : 'font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5')
                                    }`}
                            >
                                <Scale size={14} className={activeTab === 'form161d' && !isLight ? 'text-indigo-400' : ''} />
                                <span className="truncate">{language === 'he' ? 'קיבוע 161ד' : 'Form 161d'}</span>
                            </button>

                            {aiPanelVisible && (aiInsight || isLoadingAI || aiError) && (
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('ai')}
                                    className={`flex-1 min-w-[95px] flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs transition-all ${activeTab === 'ai'
                                        ? (isLight
                                            ? 'bg-white text-purple-600 font-semibold shadow-sm ring-1 ring-slate-200/80'
                                            : 'bg-white/15 text-white font-semibold shadow-sm ring-1 ring-white/15')
                                        : (isLight
                                            ? 'font-medium text-purple-700/80 hover:text-purple-900 hover:bg-white/60'
                                            : 'font-medium text-purple-300/80 hover:text-purple-200 hover:bg-white/5')
                                        }`}
                                >
                                    {isLoadingAI ? <Loader2 size={14} className="animate-spin text-purple-400" /> : <Sparkles size={14} className={activeTab === 'ai' && !isLight ? 'text-purple-400' : ''} />}
                                    <span className="truncate">{language === 'he' ? 'ניתוח AI' : 'AI Analysis'}</span>
                                </button>
                            )}
                        </div>

                        {/* Masleka Upload Summary */}
                        {activeTab === 'masleka' && (
                            <MaslekaPanel
                                setMaslekaAsOfDate={setMaslekaAsOfDate} setMaslekaSummary={setMaslekaSummary}
                                setMaslekaError={setMaslekaError} maslekaAsOfDate={maslekaAsOfDate}
                                setActiveTab={setActiveTab} language={language} maslekaSummary={maslekaSummary}
                                inputs={inputs} effectiveOfficialRetirementAge={effectiveOfficialRetirementAge}
                                effectiveManagerInsuranceAge={effectiveManagerInsuranceAge}
                                maslekaTargetYears={maslekaTargetYears} isLight={isLight}
                                maslekaDisplaySummary={maslekaDisplaySummary} maslekaError={maslekaError}
                                setMaslekaProjectionYears={setMaslekaProjectionYears}
                                maslekaProjectionYears={maslekaProjectionYears}
                                maslekaOpenCategory={maslekaOpenCategory}
                                setMaslekaOpenCategory={setMaslekaOpenCategory}
                                maslekaOfficialYears={maslekaOfficialYears}
                                pensionInterestRate={pensionInterestRate} filters={{
                                    maslekaProductRateFilter, maslekaProductTypeFilter, maslekaCompanyFilter,
                                    maslekaStatusFilter, setMaslekaProductTypeFilter, setMaslekaCompanyFilter,
                                    setMaslekaProductRateFilter, setMaslekaStatusFilter,
                                }}
                            />
                        )}

                        {/* AI Analysis Panel */}
                        {activeTab === 'ai' && aiPanelVisible && (aiInsight || isLoadingAI || aiError) && (
                            <PensionAnalysisPanel
                                isLight={isLight} language={language} setAiPanelVisible={setAiPanelVisible}
                                setActiveTab={setActiveTab} isLoadingAI={isLoadingAI} aiError={aiError}
                                setAiError={setAiError} aiInsight={aiInsight}
                            />
                        )}

                        {/* Income Sources */}
                        {activeTab === 'sources' && (
                            <IncomeSourcesPanel
                                retirementEndAge={retirementEndAge}
                                setIncomeSourcesTracked={setIncomeSourcesTracked} isLight={isLight} t={t}
                                incomeSources={incomeSources} undoSources={undoSources}
                                canUndoSources={canUndoSources} redoSources={redoSources}
                                canRedoSources={canRedoSources} maslekaSelectableItems={maslekaSelectableItems}
                                setShowMaslekaImportAllConfirm={setShowMaslekaImportAllConfirm}
                                language={language} setSourceStatsSource={setSourceStatsSource}
                                sortedIncomeSources={sortedIncomeSources} inputs={inputs}
                                pensionInterestRate={pensionInterestRate}
                                updateIncomeSource={updateIncomeSource}
                                openMaslekaSyncForSource={openMaslekaSyncForSource}
                                findMatchedMaslekaItem={findMatchedMaslekaItem}
                                maslekaAppliedKey={maslekaAppliedKey}
                                maslekaDisplaySummary={maslekaDisplaySummary} assetEditor={assetEditor}
                            />
                        )}

                        {sourceStatsSource && (
                            <SourceStatsModal
                                source={sourceStatsSource}
                                sources={sortedIncomeSources}
                                currentAge={inputs.currentAge}
                                defaultStartAge={retirementEndAge}
                                defaultReturnRate={pensionInterestRate}
                                language={language}
                                isLight={isLight}
                                onSelectSource={setSourceStatsSource}
                                onClose={() => setSourceStatsSource(null)}
                            />
                        )}

                        {/* NI Deferral Panel */}
                        {activeTab === 'deferral' && deferralCalc && (
                            <DeferralPanel
                                isLight={isLight} language={language} deferralYears={deferralYears}
                                setDeferralYears={setDeferralYears} niSourceSettings={niSourceSettings}
                                niQualifiedDeferralYears={niQualifiedDeferralYears}
                                updateIncomeSource={updateIncomeSource}
                                niHealthInsuranceDeduction={niHealthInsuranceDeduction}
                                formatCurrency={formatCurrency} deferralCalc={deferralCalc}
                            />
                        )}

                        {/* Form 161d Simulator */}
                        {activeTab === 'form161d' && (
                            <PensionExemptionPanel
                                incomeSources={incomeSources}
                                effectiveOfficialRetirementAge={effectiveOfficialRetirementAge}
                                fiscalParameters={fiscalParameters} familyStatus={familyStatus}
                                retirementEndAge={retirementEndAge} inputs={inputs}
                                pensionForm161d={pensionForm161d} setPensionForm161d={setPensionForm161d}
                                isLight={isLight} language={language}
                            />
                        )}

                        {/* Age Milestones */}
                        {activeTab === 'milestones' && (
                            <PensionMilestones
                                pensionOfficialRetirementAge={pensionOfficialRetirementAge}
                                fiscalParameters={fiscalParameters} pensionForm161d={pensionForm161d}
                                inputs={inputs} retirementEndAge={retirementEndAge}
                                incomeSources={incomeSources} retirementStartAge={retirementStartAge}
                                capitalAtRetirement={capitalAtRetirement} monthlyExpenses={monthlyExpenses}
                                capitalReturnRate={capitalReturnRate} familyStatus={familyStatus}
                                pensionInterestRate={pensionInterestRate} isLight={isLight} t={t}
                                language={language} setPensionForm161d={setPensionForm161d}
                                formatCurrency={formatCurrency} summary={summary}
                            />
                        )}
                    </div>

                    {/* Footer */}
                    {saveFailed && (
                        <div role="alert" className="px-4 py-2 text-sm bg-red-50 text-red-800">
                            {language === 'he'
                                ? 'נתוני הפנסיה לא נשמרו. השינויים עדיין בחלון הזה. לחצו שוב על ״שמור״ כדי לנסות מחדש.'
                                : 'Pension data could not be saved. Your edits are still here. Select Save to retry.'}
                        </div>
                    )}
                    <div className={`relative z-10 flex justify-end gap-3 p-4 border-t ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-black/20'}`}>
                        <button
                            onClick={onClose}
                            className={`px-4 py-2 rounded-lg font-medium transition-colors ${isLight ? 'bg-slate-200 text-slate-700 hover:bg-slate-300' : 'bg-white/10 text-white hover:bg-white/20'}`}
                        >
                            {t('close') || 'סגור'}
                        </button>
                        {onSave && (
                            <button
                                onClick={savePension}
                                disabled={!hasChanges || saving}
                                aria-busy={saving}
                                className={`px-4 py-2 rounded-lg font-medium transition-all flex items-center gap-2 relative
                                ${hasChanges
                                        ? (isLight ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-md transform hover:-translate-y-0.5' : 'bg-blue-600 text-white hover:bg-blue-700 shadow-lg shadow-blue-500/20')
                                        : (isLight ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-white/5 text-gray-500 cursor-not-allowed')
                                    }`}
                            >
                                <Check size={16} className={hasChanges ? "animate-pulse" : ""} />
                                {saving ? (language === 'he' ? 'שומר…' : 'Saving…') : t('save')}
                                {hasChanges && <span className="absolute top-0 right-0 -mt-1 -mr-1 w-2.5 h-2.5 bg-red-500 rounded-full animate-ping"></span>}
                                {hasChanges && <span className="absolute top-0 right-0 -mt-1 -mr-1 w-2.5 h-2.5 bg-red-500 rounded-full border-2 border-white"></span>}
                            </button>
                        )}
                    </div>
                </div>

                <FiscalUpdateModal
                    isOpen={showFiscalModal}
                    onClose={() => setShowFiscalModal(false)}
                    onSave={onUpdateFiscalData}
                    currentParameters={fiscalParameters}
                    currentFamilyStatus={familyStatus}
                    t={t}
                    language={language}
                    aiProvider={aiProvider}
                    aiModel={aiModel}
                    apiKeyOverride={apiKeyOverride}
                    geminiApiKey={geminiApiKey}
                />

                {/* Confirm Import All from Masleka */}
                <ConfirmDialog
                    isOpen={showMaslekaImportAllConfirm}
                    title={language === 'he' ? 'עדכון כל מקורות ההכנסה מהמסלקה' : 'Import all income sources from Masleka'}
                    message={language === 'he'
                        ? `פעולה זו תחליף את מקורות ההכנסה הקיימים (למעט ביטוח לאומי) ב-${maslekaDisplaySummary?.categories?.filter(c => (c.currentBalance || 0) > 0).length || 0} קטגוריות מקובץ המסלקה. ניתן לבטל באמצעות Ctrl+Z בטאב מקורות ההכנסה.`
                        : `This will replace existing income sources (except National Insurance) with ${maslekaDisplaySummary?.categories?.filter(c => (c.currentBalance || 0) > 0).length || 0} categories from the Masleka file. You can undo with Ctrl+Z in the Income Sources tab.`}
                    confirmLabel={language === 'he' ? 'אשר ועדכן הכל' : 'Confirm & Update All'}
                    cancelLabel={language === 'he' ? 'ביטול' : 'Cancel'}
                    variant="warning"
                    language={language}
                    onConfirm={handleImportAllFromMasleka}
                    onCancel={() => setShowMaslekaImportAllConfirm(false)}
                />

                {/* Per-Row Masleka Sync Dialog (from Income Sources row) */}
                {maslekaApplyTarget && (
                    <MaslekaSyncDialog
                        maslekaSelectableItems={maslekaSelectableItems} maslekaApplyTarget={maslekaApplyTarget}
                        setMaslekaApplyTarget={setMaslekaApplyTarget} language={language} isLight={isLight}
                        confirmMaslekaApplySingle={confirmMaslekaApplySingle}
                    />
                )}

                {/* Bracket Overlay Viewer */}
                {showBracketTable && (
                    <PensionBrackets
                        pensionOfficialRetirementAge={pensionOfficialRetirementAge} inputs={inputs}
                        fiscalParameters={fiscalParameters} familyStatus={familyStatus}
                        setShowBracketTable={setShowBracketTable} isLight={isLight} language={language}
                        formatCurrency={formatCurrency}
                    />
                )}
            </div>
        </>,
        document.body
    );
}

export default PensionIncomeModal;
