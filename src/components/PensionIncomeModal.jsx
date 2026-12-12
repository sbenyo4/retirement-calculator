import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import ReactDOM, { createPortal } from 'react-dom';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useTheme } from '../contexts/ThemeContext';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import { X, Wallet, Plus, Check, TrendingUp, Shield, ChevronDown, Info, Settings, Table, Sparkles, Loader2, AlertCircle, WifiOff, KeyRound, CreditCard, FileX, Clock, Upload, ArrowDownToLine, BarChart3, Undo2, Redo2, Scale } from 'lucide-react';
import { getPensionAIInsights, classifyAiError } from '../utils/ai-insights';
import { parseMaslekaWorkbook } from '../utils/maslekaParser';
import { calculateNationalInsurance, getNationalInsuranceSourceParameters, calculateIncomeAtAge, calculateRetirementIncomeSummary, createDefaultIncomeSources, projectCurrentPensionSource, PENSION_TAX_BRACKETS, resolveContributionYears } from '../utils/pensionCalculator';
import { FiscalUpdateModal } from './FiscalUpdateModal';
import { ValueViewToggle } from './common/ValueViewToggle';
import { CustomSelect } from './common/CustomSelect';
import { ConfirmDialog } from './common/ConfirmDialog';
import { LocalizedDateInput } from './common/LocalizedDateInput';
import { MaslekaFeeAnalyzerCard } from './pension/MaslekaFeeAnalyzerCard';
import { Form161dSimulator } from './pension/Form161dSimulator';
import { formatDisplayDate } from '../utils/dateUtils';
import { getCurrentAssetLabel, getTodayDateString, getCurrentAssetEditKey, buildCalculatedSourceDraft, formatPercentValue, formatYearsValue } from './pension/pensionSourceUtils';
import { formatMaslekaCurrency, MASLEKA_RATE_OPTIONS, DEFAULT_OFFICIAL_RETIREMENT_AGE, DEFAULT_MANAGER_INSURANCE_AGE, getMaslekaCompanyFilterOption, projectMaslekaProductAtCustomRate, getMaslekaDisplaySummaryByTargetAges } from './pension/maslekaDisplayUtils';
import { IncomeSourceRow } from './pension/IncomeSourceRow';
import { CurrentAssetForm } from './pension/CurrentAssetForm';
import { SourceStatsModal } from './pension/SourceStatsModal';
import { MilestoneSummary } from './pension/MilestoneSummary';
import { CompanyLogo } from './pension/CompanyLogo';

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
    const maslekaFileInputRef = useRef(null);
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

    const updateMaslekaAsOfDate = (value) => {
        setMaslekaAsOfDate(value);
        setMaslekaSummary(prev => prev
            ? { ...prev, asOfDate: value || prev.fileDataDates?.[0] || '', manualAsOfDate: value }
            : prev);
    };

    const handleMaslekaFileChange = async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;

        try {
            setMaslekaError(null);
            const arrayBuffer = await file.arrayBuffer();
            const parsed = await parseMaslekaWorkbook(arrayBuffer, maslekaAsOfDate);
            setMaslekaSummary({ ...parsed, fileName: file.name });
            setActiveTab('masleka');
        } catch (err) {
            setMaslekaSummary(null);
            setMaslekaError(err?.message || (language === 'he' ? 'לא ניתן לקרוא את קובץ המסלקה' : 'Could not read Masleka file'));
        } finally {
            event.target.value = '';
        }
    };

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
    const maslekaFullDepositSummary = useMemo(
        () => getMaslekaDisplaySummaryByTargetAges(
            maslekaSummary,
            inputs.currentAge,
            effectiveOfficialRetirementAge,
            effectiveManagerInsuranceAge,
            maslekaTargetYears
        ),
        [maslekaSummary, inputs.currentAge, effectiveOfficialRetirementAge, effectiveManagerInsuranceAge, maslekaTargetYears]
    );
    useEffect(() => {
        setMaslekaProjectionYears(prev => {
            if (prev === null || prev === undefined) return maslekaTargetYears;
            return Math.max(0, Math.min(prev, maslekaTargetYears));
        });
    }, [maslekaTargetYears]);
    const maslekaCompanies = useMemo(() => {
        if (!maslekaDisplaySummary) return [];
        const optionsByValue = new Map();
        maslekaDisplaySummary.products
            .map(product => getMaslekaCompanyFilterOption(product.company, language))
            .filter(option => option.label)
            .forEach(option => {
                if (!optionsByValue.has(option.value)) optionsByValue.set(option.value, option);
            });
        return [...optionsByValue.values()].sort((a, b) => a.label.localeCompare(b.label, language === 'he' ? 'he' : 'en'));
    }, [maslekaDisplaySummary, language]);
    const filteredMaslekaProducts = useMemo(() => {
        if (!maslekaDisplaySummary) return [];
        const categoryOrder = Object.fromEntries(maslekaDisplaySummary.categories.map((c, i) => [c.key, i]));
        const customRate = maslekaProductRateFilter === 'masleka' ? null : Number(maslekaProductRateFilter);
        return maslekaDisplaySummary.products
            .filter(product => {
                if (maslekaProductTypeFilter !== 'all' && product.categoryKey !== maslekaProductTypeFilter) return false;
                if (maslekaCompanyFilter !== 'all' && getMaslekaCompanyFilterOption(product.company, language).value !== maslekaCompanyFilter) return false;
                if (maslekaStatusFilter === 'active' && product.status !== 'פעיל') return false;
                if (maslekaStatusFilter === 'inactive' && product.status === 'פעיל') return false;
                return true;
            })
            .map(product => customRate === null
                ? product
                : projectMaslekaProductAtCustomRate(
                    product,
                    customRate,
                    product.targetYearsToRetirement ?? maslekaDisplaySummary.yearsToRetirement,
                    product.selectedDepositYears ?? maslekaDisplaySummary.selectedDepositYears ?? maslekaDisplaySummary.selectedYearsToRetirement ?? maslekaDisplaySummary.yearsToRetirement
                ))
            .sort((a, b) => (categoryOrder[a.categoryKey] ?? 99) - (categoryOrder[b.categoryKey] ?? 99));
    }, [maslekaDisplaySummary, maslekaProductTypeFilter, maslekaCompanyFilter, maslekaProductRateFilter, maslekaStatusFilter, language]);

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

    // Calculate Form 161d min/max endpoints (0% vs 100% commutation) when viewing Milestones tab
    const milestone161dRange = useMemo(() => {
        if (activeTab !== 'milestones') return null;
        const officialAge = parseFloat(pensionOfficialRetirementAge) || 67;
        const maxMonthlyCap = Number(fiscalParameters?.pensionExemption?.maxMonthly) || 5422;
        const totalBasket = Math.round(maxMonthlyCap * 180);
        const pastSev = Math.max(0, parseFloat(pensionForm161d?.pastExemptSeverance) || 0);
        const basketAfterSev = Math.max(0, totalBasket - Math.round(pastSev * 1.35));
        const commSource = pensionForm161d?.commutationSource === 'pension' ? 'pension' : 'provident';
        // This range compares hypothetical commutation amounts, so start from capital WITHOUT the
        // actual commutation when the main projection already injected it ('pension' source).
        const actualCommInCapital = inputs?.includePensionInProjection && commSource === 'pension' &&
            officialAge <= (parseFloat(retirementEndAge) || 0)
            ? Math.min(Math.max(0, parseFloat(pensionForm161d?.commutationAmount) || 0), basketAfterSev)
            : 0;
        const makeSummary = (commAmt) => calculateRetirementIncomeSummary({
            currentAge: parseFloat(inputs?.currentAge),
            incomeSources,
            retirementStartAge,
            retirementEndAge,
            capital: Math.max(0, capitalAtRetirement - actualCommInCapital),
            monthlyExpenses,
            capitalReturnRate,
            capitalGainsTaxRate: parseFloat(inputs?.taxRate) || 0,
            parameters: fiscalParameters
                ? { ...fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest: true, form161d: { pastExemptSeverance: pastSev, commutationAmount: commAmt, commutationSource: commSource } }
                : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest: true, form161d: { pastExemptSeverance: pastSev, commutationAmount: commAmt, commutationSource: commSource } }
        });
        const minCommSum = makeSummary(0);
        const maxCommSum = makeSummary(basketAfterSev);
        const byAge = new Map();
        const maxByAge = new Map(maxCommSum.milestones.map(m => [m.age, m]));
        const minByAge = new Map(minCommSum.milestones.map(m => [m.age, m]));
        const allAges = new Set([...minByAge.keys(), ...maxByAge.keys()]);
        allAges.forEach((age) => {
            const a = minByAge.get(age);
            const b = maxByAge.get(age);
            if (!a || !b) return;
            const intA = Math.round((a.accumulatedCapital || 0) * (pensionInterestRate / 100) / 12);
            const intB = Math.round((b.accumulatedCapital || 0) * (pensionInterestRate / 100) / 12);
            const combA = (a.income?.totalNet || 0) + intA;
            const combB = (b.income?.totalNet || 0) + intB;
            byAge.set(age, {
                minCap: Math.min(a.accumulatedCapital || 0, b.accumulatedCapital || 0),
                maxCap: Math.max(a.accumulatedCapital || 0, b.accumulatedCapital || 0),
                minGross: Math.min(a.income?.totalGross || 0, b.income?.totalGross || 0),
                maxGross: Math.max(a.income?.totalGross || 0, b.income?.totalGross || 0),
                minNet: Math.min(a.income?.totalNet || 0, b.income?.totalNet || 0),
                maxNet: Math.max(a.income?.totalNet || 0, b.income?.totalNet || 0),
                minInt: Math.min(intA, intB),
                maxInt: Math.max(intA, intB),
                minCombined: Math.min(combA, combB),
                maxCombined: Math.max(combA, combB),
            });
        });
        const pickOfficial = (s) => s.milestones.find(m => m.age >= officialAge) || s.milestones[s.milestones.length - 1];
        const maxPensionMs = pickOfficial(minCommSum);
        const maxCapitalMs = pickOfficial(maxCommSum);
        return {
            officialAge,
            basketAfterSev,
            byAge,
            maxPensionNet: maxPensionMs?.income?.totalNet || 0,
            maxPensionCapital: maxPensionMs?.accumulatedCapital || 0,
            maxCapitalNet: maxCapitalMs?.income?.totalNet || 0,
            maxCapitalAmount: maxCapitalMs?.accumulatedCapital || 0,
        };
    }, [activeTab, incomeSources, retirementStartAge, retirementEndAge, capitalAtRetirement, monthlyExpenses, capitalReturnRate, pensionInterestRate, fiscalParameters, familyStatus, pensionOfficialRetirementAge, pensionForm161d?.pastExemptSeverance, pensionForm161d?.commutationSource, pensionForm161d?.commutationAmount, inputs?.includePensionInProjection, inputs?.currentAge, inputs?.taxRate]);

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

    const createCurrentAssetDraft = (kind = 'pension') => {
        const isPension = kind === 'pension';
        return {
            id: `current_asset_${Date.now()}`,
            type: isPension ? 'pension' : 'capital',
            name: getCurrentAssetLabel(kind, language),
            nameEn: getCurrentAssetLabel(kind, 'en'),
            amount: 0,
            startAge: effectiveOfficialRetirementAge,
            endAge: isPension ? Math.max(effectiveOfficialRetirementAge + 20, 87) : null,
            isTaxable: isPension,
            isLumpSum: !isPension,
            enabled: true,
            isEditable: true,
            autoCalculated: true,
            currentAsset: {
                kind,
                balance: 0,
                coefficient: '',
                targetAnnuity: '',
                returnRate: '',
                asOfDate: getTodayDateString(),
                ageAtDate: inputs.currentAge ?? ''
            }
        };
    };
    const [currentAssetDraft, setCurrentAssetDraft] = useState(null);
    const [currentAssetEditBaseline, setCurrentAssetEditBaseline] = useState(null);
    const [sourceStatsSource, setSourceStatsSource] = useState(null);
    const currentAssetFormRef = useRef(null);
    const shouldScrollToCurrentAssetFormRef = useRef(false);
    const currentAssetPreview = useMemo(() => currentAssetDraft
        ? projectCurrentPensionSource(currentAssetDraft, inputs.currentAge, effectiveOfficialRetirementAge, pensionInterestRate)
        : null,
    [currentAssetDraft, inputs.currentAge, effectiveOfficialRetirementAge, pensionInterestRate]);
    const currentAssetCanSave = useMemo(() => !currentAssetDraft || currentAssetDraft.id.startsWith('current_asset_') ||
        getCurrentAssetEditKey(currentAssetDraft) !== getCurrentAssetEditKey(currentAssetEditBaseline),
    [currentAssetDraft, currentAssetEditBaseline]);
    const openCurrentAssetForm = (kind) => {
        setCurrentAssetEditBaseline(null);
        setCurrentAssetDraft(createCurrentAssetDraft(kind));
    };
    const editCurrentAssetSource = (source) => {
        const draft = buildCalculatedSourceDraft(source, pensionInterestRate, inputs.currentAge);
        shouldScrollToCurrentAssetFormRef.current = true;
        setCurrentAssetEditBaseline(draft);
        setCurrentAssetDraft(draft);
    };
    useEffect(() => {
        if (!currentAssetDraft || !shouldScrollToCurrentAssetFormRef.current) return;

        shouldScrollToCurrentAssetFormRef.current = false;
        requestAnimationFrame(() => {
            currentAssetFormRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
            });
        });
    }, [currentAssetDraft]);
    const addCalculatedCurrentAsset = () => {
        if (!currentAssetPreview?.amount && !currentAssetPreview?.providentAnnuityAmount) return;
        const {
            projectedBalance: _projectedBalance,
            appliedCoefficient: _appliedCoefficient,
            appliedReturnRate: _appliedReturnRate,
            coefficientCalculated: _coefficientCalculated,
            autoCalculated: _autoCalculated,
            ...source
        } = currentAssetPreview;
        const calculatedSource = {
            ...source,
            calculated: true,
            ...(source.type === 'pension' && currentAssetPreview.appliedCoefficient
                ? { pensionCoefficient: currentAssetPreview.appliedCoefficient }
                : {}),
            id: source.id.startsWith('current_asset_') ? `income_${Date.now()}` : source.id
        };
        setIncomeSourcesTracked(prev => source.id.startsWith('current_asset_')
            ? [...prev, calculatedSource]
            : prev.map(existing => existing.id === source.id ? calculatedSource : existing));
        setCurrentAssetDraft(null);
        setCurrentAssetEditBaseline(null);
    };

    // Update income source
    const updateIncomeSource = (id, updates) => {
        setIncomeSourcesTracked(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s));
    };

    // Delete income source
    const deleteIncomeSource = (id) => {
        setIncomeSourcesTracked(prev => prev.filter(s => s.id !== id));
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

    // NI calculation for summary display (at official retirement age, using inputs.contributionYears)
    const niCalc = useMemo(() => {
        const officialAge = parseFloat(pensionOfficialRetirementAge) || 67;
        const contribYears = resolveContributionYears(inputs.contributionYears);
        return calculateNationalInsurance(officialAge, contribYears, { ...(fiscalParameters || {}), officialRetirementAge: officialAge }, familyStatus, 0);
    }, [fiscalParameters, familyStatus, inputs.contributionYears, pensionOfficialRetirementAge]);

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
    const pensionAICardClass = isLight
        ? 'bg-white border-slate-300 shadow-md'
        : 'bg-white/5 border-white/10';
    const pensionAISectionClass = isLight
        ? 'bg-white border-slate-200'
        : 'bg-white/5 border-white/10';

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
                        <div className={`rounded-xl border ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
                            <div
                                className={`flex flex-wrap items-center justify-between gap-3 p-3 ${(maslekaDisplaySummary || maslekaError) ? (isLight ? 'border-b border-slate-200' : 'border-b border-white/10') : ''}`}
                            >
                                <div className="flex min-w-0 items-center gap-2">
                                    <div className={`p-1 rounded ${isLight ? 'bg-cyan-100 text-cyan-700' : 'bg-cyan-500/20 text-cyan-300'}`}>
                                        <BarChart3 size={14} />
                                    </div>
                                    <div>
                                        <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                            {language === 'he' ? 'סיכום קובץ מסלקה' : 'Masleka file summary'}
                                        </h3>
                                        <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                            {language === 'he'
                                                ? 'העלאת התמונה המלאה והצגת צבירה/קצבה לפי סוג מוצר'
                                                : 'Upload the full picture file and summarize balances/annuities by product type'}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <label className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {language === 'he' ? 'נכון לתאריך' : 'As of'}
                                    </label>
                                    <LocalizedDateInput
                                        value={maslekaAsOfDate}
                                        onChange={(val) => updateMaslekaAsOfDate(val)}
                                        language={language}
                                        isLight={isLight}
                                        className={`shrink-0 rounded-lg border px-2 py-1 text-xs ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-black/20 border-white/20 text-white'}`}
                                    />
                                    <input
                                        ref={maslekaFileInputRef}
                                        type="file"
                                        accept=".xls,.xlsx,.csv"
                                        onChange={handleMaslekaFileChange}
                                        className="hidden"
                                    />
                                    <button
                                        onClick={() => maslekaFileInputRef.current?.click()}
                                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${isLight ? 'bg-cyan-600 text-white hover:bg-cyan-700' : 'bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30'}`}
                                    >
                                        <Upload size={14} />
                                        {language === 'he' ? 'העלה קובץ' : 'Upload'}
                                    </button>
                                </div>
                            </div>

                            {maslekaError && (
                                <div className={`m-3 rounded-lg border px-3 py-2 text-xs ${isLight ? 'bg-red-50 border-red-200 text-red-700' : 'bg-red-500/10 border-red-500/30 text-red-300'}`}>
                                    {maslekaError}
                                </div>
                            )}

                            {!maslekaDisplaySummary && !maslekaError && (
                                <div className={`p-8 text-center text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {language === 'he'
                                        ? 'לא הועלה עדיין קובץ מסלקה. לחץ על "העלה קובץ" למעלה כדי לטעון קובץ אקסל או CSV מהמסלקה הפנסיונית.'
                                        : 'No Masleka file uploaded yet. Click "Upload" above to load an Excel or CSV file.'}
                                </div>
                            )}

                            {maslekaDisplaySummary && (
                                    <div className="p-3 space-y-3">
                                        {/* Meta info row */}
                                        <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'קובץ' : 'File'}</div>
                                                <div className="font-semibold truncate">{maslekaDisplaySummary.fileName}</div>
                                            </div>
                                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'נכונות' : 'As of'}</div>
                                                <div className="font-semibold" dir="ltr">{maslekaDisplaySummary.asOfDate ? formatDisplayDate(maslekaDisplaySummary.asOfDate, language) : '—'}</div>
                                            </div>
                                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'מוצרים' : 'Products'}</div>
                                                <div className="font-semibold">
                                                    {maslekaDisplaySummary.total.productCount}
                                                    {maslekaDisplaySummary.total.activeProductCount < maslekaDisplaySummary.total.productCount && (
                                                        <span className={`ms-1 font-normal text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                                            ({maslekaDisplaySummary.total.activeProductCount} {language === 'he' ? 'פעילים' : 'active'})
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                                                <div className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'הפקדות חודשיות' : 'Monthly deposits'}</div>
                                                <div className="font-semibold">{formatMaslekaCurrency(maslekaDisplaySummary.total.monthlyDeposits, language)}</div>
                                            </div>
                                        </div>

                                        {/* Grand total summary card */}
                                        <div className={`rounded-xl border overflow-hidden ${isLight ? 'border-indigo-200' : 'border-indigo-500/30'}`}>
                                            {/* Header row: title + key balances */}
                                            <div className={`flex items-center justify-between gap-4 px-4 py-2.5 ${isLight ? 'bg-indigo-50 border-b border-indigo-100' : 'bg-indigo-500/10 border-b border-indigo-500/20'}`}>
                                                <span className={`text-sm font-bold ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                                    {language === 'he' ? 'סיכום כולל' : 'Grand total'}
                                                </span>
                                                <span className="flex flex-wrap justify-end items-baseline gap-x-4 gap-y-1 tabular-nums">
                                                    <span className="flex items-baseline gap-1.5">
                                                        <span className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'נוכחי' : 'Current'}</span>
                                                        <span className={`text-base font-bold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.currentBalance, language)}</span>
                                                    </span>
                                                    <span className="flex items-baseline gap-1.5">
                                                        <span className={`text-[10px] ${isLight ? 'text-sky-600' : 'text-sky-300'}`}>{language === 'he' ? 'ללא הפקדות' : 'No dep'}</span>
                                                        <span className={`text-base font-bold ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedNoContribBalance, language)}</span>
                                                    </span>
                                                    <span className="flex items-baseline gap-1.5">
                                                        <span className={`text-[10px] ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>{language === 'he' ? 'עם הפקדות' : 'With dep'}</span>
                                                        <span className={`text-base font-bold ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedWithContribBalance, language)}</span>
                                                    </span>
                                                </span>
                                            </div>
                                            {/* Two-column: no-dep | with-dep */}
                                            <div className={`flex gap-2 p-2 ${isLight ? 'bg-white' : 'bg-indigo-500/5'}`}>
                                                {/* No deposits */}
                                                <div className={`flex-1 rounded-lg px-3 py-2.5 space-y-1.5 ${isLight ? 'bg-sky-50 border border-sky-100' : 'bg-sky-500/10 border border-sky-500/20'}`}>
                                                    <div className="flex items-center justify-between gap-1">
                                                        <div className={`text-[10px] font-semibold uppercase tracking-wide ${isLight ? 'text-sky-500' : 'text-sky-400'}`}>{language === 'he' ? 'ללא הפקדות' : 'No deposits'}</div>
                                                        {maslekaDisplaySummary.asOfDate && <div className={`text-[9px] tabular-nums ${isLight ? 'text-slate-400' : 'text-gray-500'}`} dir="ltr">{formatDisplayDate(maslekaDisplaySummary.asOfDate, language)}</div>}
                                                    </div>
                                                    {maslekaDisplaySummary.total.projectedNoContribAnnuity > 0 ? (
                                                        <div>
                                                            <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</div>
                                                            <div className="flex flex-wrap items-baseline gap-2 tabular-nums leading-tight">
                                                                <span className={`text-2xl font-bold ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedNoContribAnnuity, language)}</span>
                                                                {maslekaFullDepositSummary?.total.projectedWithContribAnnuity > 0 && (
                                                                    <span className={`text-sm font-bold ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                                                                        {formatMaslekaCurrency(maslekaFullDepositSummary.total.projectedWithContribAnnuity, language)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    ) : null}
                                                    <div className={`flex items-center gap-3 tabular-nums text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                        <span>{language === 'he' ? 'צבירה' : 'Balance'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedNoContribBalance, language)}</span></span>
                                                        {maslekaDisplaySummary.total.impliedNoDepositRate !== null && (
                                                            <span>{language === 'he' ? 'ריבית' : 'Rate'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(maslekaDisplaySummary.total.impliedNoDepositRate)}</span></span>
                                                        )}
                                                    </div>
                                                </div>
                                                {/* With deposits */}
                                                <div className={`relative flex-1 rounded-lg px-3 py-2.5 space-y-1.5 ${isLight ? 'bg-emerald-50 border border-emerald-100' : 'bg-emerald-500/10 border border-emerald-500/20'}`}>
                                                    <div className={`absolute left-2 top-2 z-10 flex items-center gap-1 rounded-md px-1.5 py-0.5 ${isLight ? 'bg-white/80 border border-emerald-100 text-slate-600' : 'bg-black/15 border border-emerald-500/20 text-gray-300'}`}>
                                                        <button
                                                            type="button"
                                                            onClick={() => setMaslekaProjectionYears(prev => Math.max(0, (prev ?? maslekaTargetYears) - 1))}
                                                            className={`h-5 w-5 rounded text-xs font-bold leading-none ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-gray-200'}`}
                                                            title={language === 'he' ? 'פחות שנת הפקדה' : 'Fewer deposit years'}
                                                        >
                                                            -
                                                        </button>
                                                        <input
                                                            type="range"
                                                            min="0"
                                                            max={maslekaTargetYears}
                                                            step="1"
                                                            value={Math.min(maslekaProjectionYears ?? maslekaTargetYears, maslekaTargetYears)}
                                                            onChange={(e) => setMaslekaProjectionYears(parseInt(e.target.value, 10) || 0)}
                                                            className="w-16 accent-emerald-500"
                                                            aria-label={language === 'he' ? 'שנות הפקדה נוספות במסלקה' : 'Additional Masleka deposit years'}
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => setMaslekaProjectionYears(prev => Math.min(maslekaTargetYears, (prev ?? maslekaTargetYears) + 1))}
                                                            className={`h-5 w-5 rounded text-xs font-bold leading-none ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-gray-200'}`}
                                                            title={language === 'he' ? 'עוד שנת הפקדה' : 'More deposit years'}
                                                        >
                                                            +
                                                        </button>
                                                        <span className="w-12 text-center text-[10px] font-semibold tabular-nums">
                                                            {language === 'he'
                                                                ? `${formatYearsValue(Math.min(maslekaProjectionYears ?? maslekaTargetYears, maslekaTargetYears))} שנים`
                                                                : `${formatYearsValue(Math.min(maslekaProjectionYears ?? maslekaTargetYears, maslekaTargetYears))}y`}
                                                        </span>
                                                    </div>
                                                    <div className={`text-[10px] font-semibold uppercase tracking-wide ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>{language === 'he' ? 'עם הפקדות' : 'With deposits'}</div>
                                                    {maslekaDisplaySummary.total.projectedWithContribAnnuity > 0 ? (
                                                        <div>
                                                            <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</div>
                                                            <div className={`text-2xl font-bold tabular-nums leading-tight ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedWithContribAnnuity, language)}</div>
                                                        </div>
                                                    ) : null}
                                                    <div className={`flex items-center gap-3 tabular-nums text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                        <span>{language === 'he' ? 'צבירה' : 'Balance'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatMaslekaCurrency(maslekaDisplaySummary.total.projectedWithContribBalance, language)}</span></span>
                                                        {maslekaDisplaySummary.total.impliedWithDepositRate !== null && maslekaDisplaySummary.total.monthlyDeposits > 0 && (
                                                            <span>{language === 'he' ? 'ריבית' : 'Rate'}: <span className={`font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(maslekaDisplaySummary.total.impliedWithDepositRate)}</span></span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Category breakdown — accordion, one open at a time */}
                                        <div className="space-y-1.5">
                                            {maslekaDisplaySummary.categories.map(category => {
                                                const isOpen = maslekaOpenCategory === category.key;
                                                return (
                                                    <div key={category.key} className={`rounded-lg border overflow-hidden ${isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-white/5'}`}>
                                                        {/* Clickable header — always visible */}
                                                        <button
                                                            type="button"
                                                            onClick={() => setMaslekaOpenCategory(isOpen ? null : category.key)}
                                                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-start transition-colors ${isOpen ? (isLight ? 'border-b border-slate-100 bg-slate-50' : 'border-b border-white/10 bg-white/5') : ''} ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}
                                                        >
                                                            <div className="flex items-center gap-2 min-w-0">
                                                                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: category.color }} />
                                                                <span className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                                                    {language === 'he' ? category.labelHe : category.labelEn}
                                                                </span>
                                                                <span className={`text-[10px] shrink-0 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                    {category.productCount} {language === 'he' ? 'מוצרים' : 'products'}
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center gap-2 shrink-0">
                                                                {[...new Set(category.products.map(p => p.company))].slice(0, 4).map((company, i) => (
                                                                    <CompanyLogo key={company} company={company} className={`w-6 h-6 ${i > 0 ? '-ms-1' : ''}`} />
                                                                ))}
                                                                {category.monthlyDeposits > 0 && (
                                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
                                                                        +{formatMaslekaCurrency(category.monthlyDeposits, language)}/{language === 'he' ? 'חו׳' : 'mo'}
                                                                    </span>
                                                                )}
                                                                <span className={`text-xs font-semibold tabular-nums ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                                    {formatMaslekaCurrency(category.currentBalance, language)}
                                                                </span>
                                                                <ChevronDown size={14} className={`shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''} ${isLight ? 'text-slate-400' : 'text-gray-500'}`} />
                                                            </div>
                                                        </button>

                                                        {/* Expandable body */}
                                                        {isOpen && (
                                                            <>
                                                                {/* 3-column data: current / no-dep / with-dep */}
                                                                <div className={`grid grid-cols-3 text-xs divide-x ${isLight ? 'divide-slate-100' : 'divide-white/10'}`}>
                                                                    <div className="px-3 py-2.5">
                                                                        <div className={`text-[10px] mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'נוכחי' : 'Current'}</div>
                                                                        <div className={`font-bold tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(category.currentBalance, language)}</div>
                                                                    </div>
                                                                    <div className="px-3 py-2.5">
                                                                        <div className={`text-[10px] mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'ללא הפקדות' : 'No deposits'}</div>
                                                                        <div className={`font-bold tabular-nums ${isLight ? 'text-sky-700' : 'text-sky-300'}`}>{formatMaslekaCurrency(category.projectedNoContribBalance, language)}</div>
                                                                        {category.projectedNoContribAnnuity > 0 && (
                                                                            <div className={`text-[10px] mt-0.5 flex items-center gap-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                                <span>{language === 'he' ? 'קצבה' : 'Ann.'}: <span className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(category.projectedNoContribAnnuity, language)}</span></span>
                                                                                {category.projectedNoContribBalance > 0 && <span className={`${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'מקדם' : 'coef.'}: <span className={`font-semibold tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>{Math.round(category.projectedNoContribBalance / category.projectedNoContribAnnuity)}</span></span>}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                    <div className="px-3 py-2.5">
                                                                        <div className={`text-[10px] mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? 'עם הפקדות' : 'With deposits'}</div>
                                                                        <div className="font-bold tabular-nums" style={{ color: category.color }}>{formatMaslekaCurrency(category.projectedWithContribBalance, language)}</div>
                                                                        {category.projectedWithContribAnnuity > 0 && (
                                                                            <div className={`text-[10px] mt-0.5 flex items-center gap-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                                                <span>{language === 'he' ? 'קצבה' : 'Ann.'}: <span className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatMaslekaCurrency(category.projectedWithContribAnnuity, language)}</span></span>
                                                                                {category.projectedWithContribBalance > 0 && <span className={`${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{language === 'he' ? 'מקדם' : 'coef.'}: <span className={`font-semibold tabular-nums ${isLight ? 'text-slate-800' : 'text-white'}`}>{Math.round(category.projectedWithContribBalance / category.projectedWithContribAnnuity)}</span></span>}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {/* Footer: rates & fees */}
                                                                <div className={`px-3 py-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] border-t ${isLight ? 'border-slate-100 bg-slate-50/70 text-slate-500' : 'border-white/10 bg-black/10 text-gray-400'}`}>
                                                                    {category.impliedNoDepositRate !== null && (
                                                                        <span>{language === 'he' ? 'ריבית ללא הפקדות' : 'Rate (no dep.)'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.impliedNoDepositRate)}</span></span>
                                                                    )}
                                                                    {category.impliedWithDepositRate !== null && category.monthlyDeposits > 0 && (
                                                                        <span>{language === 'he' ? 'עם הפקדות' : 'Rate (with dep.)'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.impliedWithDepositRate)}</span></span>
                                                                    )}
                                                                    {category.weightedYearlyReturn !== null && (
                                                                        <span>{language === 'he' ? 'תשואה שנ"נ' : 'YTD'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.weightedYearlyReturn)}</span></span>
                                                                    )}
                                                                    {category.weightedFeesFromBalance !== null && (
                                                                        <span>{language === 'he' ? 'דמי ניהול' : 'Mgmt fee'}: <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{formatPercentValue(category.weightedFeesFromBalance)}</span></span>
                                                                    )}
                                                                </div>
                                                            </>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {/* Product details — expandable, with filters */}
                                        <details className={`rounded-lg border ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/5'}`}>
                                            <summary className={`relative cursor-pointer px-3 py-2 text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                {language === 'he' ? 'פירוט מוצרים' : 'Product details'}
                                                <span className={`ms-2 font-normal ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                                    {(maslekaProductTypeFilter !== 'all' || maslekaCompanyFilter !== 'all' || maslekaProductRateFilter !== 'masleka' || maslekaStatusFilter !== 'all')
                                                        ? `(${filteredMaslekaProducts.length}/${maslekaDisplaySummary.products.length})`
                                                        : `(${maslekaDisplaySummary.products.length})`}
                                                </span>
                                                {filteredMaslekaProducts.length > 0 && (
                                                    <span className="absolute inset-y-0 end-3 flex items-center gap-3 tabular-nums pointer-events-none">
                                                        <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                            {language === 'he' ? 'צבור נוכחי' : 'Current'}:{' '}
                                                            <span className="font-semibold">{formatMaslekaCurrency(filteredMaslekaProducts.reduce((s, p) => s + p.currentBalance, 0), language)}</span>
                                                        </span>
                                                        <span className={`text-[10px] ${isLight ? 'text-sky-600' : 'text-sky-300'}`}>
                                                            {language === 'he' ? 'ללא הפקדות' : 'No dep'}:{' '}
                                                            <span className="font-semibold">{formatMaslekaCurrency(filteredMaslekaProducts.reduce((s, p) => s + p.projectedNoContribBalance, 0), language)}</span>
                                                        </span>
                                                        <span className={`text-[10px] ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>
                                                            {language === 'he' ? 'עם הפקדות' : 'With dep'}:{' '}
                                                            <span className="font-semibold">{formatMaslekaCurrency(filteredMaslekaProducts.reduce((s, p) => s + p.projectedWithContribBalance, 0), language)}</span>
                                                        </span>
                                                    </span>
                                                )}
                                            </summary>
                                            <div className={`flex items-end gap-2 px-3 pt-2 pb-2 text-xs ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                <label className="flex flex-col gap-1 flex-1 min-w-0">
                                                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'סוג' : 'Type'}</span>
                                                    <CustomSelect
                                                        value={maslekaProductTypeFilter}
                                                        onChange={setMaslekaProductTypeFilter}
                                                        options={[
                                                            { value: 'all', label: language === 'he' ? 'הכל' : 'All' },
                                                            ...maslekaDisplaySummary.categories.map(category => ({
                                                                value: category.key,
                                                                label: language === 'he' ? category.labelHe : category.labelEn
                                                            }))
                                                        ]}
                                                    />
                                                </label>
                                                <label className="flex flex-col gap-1 flex-1 min-w-0">
                                                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'חברה' : 'Company'}</span>
                                                    <CustomSelect
                                                        value={maslekaCompanyFilter}
                                                        onChange={setMaslekaCompanyFilter}
                                                        options={[
                                                            { value: 'all', label: language === 'he' ? 'הכל' : 'All' },
                                                            ...maslekaCompanies
                                                        ]}
                                                    />
                                                </label>
                                                <label className="flex flex-col gap-1 w-28 shrink-0">
                                                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'ריבית' : 'Rate'}</span>
                                                    <CustomSelect
                                                        value={maslekaProductRateFilter}
                                                        onChange={setMaslekaProductRateFilter}
                                                        options={[
                                                            { value: 'masleka', label: language === 'he' ? 'מסלקה' : 'Masleka' },
                                                            ...MASLEKA_RATE_OPTIONS.map(rate => ({
                                                                value: rate,
                                                                label: `${rate}%`
                                                            }))
                                                        ]}
                                                    />
                                                </label>
                                                <div className="flex flex-col gap-1 shrink-0">
                                                    <span className={isLight ? 'text-slate-500' : 'text-gray-400'}>{language === 'he' ? 'סטטוס' : 'Status'}</span>
                                                    <div className={`flex gap-1 rounded-lg p-0.5 ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                                                        {[
                                                            { value: 'all', label: language === 'he' ? 'הכל' : 'All' },
                                                            { value: 'active', label: language === 'he' ? 'פעיל' : 'Active' },
                                                            { value: 'inactive', label: language === 'he' ? 'לא פעיל' : 'Inactive' }
                                                        ].map(opt => (
                                                            <button
                                                                key={opt.value}
                                                                type="button"
                                                                onClick={() => setMaslekaStatusFilter(opt.value)}
                                                                className={`px-2.5 py-1 rounded-md text-[10px] font-medium transition-colors ${maslekaStatusFilter === opt.value
                                                                    ? opt.value === 'active'
                                                                        ? 'bg-emerald-500 text-white shadow-sm'
                                                                        : opt.value === 'inactive'
                                                                            ? (isLight ? 'bg-slate-400 text-white shadow-sm' : 'bg-slate-600 text-white shadow-sm')
                                                                            : (isLight ? 'bg-white text-slate-700 shadow-sm' : 'bg-white/20 text-white shadow-sm')
                                                                    : (isLight ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-200')
                                                                }`}
                                                            >
                                                                {opt.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                                {(() => {
                                                    const hasFilter = maslekaProductTypeFilter !== 'all' || maslekaCompanyFilter !== 'all' || maslekaProductRateFilter !== 'masleka' || maslekaStatusFilter !== 'all';
                                                    return (
                                                        <button
                                                            disabled={!hasFilter}
                                                            onClick={() => { setMaslekaProductTypeFilter('all'); setMaslekaCompanyFilter('all'); setMaslekaProductRateFilter('masleka'); setMaslekaStatusFilter('all'); }}
                                                            className={`self-end shrink-0 rounded-lg px-2 py-1.5 text-[10px] font-medium transition-colors ${hasFilter
                                                                ? (isLight ? 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-100' : 'bg-white/10 text-gray-300 hover:bg-white/15')
                                                                : (isLight ? 'border border-slate-200 text-slate-300 cursor-default' : 'border border-white/10 text-gray-600 cursor-default')
                                                            }`}
                                                        >
                                                            {language === 'he' ? 'נקה' : 'Clear'}
                                                        </button>
                                                    );
                                                })()}
                                            </div>
                                            <table className={`w-full text-[10px] table-fixed ${isLight ? 'text-slate-500 bg-slate-100' : 'text-gray-400 bg-black/40'}`}>
                                                <colgroup>
                                                    <col style={{ width: '30%' }} />
                                                    <col style={{ width: '14%' }} />
                                                    <col style={{ width: '12%' }} />
                                                    <col style={{ width: '13%' }} />
                                                    <col style={{ width: '13%' }} />
                                                    <col style={{ width: '11%' }} />
                                                    <col style={{ width: '7%' }} />
                                                </colgroup>
                                                <thead>
                                                    <tr>
                                                        <th className="px-3 py-2 text-start">{language === 'he' ? 'מוצר' : 'Product'}</th>
                                                        <th className="px-3 py-2 text-start">{language === 'he' ? 'סוג' : 'Type'}</th>
                                                        <th className="px-3 py-2 text-end">{language === 'he' ? 'נוכחי' : 'Current'}</th>
                                                        <th className="px-3 py-2 text-end">{language === 'he' ? 'ללא הפקדות' : 'No dep.'}</th>
                                                        <th className="px-3 py-2 text-end">{language === 'he' ? 'עם הפקדות' : 'With dep.'}</th>
                                                        <th className="px-3 py-2 text-end">{language === 'he' ? 'קצבה' : 'Annuity'}</th>
                                                        <th className="px-3 py-2 text-end">{language === 'he' ? 'ריבית' : 'Rate'}</th>
                                                    </tr>
                                                </thead>
                                            </table>
                                            <div className="max-h-64 overflow-auto custom-scrollbar scrollbar-right">
                                                <table className="w-full text-[10px] table-fixed">
                                                    <colgroup>
                                                        <col style={{ width: '30%' }} />
                                                        <col style={{ width: '14%' }} />
                                                        <col style={{ width: '12%' }} />
                                                        <col style={{ width: '13%' }} />
                                                        <col style={{ width: '13%' }} />
                                                        <col style={{ width: '11%' }} />
                                                        <col style={{ width: '7%' }} />
                                                    </colgroup>
                                                    <tbody>
                                                        {filteredMaslekaProducts.map(product => (
                                                            <tr key={product.id} className={`border-t ${isLight ? 'border-slate-200 text-slate-700' : 'border-white/10 text-gray-200'}`}>
                                                                <td className="px-3 py-2">
                                                                    <div className="flex items-center gap-2 min-w-0">
                                                                        <CompanyLogo company={product.company} className="w-6 h-6 shrink-0" />
                                                                        <div className="min-w-0">
                                                                            <div className="flex items-center gap-1.5 min-w-0">
                                                                                <span className="font-medium truncate">{product.productName}</span>
                                                                                <span className={`shrink-0 inline-flex items-center px-1 py-0.5 rounded text-[9px] font-semibold leading-none ${product.status === 'פעיל' ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300') : (isLight ? 'bg-slate-200 text-slate-500' : 'bg-white/10 text-gray-400')}`}>
                                                                                    {product.status === 'פעיל' ? (language === 'he' ? 'פעיל' : 'Active') : (language === 'he' ? 'לא פעיל' : 'Inactive')}
                                                                                </span>
                                                                            </div>
                                                                            <div className={`truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`} title={product.company}>{product.company}</div>
                                                                        </div>
                                                                    </div>
                                                                </td>
                                                                <td className="px-3 py-2">
                                                                    <span className="inline-flex items-center gap-1.5">
                                                                        <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ backgroundColor: maslekaDisplaySummary.categories.find(c => c.key === product.categoryKey)?.color || '#64748B' }} />
                                                                        <span>{maslekaDisplaySummary.categories.find(c => c.key === product.categoryKey)?.[language === 'he' ? 'labelHe' : 'labelEn'] || product.categoryKey}</span>
                                                                    </span>
                                                                </td>
                                                                <td className="px-3 py-2 text-end tabular-nums">{formatMaslekaCurrency(product.currentBalance, language)}</td>
                                                                <td className="px-3 py-2 text-end tabular-nums">{formatMaslekaCurrency(product.projectedNoContribBalance, language)}</td>
                                                                <td className="px-3 py-2 text-end tabular-nums">{formatMaslekaCurrency(product.projectedWithContribBalance, language)}</td>
                                                                <td className="px-3 py-2 text-end">
                                                                    <div className="tabular-nums">{formatMaslekaCurrency(product.projectedNoContribAnnuity, language)}</div>
                                                                    {product.projectedWithContribAnnuity > 0 && product.projectedWithContribAnnuity !== product.projectedNoContribAnnuity && (
                                                                        <div className={`tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatMaslekaCurrency(product.projectedWithContribAnnuity, language)}</div>
                                                                    )}
                                                                </td>
                                                                <td className="px-3 py-2 text-end">
                                                                    <div className="tabular-nums">{formatPercentValue(product.impliedNoDepositRate)}</div>
                                                                    {product.impliedWithDepositRate !== null && product.monthlyDeposits > 0 && product.impliedWithDepositRate !== product.impliedNoDepositRate && (
                                                                        <div className={`tabular-nums ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatPercentValue(product.impliedWithDepositRate)}</div>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        ))}
                                                        {filteredMaslekaProducts.length === 0 && (
                                                            <tr className={`border-t ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-gray-400'}`}>
                                                                <td colSpan={7} className="px-3 py-4 text-center">
                                                                    {language === 'he' ? 'אין מוצרים התואמים לסינון' : 'No products match the filters'}
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </details>

                                        <MaslekaFeeAnalyzerCard
                                            products={maslekaDisplaySummary.products}
                                            yearsToRetirement={maslekaOfficialYears}
                                            depositYears={maslekaProjectionYears}
                                            fallbackReturnRate={pensionInterestRate}
                                            isLight={isLight}
                                            language={language}
                                        />

                                        <p className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                            {language === 'he'
                                                ? 'הקובץ מציג "תשואה מתחילת השנה"; אם קיימת הנחת ריבית פנימית אחרת לתחזית, היא אינה מופיעה כשדה נפרד בקובץ ולכן אינה ניתנת לחילוץ ודאי.'
                                                : 'The file exposes YTD return; if a separate projection interest assumption exists internally, it is not present as a dedicated field and cannot be extracted reliably.'}
                                        </p>
                                    </div>
                            )}
                        </div>
                        )}

                        {/* AI Analysis Panel */}
                        {activeTab === 'ai' && aiPanelVisible && (aiInsight || isLoadingAI || aiError) && (
                            <div className={`rounded-xl border transition-all duration-300 ${pensionAICardClass}`}>
                                <div
                                    className={`flex items-center justify-between gap-3 p-3 ${isLight ? 'border-b border-slate-200' : 'border-b border-white/10'}`}
                                >
                                    <div className="flex min-w-0 items-center gap-2">
                                        <div className={`p-1 rounded ${isLight ? 'bg-purple-100 text-purple-600' : 'bg-purple-500/20 text-purple-400'}`}>
                                            <Sparkles size={14} />
                                        </div>
                                        <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                            {language === 'he' ? 'ניתוח AI' : 'AI Analysis'}
                                        </h3>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                        <button onClick={() => { setAiPanelVisible(false); setActiveTab('milestones'); }} className={`p-1 rounded-full transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-400 hover:text-slate-600' : 'hover:bg-white/10 text-gray-500 hover:text-gray-300'}`} title={language === 'he' ? 'סגור ניתוח' : 'Close analysis'}>
                                            <X size={14} />
                                        </button>
                                    </div>
                                </div>
                                <div className="p-4 space-y-3">
                                        {isLoadingAI && (
                                            <div className="flex items-center gap-2 py-1">
                                                <Loader2 size={16} className="animate-spin text-purple-400" />
                                                <span className={`text-sm ${isLight ? 'text-purple-600' : 'text-purple-300'}`}>{language === 'he' ? 'מנתח נתוני פנסיה...' : 'Analyzing pension data...'}</span>
                                            </div>
                                        )}
                                        {aiError && (() => {
                                            const isHe = language === 'he';
                                            const cfg = {
                                                balance: { Icon: CreditCard,  color: 'amber',  title: isHe ? 'אין קרדיט API'     : 'Insufficient API Credits', body: isHe ? 'יש להוסיף קרדיט לחשבון ספק ה-AI'            : 'Add credits to your AI provider account' },
                                                quota:   { Icon: WifiOff,     color: 'orange', title: isHe ? 'חריגה ממכסת API'   : 'API Quota Exceeded',       body: isHe ? 'הגעת למגבלת הבקשות — נסה שוב בעוד כמה דקות' : 'Rate limit reached — try again in a few minutes' },
                                                auth:    { Icon: KeyRound,    color: 'red',    title: isHe ? 'מפתח API שגוי'     : 'Invalid API Key',          body: isHe ? 'בדוק את מפתח ה-API בהגדרות'                  : 'Check your API key in Settings' },
                                                context: { Icon: FileX,       color: 'purple', title: isHe ? 'הבקשה ארוכה מדי'   : 'Request Too Long',         body: isHe ? 'נסה להסיר מקורות הכנסה'                      : 'Try removing some income sources' },
                                                network: { Icon: WifiOff,     color: 'red',    title: isHe ? 'שגיאת תקשורת'      : 'Network Error',            body: isHe ? 'בדוק את החיבור לאינטרנט'                     : 'Check your internet connection' },
                                                unknown: { Icon: AlertCircle, color: 'red',    title: isHe ? 'שגיאה'             : 'Error',                    body: aiError.raw },
                                            }[aiError.type] || { Icon: AlertCircle, color: 'red', title: 'Error', body: aiError.raw };
                                            return (
                                                <div className={`rounded-lg border px-3 py-2 flex items-start gap-2 bg-${cfg.color}-500/10 border-${cfg.color}-500/30`}>
                                                    <cfg.Icon size={14} className={`mt-0.5 shrink-0 text-${cfg.color}-400`} />
                                                    <div className="min-w-0 flex-1">
                                                        <p className={`text-xs font-semibold text-${cfg.color}-300`}>{cfg.title}</p>
                                                        <p className={`text-[11px] text-${cfg.color}-400 mt-0.5 break-words`}>{cfg.body}</p>
                                                    </div>
                                                    <button onClick={() => setAiError(null)} className={`shrink-0 text-${cfg.color}-500 hover:text-${cfg.color}-300`}><X size={12} /></button>
                                                </div>
                                            );
                                        })()}
                                        {aiInsight && (
                                            <div className="space-y-3 text-sm leading-relaxed" dir={language === 'he' ? 'rtl' : 'ltr'}>
                                        {/* Period Scores */}
                                        {aiInsight.periodScores?.length > 0 && (
                                            <div className={`rounded-xl border-l-4 border-l-purple-500 border p-4 space-y-3 ${pensionAISectionClass}`}>
                                                <p className={`text-base font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'ציון לפי תקופה:' : 'Score by Period:'}</p>
                                                <div className="flex flex-col gap-3">
                                                    {aiInsight.periodScores.map((p, i) => {
                                                        const score = Math.min(100, Math.max(0, Math.round(p.score)));
                                                        const circumference = 2 * Math.PI * 40;
                                                        const offset = circumference - (score / 100) * circumference;
                                                        const ringColor = score >= 80 ? 'text-emerald-500' : score >= 60 ? 'text-amber-500' : 'text-red-500';
                                                        const labelColor = score >= 80 ? (isLight ? 'text-emerald-600' : 'text-emerald-400') : score >= 60 ? (isLight ? 'text-amber-600' : 'text-amber-400') : (isLight ? 'text-red-600' : 'text-red-400');
                                                        return (
                                                            <div key={i} className="flex items-center gap-3" title={p.note}>
                                                                <div className="relative flex-shrink-0">
                                                                    <svg className="w-14 h-14 transform -rotate-90" viewBox="0 0 96 96">
                                                                        <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent" className={isLight ? 'text-gray-200' : 'text-white/10'} />
                                                                        <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent"
                                                                            strokeDasharray={circumference}
                                                                            strokeDashoffset={offset}
                                                                            strokeLinecap="round"
                                                                            className={`${ringColor} transition-all duration-700 ease-out`}
                                                                        />
                                                                    </svg>
                                                                    <div className="absolute inset-0 flex items-center justify-center">
                                                                        <span className={`text-sm font-bold ${isLight ? 'text-slate-700' : 'text-white'}`}>{score}</span>
                                                                    </div>
                                                                </div>
                                                                <div className="min-w-0">
                                                                    <div className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                                        {language === 'he' ? `גיל ${p.fromAge}–${p.toAge ?? '∞'}` : `Age ${p.fromAge}–${p.toAge ?? '∞'}`}
                                                                    </div>
                                                                    {p.label && <div className={`text-xs ${labelColor}`}>{p.label}</div>}
                                                                    {p.note && <div className={`text-xs mt-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{p.note}</div>}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                        {aiInsight.summary && <p className={`rounded-xl border-l-4 border-l-purple-500 border p-4 ${pensionAISectionClass} ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{aiInsight.summary}</p>}
                                        {aiInsight.incomeAnalysis && (
                                            <div className={`rounded-xl border-l-4 border-l-blue-500 border p-4 ${pensionAISectionClass}`}>
                                                <p className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'ניתוח הכנסות:' : 'Income Analysis:'}</p>
                                                <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{aiInsight.incomeAnalysis}</p>
                                            </div>
                                        )}
                                        {aiInsight.taxOptimization && (
                                            <div className={`rounded-xl border-l-4 border-l-emerald-500 border p-4 ${pensionAISectionClass}`}>
                                                <p className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'אופטימיזציית מס:' : 'Tax Optimization:'}</p>
                                                <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{aiInsight.taxOptimization}</p>
                                            </div>
                                        )}
                                        {aiInsight.gaps && (
                                            <div className={`rounded-xl border-l-4 border-l-red-500 border p-4 ${pensionAISectionClass}`}>
                                                <p className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'פערים:' : 'Gaps:'}</p>
                                                <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{aiInsight.gaps}</p>
                                            </div>
                                        )}
                                        {aiInsight.recommendations?.length > 0 && (
                                            <div>
                                                <p className={`text-base font-semibold mb-2 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'המלצות:' : 'Recommendations:'}</p>
                                                <ul className="space-y-2">
                                                    {aiInsight.recommendations.map((r, i) => (
                                                        <li key={i} className={`p-4 rounded-xl border ${pensionAISectionClass}`}>
                                                            <span className={`text-base font-semibold ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>{r.title}</span>
                                                            {r.description && <p className={`mt-0.5 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{r.description}</p>}
                                                            {r.impact && <p className={`mt-0.5 font-medium ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>{r.impact}</p>}
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}
                                        {aiInsight.conclusion && <p className={`italic ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{aiInsight.conclusion}</p>}
                                            </div>
                                        )}
                                    </div>
                            </div>
                        )}

                        {/* Income Sources */}
                        {activeTab === 'sources' && (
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
                                            defaultReturnRate={pensionInterestRate}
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
                            <div className={`rounded-xl border transition-all duration-300 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                                <div
                                    className={`w-full flex items-center justify-between gap-3 p-3 border-b ${isLight ? 'border-slate-200' : 'border-white/10'}`}
                                >
                                    <div className="flex flex-wrap items-center gap-2">
                                        <div className={`p-1 rounded ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-400'}`}>
                                            <Clock size={14} />
                                        </div>
                                        <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                            {language === 'he' ? 'דחיית ביטוח לאומי' : 'NI Deferral Analysis'}
                                        </h3>
                                        {deferralYears > 0 && (
                                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-400'}`}>
                                                {deferralYears === 1 ? (language === 'he' ? 'שנה 1' : '1 year') : (language === 'he' ? `${deferralYears} שנים` : `${deferralYears} years`)}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="p-3 space-y-3" dir={language === 'he' ? 'rtl' : 'ltr'}>
                                        {/* Slider */}
                                        <div className="space-y-1">
                                            <div className="flex items-center justify-between">
                                                <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                    {language === 'he' ? 'שנות דחייה' : 'Deferral years'}
                                                </span>
                                                <span className={`text-sm font-bold ${isLight ? 'text-blue-600' : 'text-blue-400'}`}>
                                                    {deferralYears === 0
                                                        ? (language === 'he' ? 'ללא דחייה' : 'No deferral')
                                                        : (language === 'he' ? `${deferralYears} שנים` : `${deferralYears} years`)}
                                                </span>
                                            </div>
                                            <input
                                                type="range"
                                                min="0"
                                                max="5"
                                                step="1"
                                                value={language === 'he' ? 5 - deferralYears : deferralYears}
                                                onChange={e => setDeferralYears(language === 'he' ? 5 - parseInt(e.target.value) : parseInt(e.target.value))}
                                                className="w-full accent-blue-500"
                                                style={language === 'he' ? { transform: 'scaleX(-1)' } : {}}
                                            />
                                            <div dir="ltr" className={`flex justify-between text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                                {language === 'he'
                                                    ? <><span>5</span><span>4</span><span>3</span><span>2</span><span>1</span><span>0</span></>
                                                    : <><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span></>
                                                }
                                            </div>
                                        </div>

                                        {niSourceSettings?.autoCalculated && (
                                            <div className="grid gap-2 sm:grid-cols-2">
                                                <label className="flex flex-col gap-1 text-xs">
                                                    {language === 'he' ? 'שנות דחייה המזכות בתוספת עקב הכנסה מעבודה' : 'Deferral years qualifying due to earned income'}
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="1"
                                                        className={`rounded border px-2 py-1 ${isLight ? 'border-slate-300 bg-white' : 'border-white/20 bg-slate-900'}`}
                                                        value={niQualifiedDeferralYears ?? ''}
                                                        placeholder="0"
                                                        onChange={e => updateIncomeSource(niSourceSettings.id, { niQualifiedDeferralYears: e.target.value })}
                                                    />
                                                </label>
                                                <label className="flex flex-col gap-1 text-xs">
                                                    {language === 'he' ? 'ניכוי חודשי בפועל לביטוח בריאות (₪)' : 'Actual monthly health insurance deduction (₪)'}
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="1"
                                                        className={`rounded border px-2 py-1 ${isLight ? 'border-slate-300 bg-white' : 'border-white/20 bg-slate-900'}`}
                                                        value={niHealthInsuranceDeduction ?? ''}
                                                        placeholder={language === 'he' ? 'ברירת מחדל לפי הרכב משפחתי' : 'Household default'}
                                                        onChange={e => updateIncomeSource(niSourceSettings.id, { niHealthInsuranceDeduction: e.target.value })}
                                                    />
                                                </label>
                                            </div>
                                        )}

                                        {/* Comparison Table */}
                                        <div className={`rounded-lg overflow-hidden border ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                            <div className={`grid grid-cols-3 text-[10px] font-semibold uppercase tracking-wide px-3 py-2 ${isLight ? 'bg-slate-100 text-slate-500' : 'bg-white/5 text-gray-400'}`}>
                                                <span>{language === 'he' ? 'פרמטר' : 'Parameter'}</span>
                                                <span className="text-center">{language === 'he' ? 'ללא דחייה' : 'No deferral'}</span>
                                                <span className="text-center">{language === 'he' ? 'עם דחייה' : 'With deferral'}</span>
                                            </div>
                                            <div className={`divide-y text-xs ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                                                <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                                    <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'קצבה חודשית (נטו)' : 'Monthly net'}</span>
                                                    <span className={`text-center font-medium ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(Math.round(deferralCalc.baseNet))}</span>
                                                    <span className={`text-center font-medium ${deferralYears > 0 ? (isLight ? 'text-emerald-600' : 'text-emerald-400') : (isLight ? 'text-slate-900' : 'text-white')}`}>
                                                        {formatCurrency(Math.round(deferralCalc.deferredNet))}
                                                        {deferralYears > 0 && deferralCalc.deltaNet > 0 && (
                                                            <span className="text-[10px] ms-1 opacity-70">(+{formatCurrency(Math.round(deferralCalc.deltaNet))})</span>
                                                        )}
                                                    </span>
                                                </div>
                                                <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                                    <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'עלות מימון' : 'Funding cost'}</span>
                                                    <span className={`text-center font-medium ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>—</span>
                                                    <span className={`text-center font-medium ${deferralYears > 0 ? (isLight ? 'text-red-600' : 'text-red-400') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                                        {deferralYears > 0 ? formatCurrency(Math.round(deferralCalc.fundingCost)) : '—'}
                                                    </span>
                                                </div>
                                                <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                                    <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'יתרת תיק בתחילת קצבה' : 'Portfolio at pension start'}</span>
                                                    <span className={`text-center font-medium ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(Math.round(deferralCalc.balAtNiAge))}</span>
                                                    <span className={`text-center font-medium ${isLight ? 'text-indigo-600' : 'text-indigo-400'}`}>
                                                        {deferralYears > 0 ? formatCurrency(Math.round(deferralCalc.projectedBalance)) : '—'}
                                                    </span>
                                                </div>
                                                <div className={`grid grid-cols-3 px-3 py-2 ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'}`}>
                                                    <span className={isLight ? 'text-slate-600' : 'text-gray-400'}>{language === 'he' ? 'גיל החזר השקעה' : 'Break-even age'}</span>
                                                    <span className={`text-center font-medium ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>—</span>
                                                    <span className={`text-center font-bold ${deferralCalc.breakEvenAge ? (isLight ? 'text-amber-600' : 'text-amber-400') : (isLight ? 'text-slate-400' : 'text-gray-500')}`}>
                                                        {deferralYears > 0
                                                            ? (deferralCalc.breakEvenAge ? `${language === 'he' ? 'גיל' : 'Age'} ${deferralCalc.breakEvenAge}` : '—')
                                                            : '—'}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {deferralYears > 0 && deferralCalc.breakEvenAge && (
                                            <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                {language === 'he'
                                                    ? `דחייה כדאית אם תחיה מעבר לגיל ${deferralCalc.breakEvenAge}.`
                                                    : `Deferral pays off if you live past age ${deferralCalc.breakEvenAge}.`}
                                            </p>
                                        )}
                                </div>
                            </div>
                        )}

                        {/* Form 161d Simulator */}
                        {activeTab === 'form161d' && (() => {
                            const annuitySources = incomeSources.filter(s => !s.isLumpSum);
                            const atOfficialAge = calculateIncomeAtAge(
                                annuitySources,
                                effectiveOfficialRetirementAge,
                                fiscalParameters
                                    ? { ...fiscalParameters, retirementAge: effectiveOfficialRetirementAge, officialRetirementAge: effectiveOfficialRetirementAge, familyStatus }
                                    : { familyStatus, retirementAge: effectiveOfficialRetirementAge, officialRetirementAge: effectiveOfficialRetirementAge }
                            );
                            const defaultPayoutYears = retirementEndAge > effectiveOfficialRetirementAge + 10
                                ? Math.round(retirementEndAge - effectiveOfficialRetirementAge)
                                : Math.max(15, Math.round(90 - effectiveOfficialRetirementAge));
                            const rawRetRate = inputs.enableBuckets
                                ? (parseFloat(inputs.bucketSurplusRate) || parseFloat(inputs.annualReturnRate) || 5)
                                : (parseFloat(inputs.annualReturnRate) || 5);
                            const inf = parseFloat(inputs.inflationRate) || 0;
                            const realPortRate = inf !== 0 ? (((1 + rawRetRate / 100) / (1 + inf / 100)) - 1) * 100 : rawRetRate;
                            return (
                                <Form161dSimulator
                                    defaultMonthlyGrossPension={atOfficialAge?.qualifiedPension || 0}
                                    officialRetirementAge={effectiveOfficialRetirementAge}
                                    defaultYearsInRetirement={defaultPayoutYears}
                                    portfolioRealReturnPct={realPortRate}
                                    form161d={pensionForm161d}
                                    onChangeForm161d={setPensionForm161d}
                                    fiscalParameters={fiscalParameters}
                                    familyStatus={familyStatus}
                                    isLight={isLight}
                                    language={language}
                                />
                            );
                        })()}

                        {/* Age Milestones */}
                        {activeTab === 'milestones' && (
                        <div className="space-y-2.5">
                            <div className="flex items-center justify-between">
                                <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                    {t('incomeByAge') || 'הכנסה לפי גיל'}
                                </h3>
                                <div className={`flex items-center gap-1.5 text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                    <Info size={12} />
                                    <span>{t('pensionDisclaimer') || 'הערכה בלבד (2026)'}</span>
                                </div>
                            </div>

                            {/* Live Form 161d Split Bar + Min/Max Endpoints */}
                            {milestone161dRange && milestone161dRange.basketAfterSev > 0 && (
                                <div className={`rounded-xl px-3 py-2.5 border space-y-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.04] border-white/10'}`}>
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                        <div className="flex items-center gap-2">
                                            <span className={`font-bold flex items-center gap-1 ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                                                <Scale size={12} />
                                                {language === 'he' ? `קיבוע 161ד (גיל ${milestone161dRange.officialAge}):` : `Form 161d (age ${milestone161dRange.officialAge}):`}
                                            </span>
                                            <div className={`inline-flex rounded-md p-0.5 border text-[10px] ${isLight ? 'bg-slate-200/70 border-slate-300' : 'bg-black/30 border-white/10'}`}>
                                                <button
                                                    type="button"
                                                    onClick={() => setPensionForm161d(prev => ({ ...prev, commutationSource: 'provident' }))}
                                                    className={`px-1.5 py-0.5 rounded font-medium transition-colors ${pensionForm161d.commutationSource !== 'pension'
                                                        ? (isLight ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'bg-white/15 text-white font-semibold')
                                                        : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                                    title={language === 'he' ? 'היוון מקופת גמל נפרדת (הקצבה ברוטו לא יורדת)' : 'Commutation from separate provident fund'}
                                                >
                                                    {language === 'he' ? 'גמל נפרד' : 'Provident'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setPensionForm161d(prev => ({ ...prev, commutationSource: 'pension' }))}
                                                    className={`px-1.5 py-0.5 rounded font-medium transition-colors ${pensionForm161d.commutationSource === 'pension'
                                                        ? (isLight ? 'bg-white text-amber-800 shadow-sm font-semibold' : 'bg-amber-500/25 text-amber-200 font-semibold')
                                                        : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                                                    title={language === 'he' ? 'היוון מתוך צבירת הפנסיה (מקטין קצבה ברוטו ÷200)' : 'Commutation from pension fund (reduces annuity ÷200)'}
                                                >
                                                    {language === 'he' ? 'מתוך פנסיה' : 'From pension'}
                                                </button>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1">
                                            {[0, 0.25, 0.5, 1].map((frac) => {
                                                const val = Math.round(milestone161dRange.basketAfterSev * frac);
                                                const active = Math.abs((pensionForm161d.commutationAmount || 0) - val) < 5000;
                                                return (
                                                    <button
                                                        key={frac}
                                                        type="button"
                                                        onClick={() => setPensionForm161d(prev => ({ ...prev, commutationAmount: val }))}
                                                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums border transition-colors ${active
                                                            ? (isLight ? 'bg-amber-100 border-amber-400 text-amber-900' : 'bg-amber-500/25 border-amber-400/60 text-amber-200')
                                                            : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/15')}`}
                                                    >
                                                        {Math.round(frac * 100)}%
                                                    </button>
                                                );
                                            })}
                                            <span className={`ms-1 px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${isLight ? 'bg-amber-50 text-amber-800' : 'bg-amber-500/15 text-amber-300'}`}>
                                                {formatCurrency(pensionForm161d.commutationAmount || 0)}
                                            </span>
                                        </div>
                                    </div>

                                    <input
                                        type="range"
                                        min={0}
                                        max={milestone161dRange.basketAfterSev}
                                        step={10000}
                                        value={Math.min(milestone161dRange.basketAfterSev, pensionForm161d.commutationAmount || 0)}
                                        onChange={(e) => setPensionForm161d(prev => ({ ...prev, commutationAmount: parseInt(e.target.value, 10) || 0 }))}
                                        className="w-full h-1.5 accent-amber-500 cursor-pointer"
                                    />

                                    {/* Min/Max Endpoints Comparison */}
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] tabular-nums">
                                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${isLight ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800' : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'}`}>
                                            <span className="font-semibold">{language === 'he' ? 'מקס׳ קצבה (0%):' : 'Max pension (0%):'}</span>
                                            <span>{formatCurrency(milestone161dRange.maxPensionNet)}{language === 'he' ? '/חו׳' : '/mo'}</span>
                                            <span className="opacity-50">|</span>
                                            <span>{language === 'he' ? 'הון' : 'Cap'} {formatCurrency(milestone161dRange.maxPensionCapital)}</span>
                                        </span>
                                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${isLight ? 'bg-amber-50/80 border-amber-200 text-amber-900' : 'bg-amber-500/10 border-amber-500/25 text-amber-300'}`}>
                                            <span className="font-semibold">{language === 'he' ? 'מקס׳ הון (100%):' : 'Max capital (100%):'}</span>
                                            <span>{formatCurrency(milestone161dRange.maxCapitalNet)}{language === 'he' ? '/חו׳' : '/mo'}</span>
                                            <span className="opacity-50">|</span>
                                            <span>{language === 'he' ? 'הון' : 'Cap'} {formatCurrency(milestone161dRange.maxCapitalAmount)}</span>
                                        </span>
                                    </div>
                                </div>
                            )}

                            <div className={`grid gap-3 ${summary.milestones.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
                                {summary.milestones.map((milestone) => (
                                    <MilestoneSummary
                                        key={milestone.age}
                                        milestone={milestone}
                                        range161d={milestone161dRange?.byAge?.get(milestone.age) || null}
                                        reserveRangeSpace={Boolean(milestone161dRange && milestone161dRange.basketAfterSev > 0)}
                                        showCapitalSplit={summary.milestones.some(m => (m.capitalFromSources || 0) > 0)}
                                        t={t}
                                        language={language}
                                        isLight={isLight}
                                        pensionInterestRate={pensionInterestRate}
                                    />
                                ))}
                            </div>
                        </div>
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
                {maslekaApplyTarget && (() => {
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
                })()}

                {/* Bracket Overlay Viewer */}
                {showBracketTable && (
                    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
                        <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setShowBracketTable(false)} />
                        <div className={`relative w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden border ${isLight ? 'bg-white border-slate-200' : 'border-white/30'}`}>
                            {!isLight && (
                                <>
                                    <div className="absolute inset-0 bg-gradient-to-br from-gray-900 to-blue-900" />
                                    <div className="absolute inset-0 bg-white/10" />
                                </>
                            )}
                            <div className={`relative z-10 p-4 border-b flex justify-between items-center ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                                <h3 className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                    {language === 'he' ? 'מדרגות מס ופטור פנסיוני 2026' : 'Tax Brackets & Exemptions 2026'}
                                </h3>
                                <button onClick={() => setShowBracketTable(false)} className="p-1 hover:bg-black/10 rounded-full transition-colors">
                                    <X size={20} className={isLight ? 'text-slate-500' : 'text-gray-400'} />
                                </button>
                            </div>
                            <div className="relative z-10 p-6 overflow-y-auto max-h-[85vh] custom-scrollbar scrollbar-right">
                                <div className="space-y-4">
                                    {/* Income Tax Brackets */}
                                    <div>
                                        <h4 className="text-sm font-bold mb-3 flex items-center gap-2 text-indigo-500">
                                            <TrendingUp size={14} />
                                            {language === 'he' ? 'מדרגות מס הכנסה (חודשי)' : 'Income Tax Brackets (Monthly)'}
                                        </h4>
                                        <table className="w-full text-xs text-left">
                                            <thead>
                                                <tr className={isLight ? 'text-slate-500' : 'text-gray-400'}>
                                                    <th className="pb-2 font-medium">{language === 'he' ? 'עד הכנסה' : 'Limit'}</th>
                                                    <th className="pb-2 font-medium text-center">{language === 'he' ? 'שיעור מס' : 'Rate'}</th>
                                                </tr>
                                            </thead>
                                            <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-white/5'}`}>
                                                {(fiscalParameters?.taxBrackets || PENSION_TAX_BRACKETS).map((b, i) => (
                                                    <tr key={i} className={isLight ? 'text-slate-700' : 'text-gray-300'}>
                                                        <td className="py-2">{(b.limit === Infinity || b.limit === null) ? (language === 'he' ? 'ומעלה' : 'and above') : formatCurrency(b.limit)}</td>
                                                        <td className="py-2 text-center font-bold">{Math.round(b.rate * 100)}%</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* NI Rates */}
                                    <div>
                                        <h4 className="text-sm font-bold mb-3 flex items-center gap-2 text-blue-500">
                                            <Shield size={14} />
                                            {language === 'he' ? 'קצבת זקנה - ביטוח לאומי' : 'National Insurance - Old Age'}
                                        </h4>
                                        <div className={`p-3 rounded-lg text-xs ${isLight ? 'bg-blue-50 text-blue-800' : 'bg-blue-500/10 text-blue-300'}`}>
                                            <div className="flex justify-between mb-1">
                                                <span>{language === 'he' ? 'סטטוס נוכחי:' : 'Current Status:'}</span>
                                                <span className="font-bold">
                                                    {(!familyStatus || familyStatus === 'single') ? (language === 'he' ? 'יחיד/ה' : 'Single') :
                                                        familyStatus === 'single_child' ? (language === 'he' ? 'יחיד/ה + ילד' : 'Single + Child') :
                                                            familyStatus === 'couple' ? (language === 'he' ? 'זוג' : 'Couple') :
                                                                familyStatus === 'couple_child' ? (language === 'he' ? 'זוג + ילד' : 'Couple + Child') : familyStatus}
                                                </span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span>{language === 'he' ? 'סכום בסיס:' : 'Base Amount:'}</span>
                                                <span className="font-bold">{formatCurrency(niCalc.basePension)}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span>{language === 'he' ? 'תוספת ותק:' : 'Seniority Bonus:'}</span>
                                                <span dir="ltr" className="font-bold flex items-center gap-1.5">
                                                    <span>{Math.round(niCalc.seniorityBonusPercent)}%</span>
                                                    <span className="opacity-70 text-[10px] font-normal">({formatCurrency(niCalc.seniorityBonus)})</span>
                                                </span>
                                            </div>

                                            {/* Deferral Bonus - Only show if deferred to 70 */}
                                            {niCalc.deferralBonusPercent > 0 && (
                                                <div className="flex justify-between text-blue-600 font-medium">
                                                    <span>{language === 'he' ? 'תוספת דחייה (גיל 70):' : 'Deferral Bonus (Age 70):'}</span>
                                                    <span dir="ltr" className="font-bold flex items-center gap-1.5">
                                                        <span>{Math.round(niCalc.deferralBonusPercent)}%</span>
                                                        <span className="opacity-70 text-[10px] font-normal">({formatCurrency(niCalc.deferralBonus)})</span>
                                                    </span>
                                                </div>
                                            )}

                                            <div className={`flex justify-between border-t mt-1 pt-1 font-bold ${isLight ? 'border-blue-200' : 'border-blue-500/30'}`}>
                                                <span>
                                                    {language === 'he'
                                                        ? (niCalc.age >= 70 ? 'סה"כ קצבה (מגיל 70):' : 'סה"כ קצבה (מגיל 67):')
                                                        : (niCalc.age >= 70 ? 'Total (from age 70):' : 'Total (from age 67):')}
                                                </span>
                                                <span>
                                                    {formatCurrency(niCalc.totalMonthly || calculateNationalInsurance(70, resolveContributionYears(inputs.contributionYears), fiscalParameters, familyStatus).totalMonthly)}
                                                </span>
                                            </div>

                                            {/* Income Test Status - HIDDEN as per user request (Step 4469) */}

                                            {/* Informational only: the non-work income test is not modelled in the projection */}
                                            {(() => {
                                                const isCouple = familyStatus === 'couple' || familyStatus === 'couple_child';
                                                const fullBelow = isCouple ? 40452 : 30339;
                                                const noneAbove = isCouple ? 47050 : 34627;
                                                return (
                                                    <p className={`mt-2 pt-2 border-t text-[11px] leading-relaxed ${isLight ? 'border-blue-200 text-blue-700' : 'border-blue-500/30 text-blue-300/90'}`}>
                                                        {language === 'he'
                                                            ? `ℹ️ מבחן הכנסות שלא מעבודה (מגיל הזכאות ועד 70): הכנסה פסיבית כמו שכירות, ריבית ודיבידנדים מעל ${formatCurrency(fullBelow)} לחודש מקטינה את הקצבה, ומעל ${formatCurrency(noneAbove)} הקצבה לא משולמת. קצבאות פנסיה לא נספרות. המחשבון לא מחשב את המבחן הזה.`
                                                            : `ℹ️ Non-work income test (from eligibility age to 70): passive income such as rent, interest and dividends above ${formatCurrency(fullBelow)}/month reduces the pension, and above ${formatCurrency(noneAbove)} it is not paid. Pension annuities don't count. The calculator does not model this test.`}
                                                        {' '}
                                                        <a
                                                            href="https://www.btl.gov.il/benefits/old_age/Conditions_of_eligibility/Pages/hachnasotLoMewavoda.aspx"
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="underline"
                                                        >
                                                            {language === 'he' ? 'ביטוח לאומי' : 'Source'}
                                                        </a>
                                                    </p>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                </div>

                                {/* Ptor Mezake Exemption */}
                                {(() => {
                                    const exRatePct = Math.round((fiscalParameters?.pensionExemption?.rate ?? 0.575) * 1000) / 10;
                                    const exMaxMonthly = fiscalParameters?.pensionExemption?.maxMonthly ?? 5422;
                                    return (
                                        <div className="mt-2">
                                            <h4 className="text-sm font-bold mb-3 flex items-center gap-2 text-emerald-500">
                                                <Shield size={14} />
                                                {language === 'he' ? 'פטור מזכה (מעודכן 2026)' : 'Qualified Exemption (2026)'}
                                            </h4>
                                            <div className={`p-3 rounded-lg text-xs ${isLight ? 'bg-emerald-50 text-emerald-800' : 'bg-emerald-500/10 text-emerald-300'}`}>
                                                <p className="mb-2">
                                                    {language === 'he'
                                                        ? `החל מגיל פרישה, ${exRatePct}% מקצבת הפנסיה פטורים ממס, עד לתקרה חודשית.`
                                                        : `Starting at retirement age, ${exRatePct}% of pension income is tax-exempt, up to a monthly cap.`}
                                                </p>
                                                <div className="flex justify-between mb-1">
                                                    <span>{language === 'he' ? 'שיעור פטור:' : 'Exemption Rate:'}</span>
                                                    <span className="font-bold">{exRatePct}%</span>
                                                </div>
                                                <div className="flex justify-between">
                                                    <span>{language === 'he' ? 'תקרת פטור חודשית:' : 'Monthly Cap:'}</span>
                                                    <span className="font-bold">{formatCurrency(exMaxMonthly)}</span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </>,
        document.body
    );
}

export default PensionIncomeModal;
