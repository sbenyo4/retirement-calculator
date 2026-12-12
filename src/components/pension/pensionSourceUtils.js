import { TrendingUp, Shield, Building, Coins, Landmark } from 'lucide-react';
import { normalizeDateToISO } from '../../utils/dateUtils';

/**
 * Income Source Type Icons
 */
export const INCOME_TYPE_ICONS = {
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

export const getCurrentAssetLabel = (kind, language) =>
    CURRENT_ASSET_LABELS[kind]?.[language === 'he' ? 'he' : 'en'] || CURRENT_ASSET_LABELS.pension[language === 'he' ? 'he' : 'en'];

export function getTodayDateString() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function formatCurrentAssetDate(dateString, language) {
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

export function getCurrentAssetEditKey(source) {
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

export function getDisplayedPensionCoefficient(source) {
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

export function buildCalculatedSourceDraft(source, defaultReturnRate, currentAge) {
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

export function formatPercentValue(value) {
    if (value === null || value === undefined || isNaN(Number(value))) return '—';
    return `${Number(value).toFixed(2)}%`;
}

export function formatYearsValue(value) {
    const years = Number(value) || 0;
    return Math.abs(years - Math.round(years)) < 0.05 ? String(Math.round(years)) : years.toFixed(1);
}
