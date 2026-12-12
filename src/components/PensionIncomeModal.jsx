import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import ReactDOM, { createPortal } from 'react-dom';
import { Bar } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Tooltip,
    Legend
} from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useTheme } from '../contexts/ThemeContext';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import {
    X,
    Wallet,
    Plus,
    Trash2,
    Edit3,
    Check,
    Calculator,
    TrendingUp,
    Shield,
    Building,
    Coins,
    ChevronDown,
    ChevronUp,
    Info,
    Landmark,
    Settings,
    Table,
    AlertTriangle,
    Sparkles,
    Loader2,
    AlertCircle,
    WifiOff,
    KeyRound,
    CreditCard,
    FileX,
    Clock,
    Upload,
    ArrowDownToLine,
    BarChart3,
    Undo2,
    Redo2,
    Scale
} from 'lucide-react';
import { getPensionAIInsights, classifyAiError } from '../utils/ai-insights';
import { addImpliedRatesToMaslekaSummary, getCompanyLogoUrl, MASLEKA_CATEGORIES, parseMaslekaWorkbook, projectMaslekaSummaryToYears } from '../utils/maslekaParser';
import {
    calculateNationalInsurance,
    getNationalInsuranceSourceParameters,
    calculateIncomeAtAge,
    calculateRetirementIncomeSummary,
    createDefaultIncomeSources,
    projectCurrentPensionSource,
    PENSION_TAX_BRACKETS,
    resolveContributionYears,
} from '../utils/pensionCalculator';
import { FiscalUpdateModal } from './FiscalUpdateModal';
import { ValueViewToggle } from './common/ValueViewToggle';
import { CustomSelect } from './common/CustomSelect';
import { ConfirmDialog } from './common/ConfirmDialog';
import { LocalizedDateInput } from './common/LocalizedDateInput';
import { MaslekaFeeAnalyzerCard } from './pension/MaslekaFeeAnalyzerCard';
import { Form161dSimulator } from './pension/Form161dSimulator';
import { formatDisplayDate, normalizeDateToISO } from '../utils/dateUtils';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

export { PensionIncomeButton } from './PensionIncomeButton';

/**
 * Income Source Type Icons
 */
const INCOME_TYPE_ICONS = {
    pension: TrendingUp,
    nationalInsurance: Shield,
    rent: Building,
    capital: Landmark,
    other: Coins
};

const CURRENT_ASSET_LABELS = {
    pension: { he: 'פנסיה קיימת', en: 'Current Pension' },
    provident: { he: 'גמל קיים', en: 'Current Provident Fund' },
    severance: { he: 'פיצויים קיימים', en: 'Current Severance' }
};

const getCurrentAssetLabel = (kind, language) =>
    CURRENT_ASSET_LABELS[kind]?.[language === 'he' ? 'he' : 'en'] || CURRENT_ASSET_LABELS.pension[language === 'he' ? 'he' : 'en'];

function getTodayDateString() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatCurrentAssetDate(dateString, language) {
    if (!dateString) return '';
    const iso = normalizeDateToISO(dateString);
    if (!iso) return String(dateString);
    const [year, month, day] = iso.split('-').map(Number);
    const date = new Date(year, (month || 1) - 1, day || 1);
    if (isNaN(date.getTime())) return String(dateString);

    return new Intl.DateTimeFormat(language === 'he' ? 'he-IL' : 'en-US', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    }).format(date);
}

function getDatedCurrentAsset(currentAsset, currentAge) {
    return {
        ...currentAsset,
        asOfDate: currentAsset?.asOfDate || getTodayDateString(),
        ageAtDate: currentAsset?.ageAtDate ?? currentAge ?? ''
    };
}

function getCurrentAssetEditKey(source) {
    if (!source?.currentAsset) return '';

    return JSON.stringify({
        name: source.name || '',
        startAge: source.startAge ?? '',
        endAge: source.endAge ?? '',
        currentAsset: {
            kind: source.currentAsset.kind || '',
            balance: source.currentAsset.balance ?? '',
            coefficient: source.currentAsset.coefficient ?? '',
            targetAnnuity: source.currentAsset.targetAnnuity ?? '',
            returnRate: source.currentAsset.returnRate ?? '',
            asOfDate: source.currentAsset.asOfDate || '',
            ageAtDate: source.currentAsset.ageAtDate ?? ''
        }
    });
}

function getDisplayedPensionCoefficient(source) {
    if (source.type !== 'pension' || (!source.currentAsset && !source.pensionCoefficient)) {
        return null;
    }

    const savedCoefficient = parseFloat(source.pensionCoefficient);
    if (savedCoefficient > 0) return savedCoefficient;

    const manualCoefficient = parseFloat(source.currentAsset?.coefficient);
    if (manualCoefficient > 0) return manualCoefficient;

    const startAge = parseFloat(source.startAge);
    const endAge = parseFloat(source.endAge);
    if (!isNaN(startAge) && !isNaN(endAge) && endAge > startAge) {
        return Math.round((endAge - startAge) * 12);
    }

    if (!isNaN(startAge)) {
        return Math.round((Math.max(startAge + 20, 87) - startAge) * 12);
    }

    return null;
}

function buildCalculatedSourceDraft(source, defaultReturnRate, currentAge) {
    if (source.currentAsset) {
        return {
            ...source,
            currentAsset: getDatedCurrentAsset(source.currentAsset, currentAge)
        };
    }

    const isPension = source.type === 'pension';
    const coefficient = isPension ? getDisplayedPensionCoefficient(source) : null;
    return {
        ...source,
        currentAsset: {
            kind: isPension ? 'pension' : (source.nameEn?.includes('Severance') ? 'severance' : 'provident'),
            // Legacy calculated rows only kept the computed output. Reopen them with
            // the computed target value and 0% return so editing does not compound it again.
            balance: isPension && coefficient
                ? Math.round((parseFloat(source.amount) || 0) * coefficient)
                : (parseFloat(source.amount) || 0),
            coefficient: isPension && coefficient ? coefficient : '',
            returnRate: 0,
            legacyCalculatedDraft: true,
            asOfDate: getTodayDateString(),
            ageAtDate: currentAge ?? ''
        },
        ...(isPension && coefficient ? { pensionCoefficient: coefficient } : {}),
        calculated: true,
        autoCalculated: true,
        defaultReturnRate
    };
}

function formatPercentValue(value) {
    if (value === null || value === undefined || isNaN(Number(value))) return '—';
    return `${Number(value).toFixed(2)}%`;
}

function formatYearsValue(value) {
    const years = Number(value) || 0;
    return Math.abs(years - Math.round(years)) < 0.05 ? String(Math.round(years)) : years.toFixed(1);
}


function formatMaslekaCurrency(value, language) {
    const amount = Number(value) || 0;
    return new Intl.NumberFormat(language === 'he' ? 'he-IL' : 'en-US', {
        style: 'currency',
        currency: 'ILS',
        maximumFractionDigits: 0
    }).format(amount);
}

const MASLEKA_RATE_OPTIONS = Array.from({ length: 8 }, (_, index) => String(index + 3));
const DEFAULT_OFFICIAL_RETIREMENT_AGE = 67;
const DEFAULT_MANAGER_INSURANCE_AGE = 67;

const MASLEKA_COMPANY_GROUPS = [
    { value: 'brand:migdal', labelHe: 'מגדל', labelEn: 'Migdal', pattern: /מגדל|migdal/i },
    { value: 'brand:clal', labelHe: 'כלל', labelEn: 'Clal', pattern: /כלל|clal/i },
    { value: 'brand:harel', labelHe: 'הראל', labelEn: 'Harel', pattern: /הראל|harel/i },
    { value: 'brand:menora', labelHe: 'מנורה', labelEn: 'Menora', pattern: /מנורה|מבטחים|menora/i },
    { value: 'brand:phoenix', labelHe: 'הפניקס', labelEn: 'Phoenix', pattern: /הפניקס|phoenix|fnx/i },
    { value: 'brand:ayalon', labelHe: 'איילון', labelEn: 'Ayalon', pattern: /איילון|ayalon/i },
    { value: 'brand:meitav', labelHe: 'מיטב', labelEn: 'Meitav', pattern: /מיטב|meitav/i },
    { value: 'brand:more', labelHe: 'מור', labelEn: 'More', pattern: /מור|more/i },
    { value: 'brand:analyst', labelHe: 'אנליסט', labelEn: 'Analyst', pattern: /אנליסט|analyst/i }
];

function getMaslekaCompanyFilterOption(company, language = 'he') {
    const normalized = String(company || '').trim();
    const group = MASLEKA_COMPANY_GROUPS.find(item => item.pattern.test(normalized));
    if (group) {
        return {
            value: group.value,
            label: language === 'he' ? group.labelHe : group.labelEn
        };
    }

    return {
        value: `company:${normalized}`,
        label: normalized
    };
}

function growMaslekaBalance(currentBalance, annualRate, years) {
    const balance = Number(currentBalance) || 0;
    const projectedYears = Number(years) || 0;
    const rate = Number(annualRate) / 100;
    if (projectedYears <= 0) return balance;
    return balance * Math.pow(1 + rate, projectedYears);
}

function futureValueWithMaslekaDeposits(currentBalance, monthlyDeposits, annualRate, years) {
    const balance = Number(currentBalance) || 0;
    const deposit = Number(monthlyDeposits) || 0;
    const months = Math.max(0, Math.round((Number(years) || 0) * 12));
    const rate = Number(annualRate) / 100;
    if (months <= 0) return balance;

    const monthlyRate = Math.pow(1 + rate, 1 / 12) - 1;
    if (Math.abs(monthlyRate) < 1e-10) return balance + deposit * months;

    return balance * Math.pow(1 + monthlyRate, months) +
        deposit * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate);
}

function projectMaslekaProductAtCustomRate(product, annualRate, targetYears, selectedDepositYears) {
    const rate = Number(annualRate);
    if (!Number.isFinite(rate)) return product;

    const years = Math.max(0, Number(targetYears) || 0);
    const depositYears = Math.max(0, Math.min(Number(selectedDepositYears) || 0, years));
    const remainingYears = Math.max(0, years - depositYears);
    const projectedNoContribBalance = growMaslekaBalance(product.currentBalance, rate, years);
    const balanceAfterDepositYears = depositYears > 0
        ? futureValueWithMaslekaDeposits(product.currentBalance, product.monthlyDeposits, rate, depositYears)
        : projectedNoContribBalance;
    const projectedWithContribBalance = depositYears > 0
        ? growMaslekaBalance(balanceAfterDepositYears, rate, remainingYears)
        : projectedNoContribBalance;
    const noContribAnnuityRatio = (Number(product.projectedNoContribBalance) || 0) > 0
        ? (Number(product.projectedNoContribAnnuity) || 0) / (Number(product.projectedNoContribBalance) || 0)
        : 0;
    const withContribAnnuityRatio = (Number(product.projectedWithContribBalance) || 0) > 0
        ? (Number(product.projectedWithContribAnnuity) || 0) / (Number(product.projectedWithContribBalance) || 0)
        : noContribAnnuityRatio;

    return {
        ...product,
        projectedNoContribBalance,
        projectedNoContribAnnuity: projectedNoContribBalance * noContribAnnuityRatio,
        projectedWithContribBalance,
        projectedWithContribAnnuity: projectedWithContribBalance * withContribAnnuityRatio,
        impliedNoDepositRate: rate,
        impliedWithDepositRate: product.monthlyDeposits > 0 ? rate : null,
        customProjectionRate: rate
    };
}

function weightedMaslekaAverage(rows, valueKey, weightKey = 'currentBalance') {
    const weightedRows = rows
        .map(row => ({ value: Number(row[valueKey]), weight: Number(row[weightKey]) || 0 }))
        .filter(row => Number.isFinite(row.value) && row.weight > 0);
    const totalWeight = weightedRows.reduce((sum, row) => sum + row.weight, 0);
    if (!totalWeight) return null;
    return weightedRows.reduce((sum, row) => sum + row.value * row.weight, 0) / totalWeight;
}

function createMaslekaDisplaySummaryBucket(category) {
    return {
        ...category,
        productCount: 0,
        activeProductCount: 0,
        currentBalance: 0,
        projectedNoContribBalance: 0,
        projectedNoContribAnnuity: 0,
        projectedWithContribBalance: 0,
        projectedWithContribAnnuity: 0,
        monthlyDeposits: 0,
        weightedYearlyReturn: null,
        weightedFeesFromBalance: null,
        impliedNoDepositRate: null,
        impliedWithDepositRate: null,
        products: []
    };
}

function addMaslekaProductToBucket(bucket, product) {
    bucket.productCount += 1;
    if (product.status === 'פעיל') bucket.activeProductCount += 1;
    bucket.currentBalance += Number(product.currentBalance) || 0;
    bucket.projectedNoContribBalance += Number(product.projectedNoContribBalance) || 0;
    bucket.projectedNoContribAnnuity += Number(product.projectedNoContribAnnuity) || 0;
    bucket.projectedWithContribBalance += Number(product.projectedWithContribBalance) || 0;
    bucket.projectedWithContribAnnuity += Number(product.projectedWithContribAnnuity) || 0;
    bucket.monthlyDeposits += Number(product.monthlyDeposits) || 0;
    bucket.products.push(product);
}

function finalizeMaslekaDisplaySummaryBucket(bucket) {
    bucket.weightedYearlyReturn = weightedMaslekaAverage(bucket.products, 'yearlyReturn');
    bucket.weightedFeesFromBalance = weightedMaslekaAverage(bucket.products, 'feesFromBalance');
    bucket.impliedNoDepositRate = weightedMaslekaAverage(bucket.products, 'impliedNoDepositRate');
    bucket.impliedWithDepositRate = weightedMaslekaAverage(
        bucket.products.filter(product => product.impliedWithDepositRate !== null && product.impliedWithDepositRate !== undefined),
        'impliedWithDepositRate'
    );
    return bucket;
}

function aggregateMaslekaProjectedProducts(baseSummary, products, selectedYears, maxTargetYears, officialRetirementAge, managerInsuranceAge) {
    const categoryMeta = new Map([
        ...MASLEKA_CATEGORIES.map(category => [category.key, category]),
        ...(baseSummary?.categories || []).map(category => [category.key, category])
    ]);
    const categoriesByKey = new Map(
        [...categoryMeta.values()].map(category => [category.key, createMaslekaDisplaySummaryBucket(category)])
    );
    const total = createMaslekaDisplaySummaryBucket({
        key: 'total',
        labelHe: 'סה"כ',
        labelEn: 'Total',
        color: '#0F172A'
    });

    products.forEach(product => {
        const category = categoriesByKey.get(product.categoryKey) || categoriesByKey.get('other');
        if (category) addMaslekaProductToBucket(category, product);
        addMaslekaProductToBucket(total, product);
    });

    return {
        ...baseSummary,
        officialRetirementAge,
        managerInsuranceAge,
        yearsToRetirement: maxTargetYears,
        selectedYearsToRetirement: selectedYears,
        selectedDepositYears: selectedYears,
        products,
        categories: [...categoriesByKey.values()]
            .filter(category => category.productCount > 0)
            .map(finalizeMaslekaDisplaySummaryBucket),
        total: finalizeMaslekaDisplaySummaryBucket(total)
    };
}

function _getCompanyLogoDomain(company = '') {
    const normalized = String(company).trim();
    const domains = [
        { match: /מגדל|migdal/i, domain: 'migdal.co.il' },
        { match: /כלל|clal/i, domain: 'clalbit.co.il' },
        { match: /הראל|harel/i, domain: 'harel-group.co.il' },
        { match: /מנורה|מבטחים|menora/i, domain: 'menoramivt.co.il' },
        { match: /הפניקס|phoenix|fnx/i, domain: 'fnx.co.il' },
        { match: /איילון|ayalon/i, domain: 'ayalon-ins.co.il' },
        { match: /מיטב|meitav/i, domain: 'meitav.co.il' },
        { match: /מור|more/i, domain: 'moreinvest.co.il' },
        { match: /אנליסט|analyst/i, domain: 'analyst.co.il' },
        { match: /אלטשולר|altshuler/i, domain: 'as-invest.co.il' },
        { match: /ילין|לפידות|yelin/i, domain: 'yelin.co.il' },
        { match: /הכשרה|hcsra/i, domain: 'hcsra.co.il' },
        { match: /פסגות|psagot/i, domain: 'psagot.co.il' },
        { match: /אינפיניטי|infinity/i, domain: 'infinity.co.il' },
        { match: /איי\.?\s*די\.?\s*איי|IDI/i, domain: '555.co.il' },
        { match: /\bibi\b|איביאי/i, domain: 'ibi.co.il' }
    ];
    return domains.find(config => config.match.test(normalized))?.domain || '';
}

function getMaslekaDisplaySummary(summary, currentAge, retirementAge, selectedYears = null) {
    if (!summary) return null;
    const yearsToRetirement = Math.max(0, (parseFloat(retirementAge) || 0) - (parseFloat(currentAge) || 0));
    const summaryWithRates = addImpliedRatesToMaslekaSummary(summary, yearsToRetirement);
    return projectMaslekaSummaryToYears(summaryWithRates, selectedYears ?? yearsToRetirement);
}

function getMaslekaDisplaySummaryByTargetAges(summary, currentAge, officialRetirementAge, managerInsuranceAge, selectedYears = null) {
    if (!summary) return null;
    const officialYears = Math.max(0, (parseFloat(officialRetirementAge) || DEFAULT_OFFICIAL_RETIREMENT_AGE) - (parseFloat(currentAge) || 0));
    const managerYears = Math.max(0, (parseFloat(managerInsuranceAge) || DEFAULT_MANAGER_INSURANCE_AGE) - (parseFloat(currentAge) || 0));
    const maxTargetYears = Math.max(officialYears, managerYears);
    const selected = Math.max(0, Math.min(
        selectedYears === null || selectedYears === undefined ? maxTargetYears : Number(selectedYears) || 0,
        maxTargetYears
    ));
    const officialSummary = getMaslekaDisplaySummary(summary, currentAge, officialRetirementAge, selected);
    const managerSummary = getMaslekaDisplaySummary(summary, currentAge, managerInsuranceAge, selected);
    if (!officialSummary || !managerSummary) return null;

    const managerProductsById = new Map(managerSummary.products.map(product => [product.id, product]));
    const products = officialSummary.products.map(product => {
        const isManagerInsurance = product.categoryKey === 'insuranceCompanies';
        const projectedProduct = isManagerInsurance
            ? (managerProductsById.get(product.id) || product)
            : product;
        const targetAge = isManagerInsurance ? managerInsuranceAge : officialRetirementAge;
        const targetYearsToRetirement = isManagerInsurance ? managerYears : officialYears;

        return {
            ...projectedProduct,
            targetAge,
            targetYearsToRetirement
        };
    });

    return aggregateMaslekaProjectedProducts(
        officialSummary,
        products,
        selected,
        maxTargetYears,
        officialRetirementAge,
        managerInsuranceAge
    );
}

/**
 * Income Source Editor Row
 */
function IncomeSourceRow({ source, currentAge, defaultStartAge, defaultReturnRate, onUpdate, onEditCalculated, onDelete, onOpenStats, onSyncFromMasleka, matchedMaslekaItem, isMaslekaUpdated, t, language, isLight }) {
    const [isEditing, setIsEditing] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);
    const [editValues, setEditValues] = useState(source);
    const Icon = INCOME_TYPE_ICONS[source.type] || Coins;
    const displayedCoefficient = getDisplayedPensionCoefficient(source);
    const projectedSource = source.currentAsset
        ? projectCurrentPensionSource(source, currentAge, defaultStartAge, defaultReturnRate)
        : null;

    const handleSave = () => {
        // Convert string values to numbers when saving
        onUpdate(source.id, {
            ...editValues,
            amount: parseFloat(editValues.amount) || 0,
            startAge: parseFloat(editValues.startAge) || 0
        });
        setIsEditing(false);
    };

    const displayName = language === 'he' ? source.name : (source.nameEn || source.name);
    const formatCurrency = (val) => formatCurrencyUtil(val, language);
    const providentAnnuityAmount = source.currentAsset?.kind === 'provident'
        ? parseFloat(source.providentAnnuityAmount) || 0
        : 0;



    // Handle numeric input - allow empty string and valid numbers
    const handleNumberChange = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            setEditValues(prev => ({ ...prev, [field]: value }));
        }
    };

    if (isEditing) {
        return (
            <div className={`p-2 rounded-lg border ${isLight ? 'bg-white border-slate-200' : 'bg-white/5 border-white/10'}`}>
                <div className="flex flex-wrap gap-2 items-center">
                    <input
                        type="text"
                        value={editValues.name}
                        onChange={(e) => setEditValues(prev => ({ ...prev, name: e.target.value }))}
                        className={`flex-1 min-w-[100px] px-2 py-1.5 rounded text-sm ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'} border`}
                        placeholder={t('description') || 'Description'}
                    />
                    <div className="flex items-center gap-1">
                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{language === 'he' ? '₪' : '$'}</span>
                        <input
                            type="text"
                            inputMode="numeric"
                            value={editValues.amount}
                            onChange={handleNumberChange('amount')}
                            className={`w-24 px-2 py-1.5 rounded text-sm no-spinner ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'} border text-end`}
                            placeholder="0"
                        />
                    </div>
                    <div className="flex items-center gap-1">
                        <span className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('startAge') || 'מגיל'}</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={editValues.startAge}
                            onChange={handleNumberChange('startAge')}
                            className={`w-14 px-2 py-1.5 rounded text-sm no-spinner ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'} border text-center`}
                        />
                    </div>
                    <button onClick={handleSave} className="p-1.5 rounded bg-emerald-500 text-white hover:bg-emerald-600">
                        <Check size={14} />
                    </button>
                    <button onClick={() => setIsEditing(false)} className={`p-1.5 rounded ${isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/10 text-gray-300 hover:bg-white/20'}`}>
                        <X size={14} />
                    </button>
                </div>
            </div>
        );
    }

    return (
        <>
        <div className={`flex items-center gap-2 p-2 rounded-lg ${source.enabled !== false ? '' : 'opacity-50'} ${isLight ? 'hover:bg-slate-50' : 'hover:bg-white/5'} transition-colors group`}>
            <div className={`p-1.5 rounded ${isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'}`}>
                <Icon size={14} />
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex min-w-0 items-center gap-1">
                    <span className={`min-w-0 truncate text-sm font-medium ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {displayName}
                    </span>
                    {(source.autoCalculated || source.calculated) && (
                        <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
                            {language === 'he' ? 'מחושב' : 'Calculated'}
                        </span>
                    )}
                    {displayedCoefficient && (
                        <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'}`}>
                            {language === 'he' ? 'מקדם' : 'Coef.'} {displayedCoefficient}
                        </span>
                    )}
                    {providentAnnuityAmount > 0 && (
                        <span className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300'}`}>
                            {language === 'he' ? 'קצבה' : 'Annuity'} {formatCurrency(providentAnnuityAmount)}
                        </span>
                    )}
                </div>
                <div className={`text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    {t('fromAge') || 'מגיל'} {source.startAge}
                    {source.endAge && ` ${t('toAge') || 'עד'} ${source.endAge}`}
                </div>
            </div>
            <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                {source.currentAsset && (
                    <button onClick={() => onOpenStats(source)} className={`p-1 rounded ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-400'}`} title={language === 'he' ? 'סטטיסטיקה' : 'Statistics'}>
                        <BarChart3 size={12} />
                    </button>
                )}
                {source.isEditable !== false && (
                    <>
                        <button onClick={() => source.currentAsset || source.calculated ? onEditCalculated(source) : setIsEditing(true)} className={`p-1 rounded ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-400'}`}>
                            <Edit3 size={12} />
                        </button>
                        <button onClick={() => onDelete(source.id)} className={`p-1 rounded ${isLight ? 'hover:bg-red-100 text-red-500' : 'hover:bg-red-500/20 text-red-400'}`}>
                            <Trash2 size={12} />
                        </button>
                    </>
                )}
            </div>
            {onSyncFromMasleka && source.type !== 'nationalInsurance' && (
                <button
                    type="button"
                    onClick={() => onSyncFromMasleka(source)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium tabular-nums transition-colors ${isMaslekaUpdated
                        ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/25 text-emerald-300')
                        : (isLight ? 'bg-cyan-50 text-cyan-700 border border-cyan-200 hover:bg-cyan-100' : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 hover:bg-cyan-500/25')
                        }`}
                    title={matchedMaslekaItem
                        ? (language === 'he'
                            ? `מסלקה (${matchedMaslekaItem.nameHe}): ${formatCurrency(matchedMaslekaItem.currentBalance)} — לחץ לעדכון`
                            : `Masleka (${matchedMaslekaItem.nameEn}): ${formatCurrency(matchedMaslekaItem.currentBalance)} — click to update`)
                        : (language === 'he' ? 'עדכן מקור זה מנתוני המסלקה' : 'Update this source from Masleka')}
                >
                    {isMaslekaUpdated ? <Check size={11} /> : <ArrowDownToLine size={11} />}
                    <span>
                        {isMaslekaUpdated
                            ? (language === 'he' ? 'עודכן' : 'Updated')
                            : matchedMaslekaItem
                                ? `${language === 'he' ? 'מסלקה' : 'Masleka'}: ${formatCurrency(matchedMaslekaItem.currentBalance)}`
                                : (language === 'he' ? 'מסלקה' : 'Masleka')}
                    </span>
                </button>
            )}
            <div className={`shrink-0 text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {formatCurrency(source.amount)}
                <span className="text-[10px] font-normal ms-1 opacity-60">
                    {source.isTaxable !== false ? (language === 'he' ? '(ברוטו)' : '(Gross)') : ''}
                </span>
            </div>
            <button
                onClick={() => projectedSource && setIsExpanded(prev => !prev)}
                disabled={!projectedSource}
                title={language === 'he' ? 'פרטי מקור' : 'Source details'}
                className={`p-1 rounded ${projectedSource ? (isLight ? 'text-slate-500 hover:bg-slate-200' : 'text-gray-400 hover:bg-white/10') : 'text-transparent cursor-default'}`}
            >
                {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
        </div>
        {isExpanded && projectedSource && (
            <div className={`mx-2 mb-2 grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md p-2 text-[11px] ${isLight ? 'bg-white border border-slate-200 text-slate-600' : 'bg-black/20 border border-white/10 text-gray-300'}`}>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'סכום נוכחי' : 'Current'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(projectedSource.currentAsset.balance)}</div>
                </div>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'נכון לתאריך' : 'As of'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrentAssetDate(projectedSource.currentAsset.asOfDate, language) || '—'}</div>
                </div>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final, no deposits'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(projectedSource.projectedBalance || 0)}</div>
                </div>
                <div>
                    <div className="opacity-70">{language === 'he' ? 'ריבית' : 'Return'}</div>
                    <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{projectedSource.appliedReturnRate ?? 0}%</div>
                </div>
                {(projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient) && (
                    <div>
                        <div className="opacity-70">{language === 'he' ? 'מקדם' : 'Coefficient'}</div>
                        <div className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient}</div>
                    </div>
                )}
                {projectedSource.amount > 0 && !projectedSource.isLumpSum && (
                    <div>
                        <div className="opacity-70">{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</div>
                        <div className={`font-semibold ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>{formatCurrency(projectedSource.amount)}</div>
                    </div>
                )}
            </div>
        )}
        </>
    );
}

function CurrentAssetForm({ source, projectedSource, currentAge, defaultReturnRate, canSave, onUpdate, onAdd, onCancel, maslekaCategories, maslekaAsOfDate, language, isLight }) {
    const isPension = source.currentAsset.kind === 'pension';
    const isProvident = source.currentAsset.kind === 'provident';
    const label = getCurrentAssetLabel(source.currentAsset.kind, language);
    const numberValue = (value) => value === null || value === undefined ? '' : value;
    const updateAsset = (updates) => onUpdate({
        currentAsset: { ...source.currentAsset, ...updates }
    });
    const updateNumber = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            onUpdate({ [field]: value });
        }
    };
    const updateAssetNumber = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*\.?\d*$/.test(value)) {
            updateAsset({ [field]: value });
        }
    };
    const updateAssetInteger = (field) => (e) => {
        const value = e.target.value;
        if (value === '' || /^\d*$/.test(value)) {
            updateAsset({ [field]: value });
        }
    };
    const getSteppedNumber = (value, step, direction) => {
        const currentValue = parseFloat(value);
        const startValue = Number.isFinite(currentValue) ? currentValue : 0;
        const precision = String(step).split('.')[1]?.length || 0;
        const nextValue = Math.max(0, startValue + (step * direction));

        if (!precision) return String(Math.round(nextValue));

        return nextValue.toFixed(precision).replace(/\.?0+$/, '');
    };
    const handleNumberStep = (value, step, update) => (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

        e.preventDefault();
        update(getSteppedNumber(value, step, e.key === 'ArrowUp' ? 1 : -1));
    };
    const formatCurrency = (val) => formatCurrencyUtil(val, language);
    const setAssetDateToToday = () => updateAsset({
        asOfDate: getTodayDateString(),
        ageAtDate: currentAge ?? ''
    });
    const canSubmit = Boolean(projectedSource.amount || projectedSource.providentAnnuityAmount) && canSave;

    return (
        <div className={`rounded-lg border p-2.5 space-y-2 ${isLight ? 'bg-white border-slate-200' : 'bg-black/10 border-white/10'}`}>
            <div className="flex items-center gap-2">
                <div className={`p-1.5 rounded ${isPension ? (isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400') : (isLight ? 'bg-indigo-100 text-indigo-600' : 'bg-indigo-500/20 text-indigo-400')}`}>
                    {isPension ? <TrendingUp size={14} /> : <Coins size={14} />}
                </div>
                <input
                    type="text"
                    value={source.name}
                    onChange={(e) => onUpdate({ name: e.target.value })}
                    className={`min-w-0 flex-1 px-2 py-1.5 rounded text-sm border ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                    aria-label={language === 'he' ? 'שם נתון פנסיוני' : 'Pension asset name'}
                />
                <span className={`text-[10px] px-1.5 py-1 rounded ${isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/10 text-gray-300'}`}>{label}</span>
                <button
                    onClick={onCancel}
                    title={language === 'he' ? 'מחק' : 'Delete'}
                    className={`p-1.5 rounded ${isLight ? 'text-red-500 hover:bg-red-50' : 'text-red-400 hover:bg-red-500/20'}`}
                >
                    <X size={13} />
                </button>
            </div>

            <div className={`flex flex-wrap items-center justify-between gap-2 rounded px-2 py-1.5 text-[11px] ${isLight ? 'bg-slate-50 text-slate-500' : 'bg-white/5 text-gray-400'}`}>
                <span>
                    {language === 'he' ? 'תאריך נתונים' : 'Data date'}: <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{formatCurrentAssetDate(source.currentAsset.asOfDate, language)}</strong>
                </span>
                <button
                    type="button"
                    onClick={setAssetDateToToday}
                    disabled={source.currentAsset.asOfDate === getTodayDateString()}
                    className={`px-2 py-1 rounded transition-colors ${source.currentAsset.asOfDate === getTodayDateString()
                        ? (isLight ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white/5 text-gray-500 cursor-not-allowed')
                        : (isLight ? 'bg-blue-100 text-blue-700 hover:bg-blue-200' : 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30')}`}
                >
                    {language === 'he' ? 'עדכן להיום' : 'Set to today'}
                </button>
            </div>

            {maslekaCategories?.length > 0 && (
                <div className={`rounded px-2 py-1.5 space-y-1 ${isLight ? 'bg-indigo-50 border border-indigo-100' : 'bg-indigo-500/10 border border-indigo-500/20'}`}>
                    <div className={`text-[10px] font-medium ${isLight ? 'text-indigo-600' : 'text-indigo-300'}`}>
                        {language === 'he' ? 'בחר יתרה מהמסלקה' : 'Pick balance from Masleka'}
                    </div>
                    <div className="flex flex-wrap gap-1">
                        {maslekaCategories.map(cat => (
                            <button
                                key={cat.key}
                                type="button"
                                onClick={() => updateAsset({
                                    balance: String(Math.round(cat.currentBalance)),
                                    ...(maslekaAsOfDate ? { asOfDate: maslekaAsOfDate } : {}),
                                    ...(cat.impliedNoDepositRate != null ? { returnRate: String(Math.round(cat.impliedNoDepositRate)) } : {}),
                                    ...(isPension && cat.projectedNoContribAnnuity > 0 ? { coefficient: String(Math.round(cat.projectedNoContribBalance / cat.projectedNoContribAnnuity)) } : {})
                                })}
                                className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] transition-colors ${isLight ? 'bg-white border border-slate-200 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50' : 'bg-white/10 border border-white/10 text-gray-200 hover:bg-white/15'}`}
                            >
                                <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                                <span className="font-medium">{language === 'he' ? cat.labelHe : cat.labelEn}</span>
                                <span className={`tabular-nums ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{formatCurrency(cat.currentBalance)}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <div className={`grid gap-2 ${isPension || isProvident ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-3'}`}>
                <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span className="block mb-1">{language === 'he' ? 'יתרה בתאריך' : 'Balance at date'}</span>
                    <input
                        type="text"
                        inputMode="numeric"
                        value={numberValue(source.currentAsset.balance)}
                        onChange={updateAssetNumber('balance')}
                        className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                    />
                </label>
                <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span className="block mb-1">{isPension ? (language === 'he' ? 'גיל תחילת קצבה' : 'Annuity age') : (language === 'he' ? 'גיל קבלה' : 'Access age')}</span>
                    <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={numberValue(source.startAge)}
                        onChange={updateNumber('startAge')}
                        onKeyDown={handleNumberStep(source.startAge, 1, (value) => onUpdate({ startAge: value }))}
                        className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                    />
                </label>
                <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span className="block mb-1">{language === 'he' ? 'ריבית למקור' : 'Source return'}</span>
                    <div className="relative">
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={numberValue(source.currentAsset.returnRate)}
                            onChange={updateAssetInteger('returnRate')}
                            onKeyDown={handleNumberStep(source.currentAsset.returnRate, 1, (value) => updateAsset({ returnRate: value }))}
                            placeholder={String(defaultReturnRate)}
                            className={`w-full px-2 py-1.5 pe-5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                        <span className={`absolute end-2 top-1.5 text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>%</span>
                    </div>
                </label>
                {(isPension || isProvident) && (
                    <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <span className="block mb-1">{language === 'he' ? 'גיל סיום' : 'End age'}</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={numberValue(source.endAge)}
                            onChange={updateNumber('endAge')}
                            onKeyDown={handleNumberStep(source.endAge, 1, (value) => onUpdate({ endAge: value }))}
                            className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                    </label>
                )}
                {isProvident && (
                    <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <span className="block mb-1">{language === 'he' ? 'קצבת יעד' : 'Target annuity'}</span>
                        <input
                            type="text"
                            inputMode="numeric"
                            value={numberValue(source.currentAsset.targetAnnuity)}
                            onChange={updateAssetNumber('targetAnnuity')}
                            className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                    </label>
                )}
                {(isPension || isProvident) && (
                    <label className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                        <span className="block mb-1">{language === 'he' ? 'מקדם, לפי גיל' : 'Coefficient, by age'}</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min="0"
                            step="1"
                            value={numberValue(source.currentAsset.coefficient)}
                            onChange={updateAssetNumber('coefficient')}
                            onKeyDown={handleNumberStep(source.currentAsset.coefficient, 1, (value) => updateAsset({ coefficient: value }))}
                            placeholder={projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient
                                ? String(projectedSource.appliedCoefficient || projectedSource.providentAnnuityCoefficient)
                                : ''}
                            className={`w-full px-2 py-1.5 rounded text-sm no-spinner border text-center ${isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                        />
                    </label>
                )}
            </div>

            <div className={`flex flex-wrap gap-x-3 gap-y-1 text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                <span>{language === 'he' ? 'ערך מחושב בגיל היעד' : 'Projected value at target age'}: <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{formatCurrency(projectedSource.projectedBalance || 0)}</strong></span>
                {isPension && (
                    <span>
                        {language === 'he' ? 'קצבה מחושבת' : 'Calculated annuity'}: <strong className={isLight ? 'text-emerald-700' : 'text-emerald-300'}>{formatCurrency(projectedSource.amount || 0)}</strong>
                        {projectedSource.appliedCoefficient ? ` / ${language === 'he' ? 'מקדם' : 'coefficient'} ${projectedSource.appliedCoefficient}` : ''}
                    </span>
                )}
                {isProvident && projectedSource.providentAnnuityAmount > 0 && (
                    <>
                        <span>
                            {language === 'he' ? 'קצבה מהגמל' : 'Provident annuity'}: <strong className={isLight ? 'text-emerald-700' : 'text-emerald-300'}>{formatCurrency(projectedSource.providentAnnuityAmount)}</strong>
                            {projectedSource.providentAnnuityCoefficient ? ` / ${language === 'he' ? 'מקדם' : 'coefficient'} ${projectedSource.providentAnnuityCoefficient}` : ''}
                        </span>
                        <span>{language === 'he' ? 'הון שהוקצה לקצבה' : 'Capital allocated to annuity'}: <strong className={isLight ? 'text-slate-700' : 'text-gray-200'}>{formatCurrency(projectedSource.providentAnnuityCapitalUsed || 0)}</strong></span>
                    </>
                )}
                {!isPension && <span>{language === 'he' ? 'יתרה שנשארת כהון' : 'Capital left invested'}: <strong className={isLight ? 'text-indigo-700' : 'text-indigo-300'}>{formatCurrency(projectedSource.amount || 0)}</strong></span>}
                <span>{language === 'he' ? 'ריבית בחישוב' : 'Return used'}: {projectedSource.appliedReturnRate ?? defaultReturnRate}%</span>
            </div>
            <div className="flex justify-end gap-2">
                <button onClick={onCancel} className={`px-2.5 py-1.5 rounded text-xs ${isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-white/10 text-gray-200 hover:bg-white/20'}`}>
                    {language === 'he' ? 'בטל' : 'Cancel'}
                </button>
                <button
                    onClick={onAdd}
                    disabled={!canSubmit}
                    className={`px-2.5 py-1.5 rounded text-xs flex items-center gap-1 ${canSubmit
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : (isLight ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white/5 text-gray-500 cursor-not-allowed')}`}
                >
                    <Check size={12} />
                    {source.id.startsWith('current_asset_')
                        ? (language === 'he' ? 'הוסף לרשימה' : 'Add to list')
                        : (language === 'he' ? 'עדכן מקור' : 'Update source')}
                </button>
            </div>
        </div>
    );
}

function SourceStatsModal({ source, sources = [], currentAge, defaultStartAge, defaultReturnRate, language, isLight, onSelectSource, onClose }) {
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(true, { constrainToViewport: true, onEscape: onClose });
    const formatCurrency = (val) => formatCurrencyUtil(val, language);
    // Compute each source's own effective target age — falls back to global only when the source has no explicit startAge
    const effectiveStartAge = parseFloat(source.startAge) || defaultStartAge;
    const baseProjection = projectCurrentPensionSource({ ...source, startAge: effectiveStartAge }, currentAge, effectiveStartAge, defaultReturnRate);
    const baseRate = Number(baseProjection.appliedReturnRate ?? defaultReturnRate) || 0;
    const [rateStep, setRateStep] = useState(1);
    const [rateMin, setRateMin] = useState(() => Math.round((baseRate - 4) * 10) / 10);
    const [rateMax, setRateMax] = useState(() => Math.round((baseRate + 4) * 10) / 10);
    const [activeMetric, setActiveMetric] = useState('balance');
    const baseCoefficient = baseProjection.appliedCoefficient || baseProjection.providentAnnuityCoefficient || 240;
    const coefficients = [...new Set([180, 200, 220, baseCoefficient, 240, 260, 280]
        .map(coefficient => Math.round(Number(coefficient))))]
        .filter(coefficient => coefficient > 0)
        .sort((a, b) => a - b);
    const displayName = language === 'he' ? source.name : (source.nameEn || source.name);
    const hasManualCoefficient = parseFloat(source.currentAsset?.coefficient) > 0;
    const showCoefficientSensitivity = source.currentAsset?.kind === 'pension' && !hasManualCoefficient;
    const statsSources = sources.filter(item => item.currentAsset);
    const isBaseRate = (rate) => Math.abs(Number(rate) - Number(baseProjection.appliedReturnRate ?? baseRate)) < 0.0001;
    const isBaseCoefficient = (coefficient) => Math.abs(Number(coefficient) - Number(baseProjection.appliedCoefficient ?? baseCoefficient)) < 0.0001;

    useEffect(() => {
        setRateMin(Math.round((baseRate - 4) * 10) / 10);
        setRateMax(Math.round((baseRate + 4) * 10) / 10);
        setRateStep(1);
        setActiveMetric('balance');
    }, [source.id, baseRate, effectiveStartAge]);

    const rates = (() => {
        const step = Math.max(0.1, Number(rateStep) || 1);
        const min = Math.min(Number(rateMin), Number(rateMax));
        const max = Math.max(Number(rateMin), Number(rateMax));
        const values = [];
        for (let value = min; value <= max + 0.0001 && values.length < 17; value += step) {
            values.push(Math.round(value * 10) / 10);
        }
        values.push(Math.round(baseRate * 10) / 10);
        return [...new Set(values)].sort((a, b) => a - b);
    })();

    const projectWith = (returnRate, coefficient) => projectCurrentPensionSource({
        ...source,
        startAge: effectiveStartAge,
        currentAsset: {
            ...source.currentAsset,
            returnRate,
            ...(coefficient ? { coefficient } : {})
        }
    }, currentAge, effectiveStartAge, defaultReturnRate);
    const formatCompact = (value) => {
        const amount = Math.abs(Number(value) || 0);
        const prefix = language === 'he' ? '₪' : '$';
        if (amount >= 1000000) return `${prefix}${(Number(value) / 1000000).toFixed(amount >= 10000000 ? 1 : 2)}M`;
        if (amount >= 1000) return `${prefix}${Math.round(Number(value) / 1000)}K`;
        return `${prefix}${Math.round(Number(value)).toLocaleString()}`;
    };
    const rateRows = rates.map(rate => ({ rate, projected: projectWith(rate) }));
    const heatmapRows = showCoefficientSensitivity
        ? coefficients.map(coefficient => rates.map(rate => ({ rate, coefficient, projected: projectWith(rate, coefficient) })))
        : [];
    const heatValues = heatmapRows.flat().map(cell => cell.projected.amount || 0);
    const heatMin = Math.min(...heatValues, 0);
    const heatMax = Math.max(...heatValues, 1);
    const heatColor = (value) => {
        const ratio = heatMax === heatMin ? 0.6 : (value - heatMin) / (heatMax - heatMin);
        const hue = 170 - ratio * 18;
        const lightness = isLight ? 84 - ratio * 34 : 28 + ratio * 20;
        return `hsl(${hue} 76% ${lightness}%)`;
    };
    const textColor = isLight ? '#475569' : '#cbd5e1';
    const gridColor = isLight ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.18)';
    const chartLabelColor = isLight ? '#334155' : '#cbd5e1';
    const makeBarData = (rows, label, valueGetter, highlightGetter) => ({
        labels: rows.map(row => row.label),
        datasets: [{
            label,
            data: rows.map(valueGetter),
            backgroundColor: rows.map(row => highlightGetter(row) ? 'rgba(250, 204, 21, 0.82)' : 'rgba(45, 212, 191, 0.72)'),
            borderColor: rows.map(row => highlightGetter(row) ? 'rgb(250, 204, 21)' : 'rgb(52, 211, 153)'),
            borderWidth: rows.map(row => highlightGetter(row) ? 3 : 1),
            borderRadius: 4,
            categoryPercentage: 0.68,
            barPercentage: 0.62
        }]
    });
    const makeBarOptions = (rows, currentText) => ({
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: { padding: { top: 32, left: 4, right: 4 } },
        plugins: {
            legend: { display: false },
            tooltip: {
                rtl: language === 'he',
                textDirection: language === 'he' ? 'rtl' : 'ltr',
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y || 0)}`,
                    title: (items) => rows[items[0].dataIndex]?.isCurrent
                        ? `${items[0].label} (${currentText})`
                        : items[0].label
                }
            },
            datalabels: {
                anchor: 'end',
                align: 'top',
                offset: 6,
                clamp: true,
                clip: false,
                textAlign: 'center',
                color: (ctx) => rows[ctx.dataIndex]?.isCurrent ? '#facc15' : chartLabelColor,
                font: { weight: '700', size: 10 },
                formatter: (value) => formatCompact(value)
            }
        },
        scales: {
            x: {
                ticks: {
                    color: (ctx) => rows[ctx.index]?.isCurrent ? '#facc15' : textColor,
                    font: (ctx) => rows[ctx.index]?.isCurrent ? { size: 12, weight: '900' } : { size: 12, weight: '700' }
                },
                grid: { display: false }
            },
            y: {
                beginAtZero: true,
                ticks: { color: textColor, callback: (value) => formatCompact(value) },
                grid: { color: gridColor }
            }
        }
    });
    const balanceRows = rateRows.map(row => ({
        ...row,
        label: `${row.rate}%`,
        isCurrent: isBaseRate(row.rate)
    }));
    const annuityRows = rateRows.map(row => ({
        ...row,
        label: `${row.rate}%`,
        isCurrent: isBaseRate(row.rate)
    }));
    const coefficientRows = showCoefficientSensitivity
        ? coefficients.map(coefficient => ({
            coefficient,
            label: String(coefficient),
            isCurrent: isBaseCoefficient(coefficient),
            projected: projectWith(baseProjection.appliedReturnRate ?? baseRate, coefficient)
        }))
        : [];
    const chartData = {
        labels: balanceRows.map(row => row.label),
        datasets: [{
            label: language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final balance, no deposits',
            data: balanceRows.map(row => row.projected.projectedBalance || 0),
            backgroundColor: balanceRows.map(row => row.isCurrent ? 'rgba(250, 204, 21, 0.82)' : 'rgba(45, 212, 191, 0.72)'),
            borderColor: balanceRows.map(row => row.isCurrent ? 'rgb(250, 204, 21)' : 'rgb(52, 211, 153)'),
            borderWidth: balanceRows.map(row => row.isCurrent ? 3 : 1),
            borderRadius: 4,
            categoryPercentage: 0.68,
            barPercentage: 0.62
        }]
    };
    const chartOptions = makeBarOptions(balanceRows, language === 'he' ? 'נוכחי' : 'current');
    const annuityChartData = makeBarData(
        annuityRows,
        language === 'he' ? 'קצבה חודשית' : 'Monthly annuity',
        row => row.projected.amount || 0,
        row => row.isCurrent
    );
    const annuityChartOptions = makeBarOptions(annuityRows, language === 'he' ? 'נוכחי' : 'current');
    const coefficientChartData = makeBarData(
        coefficientRows,
        language === 'he' ? 'קצבה חודשית' : 'Monthly annuity',
        row => row.projected.amount || 0,
        row => row.isCurrent
    );
    const coefficientChartOptions = makeBarOptions(coefficientRows, language === 'he' ? 'מקדם בסיס' : 'base coefficient');

    const canShowAnnuity = !baseProjection.isLumpSum && baseProjection.amount > 0;
    const metricOptions = [
        { value: 'balance', label: language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final balance, no deposits' },
        ...(canShowAnnuity ? [{ value: 'annuity', label: language === 'he' ? 'קצבה לפי ריבית' : 'Annuity by return' }] : []),
        ...(showCoefficientSensitivity ? [{ value: 'coefficient', label: language === 'he' ? 'קצבה לפי מקדם' : 'Annuity by coefficient' }] : [])
    ];
    const selectedMetric = metricOptions.some(option => option.value === activeMetric) ? activeMetric : 'balance';
    const activeRows = selectedMetric === 'coefficient' ? coefficientRows : selectedMetric === 'annuity' ? annuityRows : balanceRows;
    const activeLabel = metricOptions.find(option => option.value === selectedMetric)?.label || metricOptions[0].label;
    const activeValueGetter = selectedMetric === 'balance'
        ? (row) => row.projected.projectedBalance || 0
        : (row) => row.projected.amount || 0;
    const activeChartData = makeBarData(activeRows, activeLabel, activeValueGetter, row => row.isCurrent);
    const activeChartOptions = makeBarOptions(activeRows, language === 'he' ? 'נוכחי' : 'current');
    const activeAvgChange = activeRows.slice(1).reduce((sum, row, index) => (
        sum + Math.abs(activeValueGetter(row) - activeValueGetter(activeRows[index]))
    ), 0) / Math.max(activeRows.length - 1, 1);
    const activeCurrentValue = activeRows.find(row => row.isCurrent);

    return ReactDOM.createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center bg-black/85 p-4"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                className={`w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-2xl border shadow-2xl ${isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-gradient-to-br from-gray-900 to-blue-900 border-white/30 text-white'}`}
                style={dragStyle}
                onClick={e => e.stopPropagation()}
                dir={language === 'he' ? 'rtl' : 'ltr'}
            >
                <div
                    className={`flex items-center justify-between gap-3 p-3 border-b cursor-grab active:cursor-grabbing ${isLight ? 'bg-white border-slate-200' : 'bg-white/5 border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="min-w-0">
                        <h3 className={`text-sm font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {language === 'he' ? 'סטטיסטיקת מקור צובר' : 'Accumulating Source Statistics'}
                        </h3>
                        <p className={`text-xs truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{displayName}</p>
                    </div>
                    <button onClick={onClose} className={`p-1.5 rounded ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-gray-300'}`}>
                        <X size={16} />
                    </button>
                </div>
                {statsSources.length > 1 && (
                    <div className={`px-4 py-3 border-b overflow-x-auto custom-scrollbar ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <div className="flex gap-2 min-w-max">
                            {statsSources.map(item => {
                                const itemName = language === 'he' ? item.name : (item.nameEn || item.name);
                                const isActive = item.id === source.id;
                                return (
                                    <button
                                        key={item.id}
                                        onClick={() => onSelectSource?.(item)}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${isActive
                                            ? (isLight ? 'bg-sky-100 border-sky-300 text-sky-800' : 'bg-sky-500/25 border-sky-400/40 text-sky-100')
                                            : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                                    >
                                        {itemName}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
                <div className={`px-4 py-3 border-b ${isLight ? 'bg-slate-100/70 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                    <div className="flex flex-wrap gap-4 items-end">
                        <div className="flex-1 min-w-[190px]">
                            <label className={`block text-xs font-semibold mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {language === 'he' ? 'פרמטר' : 'Parameter'}
                            </label>
                            <CustomSelect
                                value={selectedMetric}
                                onChange={(value) => setActiveMetric(value)}
                                options={metricOptions}
                                className="w-full"
                            />
                        </div>
                        <label className={`w-24 text-xs font-semibold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span className="block mb-1">{language === 'he' ? 'מינימום' : 'Minimum'}</span>
                            <input
                                type="number"
                                value={rateMin}
                                step={rateStep}
                                onChange={(e) => setRateMin(parseFloat(e.target.value) || 0)}
                                disabled={selectedMetric === 'coefficient'}
                                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold text-end ${selectedMetric === 'coefficient' ? 'opacity-50 cursor-not-allowed' : ''} ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                            />
                        </label>
                        <label className={`w-24 text-xs font-semibold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span className="block mb-1">{language === 'he' ? 'מקסימום' : 'Maximum'}</span>
                            <input
                                type="number"
                                value={rateMax}
                                step={rateStep}
                                onChange={(e) => setRateMax(parseFloat(e.target.value) || 0)}
                                disabled={selectedMetric === 'coefficient'}
                                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold text-end ${selectedMetric === 'coefficient' ? 'opacity-50 cursor-not-allowed' : ''} ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                            />
                        </label>
                        <label className={`w-24 text-xs font-semibold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span className="block mb-1">{language === 'he' ? 'צעד' : 'Step'}</span>
                            <select
                                value={rateStep}
                                onChange={(e) => setRateStep(parseFloat(e.target.value))}
                                disabled={selectedMetric === 'coefficient'}
                                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold ${selectedMetric === 'coefficient' ? 'opacity-50 cursor-not-allowed' : ''} ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-800 border-white/20 text-white'}`}
                            >
                                <option value={0.5}>0.5%</option>
                                <option value={1}>1%</option>
                                <option value={2}>2%</option>
                            </select>
                        </label>
                        <div className={`rounded-full border px-3 py-2 text-sm font-bold text-center ${isLight ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-sky-500/15 border-sky-400/30 text-sky-100'}`}>
                            {language === 'he' ? 'ריבית בסיס' : 'Base rate'}: {baseProjection.appliedReturnRate ?? baseRate}%
                        </div>
                    </div>
                </div>
                <div className={`p-3 overflow-y-auto custom-scrollbar scrollbar-right max-h-[72vh] space-y-3 ${isLight ? 'bg-white' : 'bg-transparent'}`}>
                    <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'סכום נוכחי' : 'Current'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(source.currentAsset.balance)}</div>
                        </div>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'גיל יעד' : 'Target age'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{effectiveStartAge}</div>
                        </div>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'סכום בסיס ללא הפקדות' : 'Base final, no deposits'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(baseProjection.projectedBalance || 0)}</div>
                        </div>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'ריבית בסיס' : 'Base return'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{baseProjection.appliedReturnRate ?? 0}%</div>
                        </div>
                    </div>

                    <div>
                        <div className={`flex items-center justify-between text-sm ${isLight ? 'text-slate-500' : 'text-gray-400'} px-1 md:px-0`}>
                            <div className="flex items-center gap-2">
                                <div className={`flex items-center justify-center w-5 h-5 rounded-full ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-900/50 text-blue-400'}`}>
                                    <span className="text-xs font-bold">Σ</span>
                                </div>
                                <span className="font-medium">
                                    {language === 'he' ? 'ממוצע שינוי לצעד' : 'Average change'}: <span className="font-bold">{formatCompact(activeAvgChange)}</span>
                                </span>
                            </div>
                            {activeCurrentValue && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="w-3 h-3 bg-yellow-400 rounded-sm"></span>
                                    <span className="font-medium">
                                        {language === 'he' ? 'ערך נוכחי' : 'Current value'}: <span className="font-bold">{activeCurrentValue.label}</span>
                                    </span>
                                </div>
                            )}
                        </div>
                        <div className="h-72 mt-2" dir="ltr">
                            <Bar data={activeChartData} options={activeChartOptions} plugins={[ChartDataLabels]} />
                        </div>
                    </div>

                    {false && (
                    <>
                    <div className="hidden">
                        <h4 className={`text-xs font-semibold mb-2 ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                            {language === 'he' ? 'השפעת ריבית על סכום סופי ללא הפקדות' : 'Return sensitivity, no deposits'}
                        </h4>
                        <div className={`mb-3 rounded-xl p-3 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                            <div className="h-64" dir="ltr">
                                <Bar data={chartData} options={chartOptions} plugins={[ChartDataLabels]} />
                            </div>
                        </div>
                        {!baseProjection.isLumpSum && baseProjection.amount > 0 && (
                            <div className={`mb-3 rounded-xl p-3 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                                <h4 className={`text-xs font-semibold mb-2 ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                                    {language === 'he' ? 'השפעת ריבית על הקצבה החודשית' : 'Return impact on monthly annuity'}
                                </h4>
                                <div className="h-56" dir="ltr">
                                    <Bar data={annuityChartData} options={annuityChartOptions} plugins={[ChartDataLabels]} />
                                </div>
                            </div>
                        )}
                        <div className={`hidden overflow-x-auto rounded-lg border ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                            <table className="w-full min-w-[420px] text-xs">
                                <thead className={isLight ? 'bg-slate-50 text-slate-500' : 'bg-white/5 text-gray-400'}>
                                    <tr>
                                        <th className="p-2 text-start">{language === 'he' ? 'ריבית' : 'Return'}</th>
                                        <th className="p-2 text-start">{language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final balance, no deposits'}</th>
                                        <th className="p-2 text-start">{language === 'he' ? 'קצבה/סכום חודשי' : 'Monthly amount'}</th>
                                    </tr>
                                </thead>
                                <tbody className={isLight ? 'text-slate-700' : 'text-gray-200'}>
                                    {rates.map(rate => {
                                        const projected = projectWith(rate);
                                        return (
                                            <tr key={rate} className={isLight ? 'border-t border-slate-100' : 'border-t border-white/10'}>
                                                <td className="p-2 font-semibold">{rate}%</td>
                                                <td className="p-2">{formatCurrency(projected.projectedBalance || 0)}</td>
                                                <td className="p-2">{projected.isLumpSum ? '—' : formatCurrency(projected.amount || 0)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {showCoefficientSensitivity && (
                        <div>
                            <h4 className={`text-xs font-semibold mb-2 ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                                {language === 'he' ? 'השפעת מקדם על פנסיה ללא מקדם מובטח' : 'Coefficient sensitivity'}
                            </h4>
                            <div className={`mb-3 rounded-xl p-3 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                                <h4 className={`text-xs font-semibold mb-2 ${isLight ? 'text-slate-800' : 'text-gray-100'}`}>
                                    {language === 'he' ? 'גרף השפעת מקדם על הקצבה' : 'Coefficient impact on monthly annuity'}
                                </h4>
                                <div className="h-56" dir="ltr">
                                    <Bar data={coefficientChartData} options={coefficientChartOptions} plugins={[ChartDataLabels]} />
                                </div>
                            </div>
                            <div className={`mb-3 overflow-x-auto rounded-xl p-3 ${isLight ? 'bg-slate-50 border border-slate-200' : 'bg-white/5 border border-white/10'}`}>
                                <div className="min-w-[560px]">
                                    <div className="grid gap-1 mb-1" style={{ gridTemplateColumns: `72px repeat(${rates.length}, minmax(72px, 1fr))` }}>
                                        <div />
                                        {rates.map(rate => (
                                            <div key={rate} className={`text-center text-xs font-bold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{rate}%</div>
                                        ))}
                                    </div>
                                    <div className="grid gap-1" style={{ gridTemplateColumns: `72px repeat(${rates.length}, minmax(72px, 1fr))` }}>
                                        {heatmapRows.map((row, rowIndex) => (
                                            <React.Fragment key={coefficients[rowIndex]}>
                                                <div className={`flex items-center justify-center rounded-md text-xs font-bold ${isLight ? 'bg-slate-200 text-slate-700' : 'bg-slate-950 text-gray-300'}`}>
                                                    {coefficients[rowIndex]}
                                                </div>
                                                {row.map(cell => {
                                                    const isBaseCell = cell.rate === baseProjection.appliedReturnRate && cell.coefficient === baseProjection.appliedCoefficient;
                                                    return (
                                                        <div
                                                            key={`${cell.rate}-${cell.coefficient}`}
                                                            className={`min-h-14 rounded-md flex items-center justify-center text-sm font-bold ${isBaseCell ? 'ring-4 ring-blue-500' : ''}`}
                                                            style={{ backgroundColor: heatColor(cell.projected.amount || 0), color: isLight ? '#0f172a' : '#f8fafc' }}
                                                            title={`${cell.rate}% / ${cell.coefficient}: ${formatCurrency(cell.projected.amount || 0)}`}
                                                        >
                                                            {formatCompact(cell.projected.amount || 0)}
                                                        </div>
                                                    );
                                                })}
                                            </React.Fragment>
                                        ))}
                                    </div>
                                    <div className={`mt-2 text-xs text-center ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {language === 'he' ? 'שורות: מקדם | עמודות: ריבית שנתית' : 'Rows: coefficient | Columns: annual return'}
                                    </div>
                                </div>
                            </div>
                            <div className={`hidden overflow-x-auto rounded-lg border ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                                <table className="w-full min-w-[420px] text-xs">
                                    <thead className={isLight ? 'bg-slate-50 text-slate-500' : 'bg-white/5 text-gray-400'}>
                                        <tr>
                                            <th className="p-2 text-start">{language === 'he' ? 'מקדם' : 'Coefficient'}</th>
                                            <th className="p-2 text-start">{language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final balance, no deposits'}</th>
                                            <th className="p-2 text-start">{language === 'he' ? 'קצבה חודשית' : 'Monthly annuity'}</th>
                                        </tr>
                                    </thead>
                                    <tbody className={isLight ? 'text-slate-700' : 'text-gray-200'}>
                                        {coefficients.map(coefficient => {
                                            const projected = projectWith(baseProjection.appliedReturnRate ?? 0, coefficient);
                                            return (
                                                <tr key={coefficient} className={isLight ? 'border-t border-slate-100' : 'border-t border-white/10'}>
                                                    <td className="p-2 font-semibold">{coefficient}</td>
                                                    <td className="p-2">{formatCurrency(projected.projectedBalance || 0)}</td>
                                                    <td className="p-2">{formatCurrency(projected.amount || 0)}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                    </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}

/**
 * Age Milestone Summary Card
 */
/** One small line under a number: the part from plan savings and the part from pension capital sources (never cut) */
// wrap: when the line does not fit its cell, the second part moves to a line of its own (nothing is cut)
function SplitLines({ savings, sources, language, isLight, formatCurrency, testId, wrap = false }) {
    const muted = isLight ? 'text-slate-500' : 'text-gray-400';
    const strong = isLight ? 'text-slate-700' : 'text-gray-200';
    const part = (label, value) => (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span>{label}</span>
            <bdi className={`font-semibold ${strong}`}>{formatCurrency(value)}</bdi>
        </span>
    );
    return (
        <div data-testid={testId} className={`mt-0.5 flex items-baseline ${wrap ? 'flex-wrap gap-x-2' : 'gap-1 whitespace-nowrap'} text-[9px] leading-3 tabular-nums ${muted}`}>
            {part(language === 'he' ? 'צבירה' : 'Savings', savings)}
            {!wrap && <span aria-hidden="true">·</span>}
            {part(language === 'he' ? 'מקורות' : 'Sources', sources)}
        </div>
    );
}

function MilestoneSummary({ milestone, range161d = null, reserveRangeSpace = false, showCapitalSplit = false, t, language, isLight, pensionInterestRate }) {
    const formatCurrency = (val) => formatCurrencyUtil(val, language);

    const { age, income, accumulatedCapital, capitalFromSavings = accumulatedCapital || 0, capitalFromSources = 0, capitalBreakdown = [], monthlyDeficit, monthlySurplus, ageAtDepletion } = milestone;
    const isPositive = monthlySurplus > 0 || monthlyDeficit === 0;
    const incomeSourcesByAmount = [...income.sources].sort((a, b) =>
        (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0)
    );
    const interestOnlyMonthly = Math.round((accumulatedCapital || 0) * (pensionInterestRate / 100) / 12);
    const totalCombinedMonthly = (income.totalNet || 0) + interestOnlyMonthly;
    // Split of the capital / interest: savings accumulated in the plan vs pension capital sources
    const interestFromSavings = Math.round((capitalFromSavings || 0) * (pensionInterestRate / 100) / 12);
    const interestFromSources = interestOnlyMonthly - interestFromSavings;

    const fmtCompact = (val) => {
        const n = Math.round(val || 0);
        const abs = Math.abs(n);
        if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
        if (abs >= 100_000) return `${Math.round(n / 1_000)}K`;
        return n.toLocaleString();
    };
    const currencySym = language === 'he' ? '₪' : '$';

    // reserve=false: no empty placeholder line (used where the savings/sources split sits right under the number)
    const renderRange = (minVal, maxVal, reserve = reserveRangeSpace) => {
        const hasRange = range161d && minVal != null && maxVal != null && Math.abs(maxVal - minVal) >= 2;
        if (!hasRange && !reserve) return null;
        const lo = hasRange ? Math.min(minVal, maxVal) : 0;
        const hi = hasRange ? Math.max(minVal, maxVal) : 0;
        return (
            <div
                dir="ltr"
                title={hasRange ? `${formatCurrency(lo)} – ${formatCurrency(hi)}` : undefined}
                className={`text-[9.5px] leading-3 h-3 mt-0.5 truncate tabular-nums ${language === 'he' ? 'text-right' : 'text-left'} ${hasRange ? (isLight ? 'text-slate-400' : 'text-gray-400/80') : 'invisible select-none'}`}
            >
                {hasRange ? `${currencySym}${fmtCompact(lo)}–${fmtCompact(hi)}` : '\u00A0'}
            </div>
        );
    };

    return (
        <div className={`h-full flex flex-col rounded-xl border overflow-hidden ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/5 border-white/10'}`}>
            {/* Card Header */}
            <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 border-b ${isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                <div className="flex items-center gap-2">
                    <span className={`text-base font-bold tabular-nums ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {t('age') || 'גיל'} {age}
                    </span>
                </div>
                <div className={`px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${isPositive
                    ? (isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300')
                    : (isLight ? 'bg-rose-100 text-rose-700' : 'bg-rose-500/20 text-rose-300')
                    }`}>
                    {isPositive
                        ? (monthlySurplus > 0 ? `+${formatCurrency(monthlySurplus)}${t('perMonth') || '/חו׳'}` : t('balanced') || 'מאוזן')
                        : `-${formatCurrency(monthlyDeficit)}${t('perMonth') || '/חו׳'}`
                    }
                </div>
            </div>

            {/* Card Body */}
            <div className={`flex-1 flex flex-col p-3.5 ${isLight ? 'bg-white' : 'bg-black/15'}`}>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-3 text-sm tabular-nums">
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('accumulatedCapitalAtAge') || 'הון צבור'}</div>
                        <div className={`font-bold ${isLight ? 'text-indigo-700' : 'text-indigo-400'}`}>{formatCurrency(accumulatedCapital || 0)}</div>
                        {renderRange(range161d?.minCap, range161d?.maxCap, reserveRangeSpace && !showCapitalSplit)}
                        {showCapitalSplit && (
                            <SplitLines testId="capital-split" savings={capitalFromSavings} sources={capitalFromSources} language={language} isLight={isLight} formatCurrency={formatCurrency} />
                        )}
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('totalGrossPension') || 'ברוטו'}</div>
                        <div className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{formatCurrency(income.totalGross)}</div>
                        {renderRange(range161d?.minGross, range161d?.maxGross)}
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-purple-600' : 'text-purple-400'}`}>{t('totalNetPension') || 'נטו'}</div>
                        <div className={`text-base font-bold leading-tight ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>{formatCurrency(income.totalNet)}</div>
                        {renderRange(range161d?.minNet, range161d?.maxNet)}
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('effectiveTaxRate') || 'מס אפקטיבי'}</div>
                        <div className={`font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>{income.effectiveTaxRate}%</div>
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('capitalLastsUntil') || 'הון יספיק עד גיל'}</div>
                        <div className={`font-bold ${ageAtDepletion ? (isLight ? 'text-orange-600' : 'text-orange-400') : (isLight ? 'text-emerald-600' : 'text-emerald-400')}`}>
                            {ageAtDepletion ? ageAtDepletion : '∞'}
                        </div>
                    </div>
                    <div>
                        <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{t('interestOnlyIncome') || 'קצבה מריבית בלבד'}</div>
                        <div className={`font-semibold ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                            {formatCurrency(interestOnlyMonthly)}
                            <span className="text-[10px] opacity-70 ms-1">({pensionInterestRate}%)</span>
                        </div>
                        {renderRange(range161d?.minInt, range161d?.maxInt, reserveRangeSpace && !showCapitalSplit)}
                        {showCapitalSplit && (
                            <SplitLines wrap testId="interest-split" savings={interestFromSavings} sources={interestFromSources} language={language} isLight={isLight} formatCurrency={formatCurrency} />
                        )}
                    </div>
                </div>

                {/* Combined Total Monthly Income (Net Pension + Interest-Only from Capital) */}
                <div
                    title={language === 'he'
                        ? [`קצבה נטו: ${formatCurrency(income.totalNet)}`, ...(showCapitalSplit
                            ? [`ריבית מהצבירה: ${formatCurrency(interestFromSavings)}`, `ריבית ממקורות הוניים: ${formatCurrency(interestFromSources)}`]
                            : [`ריבית מההון: ${formatCurrency(interestOnlyMonthly)}`])].join('\n')
                        : [`Net pension: ${formatCurrency(income.totalNet)}`, ...(showCapitalSplit
                            ? [`Interest on savings: ${formatCurrency(interestFromSavings)}`, `Interest on capital sources: ${formatCurrency(interestFromSources)}`]
                            : [`Interest on capital: ${formatCurrency(interestOnlyMonthly)}`])].join('\n')}
                    className={`mt-2.5 px-3 py-1.5 min-h-[44px] rounded-lg border flex items-center justify-between gap-2 tabular-nums ${isLight
                    ? 'bg-cyan-50/70 border-cyan-200/80 text-cyan-950'
                    : 'bg-cyan-500/10 border-cyan-400/25 text-cyan-100'}`}>
                    <div className="min-w-0">
                        <div className={`text-[11px] font-medium truncate ${isLight ? 'text-cyan-800' : 'text-cyan-300'}`}>
                            {language === 'he' ? 'סה״כ קצבאות (נטו + מריבית)' : 'Total monthly (net + interest)'}
                        </div>
                        {range161d && Math.abs(range161d.maxCombined - range161d.minCombined) >= 2 && (
                            <div className={`text-[9.5px] leading-3 truncate ${isLight ? 'text-cyan-700/80' : 'text-cyan-300/75'}`}>
                                {formatCurrency(range161d.minCombined)}–{formatCurrency(range161d.maxCombined)}
                            </div>
                        )}
                    </div>
                    <div className={`text-base font-bold shrink-0 ${isLight ? 'text-cyan-900' : 'text-white'}`}>
                        {formatCurrency(totalCombinedMonthly)}
                        <span className="text-[10px] font-normal opacity-75 ms-0.5">{t('perMonth') || '/חו׳'}</span>
                    </div>
                </div>

                {/* Income Test Warning - HIDDEN as per user request */}

                {income.sources.length > 0 && (
                    <div className={`mt-3.5 pt-3 border-t ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                        <div className={`text-[11px] font-medium mb-2 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {t('activeIncomeSources') || 'מקורות הכנסה פעילים'}:
                        </div>
                        <div className="flex flex-wrap gap-1.5" dir={language === 'he' ? 'rtl' : 'ltr'}>
                            {incomeSourcesByAmount.map(source => (
                                <span key={source.id} className={`text-xs px-2 py-1 rounded-md tabular-nums ${isLight ? 'bg-slate-100 text-slate-700 border border-slate-200/80' : 'bg-white/10 text-gray-200'}`}>
                                    {language === 'he' ? source.name : (source.nameEn || source.name)}: <span className="font-semibold">{formatCurrency(source.amount)}</span>
                                </span>
                            ))}
                        </div>
                    </div>
                )}

                {capitalBreakdown.length > 0 && (
                    <div className={`mt-3 pt-3 border-t ${isLight ? 'border-slate-100' : 'border-white/10'}`}>
                        <div className={`text-[11px] font-medium mb-2 ${isLight ? 'text-amber-700' : 'text-amber-400/90'}`}>
                            {language === 'he'
                                ? `פירוט קצבה מריבית בלבד (${pensionInterestRate}% מהון צבור):`
                                : `Interest-only breakdown (${pensionInterestRate}% of capital):`}
                        </div>
                        <div className="space-y-1 text-xs tabular-nums" dir={language === 'he' ? 'rtl' : 'ltr'}>
                            {capitalBreakdown.map(item => {
                                const monthlyInterest = Math.round((item.amount || 0) * (pensionInterestRate / 100) / 12);
                                return (
                                    <div key={item.id} className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md ${isLight ? 'bg-amber-50/70 text-slate-700 border border-amber-100' : 'bg-amber-500/10 text-gray-200 border border-amber-500/15'}`}>
                                        <span className="truncate font-medium">
                                            {language === 'he' ? item.name : (item.nameEn || item.name)}
                                            <span className={`ms-1.5 text-[10px] font-normal ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                ({formatCurrency(item.amount)})
                                            </span>
                                        </span>
                                        <span className={`shrink-0 font-bold ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                                            {formatCurrency(monthlyInterest)}{t('perMonth') || '/חו׳'}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

const AVATAR_COLORS = ['#1D4ED8','#0891B2','#059669','#B91C1C','#D97706','#7C3AED','#BE185D','#0369A1','#047857','#92400E'];
function companyAvatarColor(name) {
    if (!name) return AVATAR_COLORS[0];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xFFFF;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function CompanyLogo({ company, className = 'w-6 h-6' }) {
    const logoUrl = getCompanyLogoUrl(company);
    const initial = company ? company.trim().charAt(0) : '?';
    const color = companyAvatarColor(company);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [logoUrl]);

    if (logoUrl && !failed) {
        return (
            <span
                className={`${className} inline-flex shrink-0 items-center justify-center overflow-hidden rounded bg-white p-[2px] ring-1 ring-black/5`}
                title={company}
            >
                <img
                    src={logoUrl}
                    alt=""
                    className="block h-full w-full object-contain"
                    onError={() => setFailed(true)}
                />
            </span>
        );
    }
    return (
        <span
            className={`${className} inline-flex items-center justify-center rounded font-bold text-white text-[10px] shrink-0`}
            style={{ backgroundColor: color }}
            title={company}
        >
            {initial}
        </span>
    );
}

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
