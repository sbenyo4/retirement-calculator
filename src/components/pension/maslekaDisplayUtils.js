import { addImpliedRatesToMaslekaSummary, MASLEKA_CATEGORIES, projectMaslekaSummaryToYears } from '../../utils/maslekaParser';

export function formatMaslekaCurrency(value, language) {
    const amount = Number(value) || 0;
    return new Intl.NumberFormat(language === 'he' ? 'he-IL' : 'en-US', {
        style: 'currency',
        currency: 'ILS',
        maximumFractionDigits: 0
    }).format(amount);
}

export const MASLEKA_RATE_OPTIONS = Array.from({ length: 8 }, (_, index) => String(index + 3));
export const DEFAULT_OFFICIAL_RETIREMENT_AGE = 67;
export const DEFAULT_MANAGER_INSURANCE_AGE = 67;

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

export function getMaslekaCompanyFilterOption(company, language = 'he') {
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

export function projectMaslekaProductAtCustomRate(product, annualRate, targetYears, selectedDepositYears) {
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

function getMaslekaDisplaySummary(summary, currentAge, retirementAge, selectedYears = null) {
    if (!summary) return null;
    const yearsToRetirement = Math.max(0, (parseFloat(retirementAge) || 0) - (parseFloat(currentAge) || 0));
    const summaryWithRates = addImpliedRatesToMaslekaSummary(summary, yearsToRetirement);
    return projectMaslekaSummaryToYears(summaryWithRates, selectedYears ?? yearsToRetirement);
}

export function getMaslekaDisplaySummaryByTargetAges(summary, currentAge, officialRetirementAge, managerInsuranceAge, selectedYears = null) {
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
