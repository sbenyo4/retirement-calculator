import { normalizeDateToISO } from './dateUtils.js';

const PRODUCTS_SHEET = 'פרטי המוצרים שלי';

const HEADERS = {
    productName: 'שם מוצר',
    company: 'שם חברה מנהלת',
    policy: 'מספר פוליסה',
    status: 'סטטוס',
    currentBalance: 'סך הכל חיסכון',
    projectedNoContribBalance: 'חיסכון צפוי לגיל פרישה לא כולל פרמיות',
    projectedNoContribAnnuity: 'קיצבה חודשית לגיל פרישה לא כולל פרמיות',
    projectedWithContribBalance: 'חיסכון צפוי לגיל פרישה',
    projectedWithContribAnnuity: 'קיצבה חודשית לגיל פרישה',
    yearlyReturn: 'תשואה מתחילת השנה',
    employeeDeposit: 'הפקדות חוסך',
    employerDeposit: 'הפקדות מעסיק',
    feesFromDeposits: 'שיעור דמי ניהול מהפקדות',
    feesFromBalance: 'שיעור דמי ניהול שנתי מחיסכון צבור',
    dataDate: 'תאריך נכונות נתונים',
    productSubtype: 'סוג מוצר'
};

export const MASLEKA_CATEGORIES = [
    { key: 'newPensionFunds', labelHe: 'קרנות פנסיה חדשות', labelEn: 'New pension funds', color: '#4DBDB5' },
    { key: 'insuranceCompanies', labelHe: 'חברות ביטוח', labelEn: 'Insurance companies', color: '#F5C242' },
    { key: 'providentFunds', labelHe: 'קופות גמל', labelEn: 'Provident funds', color: '#F15A52' },
    { key: 'studyFunds', labelHe: 'קרנות השתלמות', labelEn: 'Study funds', color: '#55B95A' },
    { key: 'investmentProvident', labelHe: 'גמל להשקעה', labelEn: 'Investment provident', color: '#7C3AED' },
    { key: 'other', labelHe: 'אחר', labelEn: 'Other', color: '#64748B' }
];

const COMPANY_LOGO_DOMAINS = [
    { pattern: /מגדל/,               domain: 'migdal.co.il' },
    { pattern: /כלל/,                domain: 'clalbit.co.il' },
    { pattern: /הראל/,               domain: 'harel-ins.co.il' },
    { pattern: /מנורה/,              domain: 'menoramivt.co.il' },
    { pattern: /אקסלנס/,             domain: 'excellence.co.il' },
    { pattern: /מיטב/,               domain: 'meitav.co.il' },
    { pattern: /אנליסט/,             domain: 'analyst.co.il' },
    { pattern: /^מור|מור קופות/,    domain: 'more-inv.co.il' },
    { pattern: /ביטוח ישיר|IDI/i,   domain: 'direct.co.il' },
    { pattern: /פסגות/,              domain: 'psagot.co.il' },
    { pattern: /אלטשולר/,            domain: 'as-invest.co.il' },
    { pattern: /ילין/,               domain: 'ylbm.co.il' },
    { pattern: /גאון/,               domain: 'gaon-capital.co.il' },
    { pattern: /אינפיניטי/,          domain: 'infinity-invest.co.il' },
    { pattern: /ווסט/,               domain: 'west-invest.co.il' },
    { pattern: /הפניקס/,             domain: 'phoenix.co.il' },
];

const LOCAL_COMPANY_LOGOS = [
    { pattern: /מגדל|migdal/i, path: '/company-logos/migdal.svg?v=4' },
    { pattern: /כלל|clal/i, path: '/company-logos/clal.svg?v=3' },
    { pattern: /מיטב|meitav/i, path: '/company-logos/meitav.svg?v=3' },
    { pattern: /מור|more/i, path: '/company-logos/more.svg?v=5' },
    { pattern: /אנליסט|analyst/i, path: '/company-logos/analyst.svg?v=6' },
    { pattern: /הפניקס|phoenix|fnx/i, path: '/company-logos/phoenix.svg?v=4' },
];

export function getLocalCompanyLogoUrl(companyName) {
    if (!companyName) return null;
    const normalized = String(companyName).trim();
    const entry = LOCAL_COMPANY_LOGOS.find(e => e.pattern.test(normalized));
    return entry ? entry.path : null;
}

export function getCompanyLogoDomain(companyName) {
    if (!companyName) return null;
    const entry = COMPANY_LOGO_DOMAINS.find(e => e.pattern.test(companyName));
    return entry ? entry.domain : null;
}

export function getCompanyLogoUrl(companyName) {
    const localLogoUrl = getLocalCompanyLogoUrl(companyName);
    if (localLogoUrl) return localLogoUrl;

    const domain = getCompanyLogoDomain(companyName);
    if (!domain) return null;
    return `https://logo.clearbit.com/${domain}`;
}

const numberValue = (value) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const cleaned = value.replace(/[,\s₪%]/g, '');
        const parsed = parseFloat(cleaned);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
};

const textValue = (value) => String(value ?? '').trim();

const getRowValue = (row, indexByHeader, header) => row[indexByHeader[header]];

const getRowCellByAliases = (row, indexByHeader, aliases) => {
    for (const h of aliases) {
        if (indexByHeader[h] !== undefined) {
            const colIndex = indexByHeader[h];
            const val = row[colIndex];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
                return { value: val, colIndex };
            }
        }
    }
    return { value: undefined, colIndex: undefined };
};

const percentValue = (XLSX, sheet, sheetRowIndex, sheetColIndex, rawValue) => {
    if (sheet && sheetRowIndex != null && sheetColIndex != null) {
        const cell = sheet[XLSX.utils.encode_cell({ r: sheetRowIndex, c: sheetColIndex })];
        if (cell && cell.t === 'n' && Number.isFinite(cell.v)) {
            const hasPercentFormat =
                (typeof cell.z === 'string' && cell.z.includes('%')) ||
                (typeof cell.w === 'string' && cell.w.includes('%'));
            if (hasPercentFormat) {
                return Math.round(cell.v * 100 * 1e6) / 1e6;
            }
        }
    }
    return numberValue(rawValue);
};

const DEPOSIT_FEE_HEADER_ALIASES = [
    HEADERS.feesFromDeposits,
    'שיעור דמי ניהול מפרמיה',
    'שיעור דמי ניהול מהפקדה',
    'דמי ניהול מהפקדות',
    'דמי ניהול מפרמיה',
];

const BALANCE_FEE_HEADER_ALIASES = [
    HEADERS.feesFromBalance,
    'שיעור דמי ניהול מחיסכון צבור',
    'שיעור דמי ניהול מצבירה',
    'דמי ניהול מצבירה',
];

const classifyProduct = (productName, productSubtype) => {
    const name = `${productName || ''} ${productSubtype || ''}`;
    if (/גמל להשקעה/.test(name)) return 'investmentProvident';
    if (/פנסיה/.test(name)) return 'newPensionFunds';
    if (/ביטוח חיים משולב חיסכון|ביטוח|מנהלים|עדיף|מגדלור|פוליס/.test(name)) return 'insuranceCompanies';
    if (/קרן השתלמות|השתלמות/.test(name)) return 'studyFunds';
    if (/קופת גמל/.test(name)) return 'providentFunds';
    return 'other';
};

const createEmptySummary = (category) => ({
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
    products: []
});

const weightedAverage = (rows, valueKey, weightKey = 'currentBalance') => {
    const weightedRows = rows
        .map(row => ({ value: numberValue(row[valueKey]), weight: numberValue(row[weightKey]) }))
        .filter(row => Number.isFinite(row.value) && row.weight > 0);
    const totalWeight = weightedRows.reduce((sum, row) => sum + row.weight, 0);
    if (!totalWeight) return null;
    return weightedRows.reduce((sum, row) => sum + row.value * row.weight, 0) / totalWeight;
};

export function calculateNoDepositRate(currentBalance, projectedBalance, yearsToRetirement) {
    const pv = numberValue(currentBalance);
    const fv = numberValue(projectedBalance);
    const years = numberValue(yearsToRetirement);
    if (pv <= 0 || fv <= 0 || years <= 0) return null;
    return (Math.pow(fv / pv, 1 / years) - 1) * 100;
}

export function calculateWithDepositRate(currentBalance, monthlyDeposit, projectedBalance, yearsToRetirement) {
    const pv = numberValue(currentBalance);
    const pmt = numberValue(monthlyDeposit);
    const fv = numberValue(projectedBalance);
    const years = numberValue(yearsToRetirement);
    const months = Math.max(1, Math.round(years * 12));

    if ((pv <= 0 && pmt <= 0) || fv <= 0 || years <= 0) return null;
    if (pmt <= 0) return calculateNoDepositRate(pv, fv, years);

    const futureValue = (monthlyRate) => {
        if (Math.abs(monthlyRate) < 1e-10) return pv + pmt * months;
        return pv * Math.pow(1 + monthlyRate, months) +
            pmt * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate);
    };

    let low = -0.95 / 12;
    let high = 0.5 / 12;
    while (futureValue(high) < fv && high < 10) {
        high *= 2;
    }

    for (let i = 0; i < 80; i += 1) {
        const mid = (low + high) / 2;
        if (futureValue(mid) < fv) low = mid;
        else high = mid;
    }

    const monthlyRate = (low + high) / 2;
    return (Math.pow(1 + monthlyRate, 12) - 1) * 100;
}

export function addImpliedRatesToMaslekaSummary(summary, yearsToRetirement) {
    const addRates = (entry) => {
        const impliedNoDepositRate = calculateNoDepositRate(
            entry.currentBalance,
            entry.projectedNoContribBalance,
            yearsToRetirement
        );
        const hasDepositsWithoutProjectionUplift =
            numberValue(entry.monthlyDeposits) > 0 &&
            numberValue(entry.projectedWithContribBalance) <= numberValue(entry.projectedNoContribBalance);

        return {
            ...entry,
            impliedNoDepositRate,
            impliedWithDepositRate: hasDepositsWithoutProjectionUplift
                ? null
                : calculateWithDepositRate(
                    entry.currentBalance,
                    entry.monthlyDeposits,
                    entry.projectedWithContribBalance,
                    yearsToRetirement
                )
        };
    };

    return {
        ...summary,
        yearsToRetirement,
        products: summary.products.map(addRates),
        categories: summary.categories.map(addRates),
        total: addRates(summary.total)
    };
}

function futureValueWithMonthlyDeposit(currentBalance, monthlyDeposit, annualRate, years) {
    const pv = numberValue(currentBalance);
    const pmt = numberValue(monthlyDeposit);
    const projectedYears = numberValue(years);
    const rate = Number.isFinite(annualRate) ? annualRate / 100 : 0;
    const months = Math.max(0, Math.round(projectedYears * 12));

    if (months <= 0) return pv;

    const monthlyRate = Math.pow(1 + rate, 1 / 12) - 1;
    if (Math.abs(monthlyRate) < 1e-10) return pv + pmt * months;

    return pv * Math.pow(1 + monthlyRate, months) +
        pmt * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate);
}

function growBalance(currentBalance, annualRate, years) {
    const balance = numberValue(currentBalance);
    const projectedYears = numberValue(years);
    const rate = Number.isFinite(annualRate) ? annualRate / 100 : 0;
    if (projectedYears <= 0) return balance;
    return balance * Math.pow(1 + rate, projectedYears);
}

function projectMaslekaEntryForDepositYears(entry, selectedDepositYears, targetYears) {
    const depositYears = Math.max(0, Math.min(numberValue(selectedDepositYears), numberValue(targetYears)));
    const remainingYears = Math.max(0, numberValue(targetYears) - depositYears);
    const noDepositRate = Number.isFinite(entry.impliedNoDepositRate) ? entry.impliedNoDepositRate : 0;
    const withDepositRate = Number.isFinite(entry.impliedWithDepositRate)
        ? entry.impliedWithDepositRate
        : noDepositRate;
    const targetYearsValue = numberValue(targetYears);
    const projectedNoContribBalance = numberValue(entry.projectedNoContribBalance);
    const noContribAnnuityRatio = numberValue(entry.projectedNoContribBalance) > 0
        ? numberValue(entry.projectedNoContribAnnuity) / numberValue(entry.projectedNoContribBalance)
        : 0;
    const withContribAnnuityRatio = numberValue(entry.projectedWithContribBalance) > 0
        ? numberValue(entry.projectedWithContribAnnuity) / numberValue(entry.projectedWithContribBalance)
        : noContribAnnuityRatio;

    if (depositYears <= 0) {
        return {
            ...entry,
            selectedDepositYears: 0,
            projectedNoContribBalance,
            projectedNoContribAnnuity: numberValue(entry.projectedNoContribAnnuity),
            projectedWithContribBalance: projectedNoContribBalance,
            projectedWithContribAnnuity: projectedNoContribBalance * noContribAnnuityRatio
        };
    }

    if (depositYears >= targetYearsValue) {
        return {
            ...entry,
            selectedDepositYears: targetYearsValue,
            projectedNoContribBalance,
            projectedNoContribAnnuity: numberValue(entry.projectedNoContribAnnuity),
            projectedWithContribBalance: numberValue(entry.projectedWithContribBalance),
            projectedWithContribAnnuity: numberValue(entry.projectedWithContribAnnuity)
        };
    }

    // If the file did not project future deposits into with-contrib balance (so impliedWithDepositRate is null
    // and projectedWithContribBalance <= projectedNoContribBalance), do not synthesize phantom deposits.
    if (!Number.isFinite(entry.impliedWithDepositRate) && numberValue(entry.projectedWithContribBalance) <= projectedNoContribBalance) {
        return {
            ...entry,
            selectedDepositYears: depositYears,
            projectedNoContribBalance,
            projectedNoContribAnnuity: numberValue(entry.projectedNoContribAnnuity),
            projectedWithContribBalance: numberValue(entry.projectedWithContribBalance),
            projectedWithContribAnnuity: numberValue(entry.projectedWithContribAnnuity)
        };
    }

    const balanceAfterDepositYears = futureValueWithMonthlyDeposit(
        entry.currentBalance,
        entry.monthlyDeposits,
        withDepositRate,
        depositYears
    );
    const projectedWithContribBalance = growBalance(balanceAfterDepositYears, noDepositRate, remainingYears);

    return {
        ...entry,
        selectedDepositYears: depositYears,
        projectedNoContribBalance,
        projectedNoContribAnnuity: projectedNoContribBalance * noContribAnnuityRatio,
        projectedWithContribBalance,
        projectedWithContribAnnuity: projectedWithContribBalance * withContribAnnuityRatio
    };
}

export function projectMaslekaSummaryToYears(summary, selectedYears) {
    if (!summary) return summary;
    const targetYears = numberValue(summary.yearsToRetirement);
    const years = Math.max(0, Math.min(numberValue(selectedYears), targetYears));

    const projectedProducts = (summary.products || []).map(entry =>
        projectMaslekaEntryForDepositYears(entry, years, targetYears)
    );

    const sumProjected = (items) => items.reduce((acc, item) => ({
        projectedNoContribBalance: acc.projectedNoContribBalance + numberValue(item.projectedNoContribBalance),
        projectedNoContribAnnuity: acc.projectedNoContribAnnuity + numberValue(item.projectedNoContribAnnuity),
        projectedWithContribBalance: acc.projectedWithContribBalance + numberValue(item.projectedWithContribBalance),
        projectedWithContribAnnuity: acc.projectedWithContribAnnuity + numberValue(item.projectedWithContribAnnuity)
    }), {
        projectedNoContribBalance: 0,
        projectedNoContribAnnuity: 0,
        projectedWithContribBalance: 0,
        projectedWithContribAnnuity: 0
    });

    const projectedCategories = (summary.categories || []).map(cat => {
        const catProducts = projectedProducts.filter(p => p.categoryKey === cat.key);
        if (catProducts.length === 0) {
            return projectMaslekaEntryForDepositYears(cat, years, targetYears);
        }
        return {
            ...cat,
            selectedDepositYears: years,
            products: catProducts,
            ...sumProjected(catProducts)
        };
    });

    const projectedTotal = projectedProducts.length > 0
        ? {
            ...summary.total,
            selectedDepositYears: years,
            ...sumProjected(projectedProducts)
        }
        : projectMaslekaEntryForDepositYears(summary.total, years, targetYears);

    return {
        ...summary,
        selectedYearsToRetirement: years,
        selectedDepositYears: years,
        products: projectedProducts,
        categories: projectedCategories,
        total: projectedTotal
    };
}

export async function parseMaslekaWorkbook(arrayBuffer, manualAsOfDate = '') {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: false, cellNF: true });
    const sheetName = workbook.SheetNames.find(name => name === PRODUCTS_SHEET) || workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
        throw new Error('לא נמצא גיליון נתונים בקובץ');
    }

    const sheetRange = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : { s: { r: 0, c: 0 } };
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (rows.length < 2) {
        throw new Error('הקובץ לא מכיל שורות מוצר');
    }

    const headerRowIndex = rows.findIndex(row => row.includes(HEADERS.productName) && row.includes(HEADERS.currentBalance));
    if (headerRowIndex < 0) {
        throw new Error('לא נמצאו כותרות מוצר צפויות של המסלקה');
    }

    const headers = rows[headerRowIndex].map(textValue);
    const indexByHeader = Object.fromEntries(headers.map((header, index) => [header, index]));

    const missing = [
        HEADERS.productName,
        HEADERS.currentBalance,
        HEADERS.projectedNoContribBalance,
        HEADERS.projectedWithContribBalance
    ].filter(header => indexByHeader[header] === undefined);
    if (missing.length > 0) {
        throw new Error(`חסרות עמודות בקובץ: ${missing.join(', ')}`);
    }

    const isSummaryRow = (name) => /^(סה["״']?כ|סך\s*הכל|סיכום|total|grand\s*total|sum)(?=$|[\s:–\-])/i.test(name);

    const products = rows.slice(headerRowIndex + 1)
        .map((row, rawIdx) => ({ row, sheetRowIndex: sheetRange.s.r + headerRowIndex + 1 + rawIdx }))
        .filter(({ row }) => {
            const name = textValue(getRowValue(row, indexByHeader, HEADERS.productName));
            return Boolean(name) && !isSummaryRow(name);
        })
        .map(({ row, sheetRowIndex }, index) => {
            const productName = textValue(getRowValue(row, indexByHeader, HEADERS.productName));
            const productSubtype = textValue(getRowValue(row, indexByHeader, HEADERS.productSubtype));
            const categoryKey = classifyProduct(productName, productSubtype);
            const employeeDeposit = numberValue(getRowValue(row, indexByHeader, HEADERS.employeeDeposit));
            const employerDeposit = numberValue(getRowValue(row, indexByHeader, HEADERS.employerDeposit));
            const yearlyReturnCol = indexByHeader[HEADERS.yearlyReturn];
            const depositFeeCell = getRowCellByAliases(row, indexByHeader, DEPOSIT_FEE_HEADER_ALIASES);
            const balanceFeeCell = getRowCellByAliases(row, indexByHeader, BALANCE_FEE_HEADER_ALIASES);

            return {
                id: `${categoryKey}_${index}_${textValue(getRowValue(row, indexByHeader, HEADERS.policy))}`,
                categoryKey,
                productName,
                productSubtype,
                company: textValue(getRowValue(row, indexByHeader, HEADERS.company)),
                policy: textValue(getRowValue(row, indexByHeader, HEADERS.policy)),
                status: textValue(getRowValue(row, indexByHeader, HEADERS.status)),
                currentBalance: numberValue(getRowValue(row, indexByHeader, HEADERS.currentBalance)),
                projectedNoContribBalance: numberValue(getRowValue(row, indexByHeader, HEADERS.projectedNoContribBalance)),
                projectedNoContribAnnuity: numberValue(getRowValue(row, indexByHeader, HEADERS.projectedNoContribAnnuity)),
                projectedWithContribBalance: numberValue(getRowValue(row, indexByHeader, HEADERS.projectedWithContribBalance)),
                projectedWithContribAnnuity: numberValue(getRowValue(row, indexByHeader, HEADERS.projectedWithContribAnnuity)),
                yearlyReturn: percentValue(
                    XLSX,
                    sheet,
                    sheetRowIndex,
                    yearlyReturnCol !== undefined ? sheetRange.s.c + yearlyReturnCol : null,
                    getRowValue(row, indexByHeader, HEADERS.yearlyReturn)
                ),
                employeeDeposit,
                employerDeposit,
                monthlyDeposits: employeeDeposit + employerDeposit,
                feesFromDeposits: percentValue(
                    XLSX,
                    sheet,
                    sheetRowIndex,
                    depositFeeCell.colIndex !== undefined ? sheetRange.s.c + depositFeeCell.colIndex : null,
                    depositFeeCell.value
                ),
                feesFromBalance: percentValue(
                    XLSX,
                    sheet,
                    sheetRowIndex,
                    balanceFeeCell.colIndex !== undefined ? sheetRange.s.c + balanceFeeCell.colIndex : null,
                    balanceFeeCell.value
                ),
                dataDate: normalizeDateToISO(getRowValue(row, indexByHeader, HEADERS.dataDate)) || textValue(getRowValue(row, indexByHeader, HEADERS.dataDate))
            };
        })
        .filter(product => product.currentBalance > 0 || product.projectedWithContribBalance > 0 || product.projectedNoContribBalance > 0);

    const summaryByCategory = Object.fromEntries(MASLEKA_CATEGORIES.map(category => [category.key, createEmptySummary(category)]));

    products.forEach(product => {
        const summary = summaryByCategory[product.categoryKey] || summaryByCategory.other;
        summary.productCount += 1;
        if (product.status === 'פעיל') summary.activeProductCount += 1;
        summary.currentBalance += product.currentBalance;
        summary.projectedNoContribBalance += product.projectedNoContribBalance;
        summary.projectedNoContribAnnuity += product.projectedNoContribAnnuity;
        summary.projectedWithContribBalance += product.projectedWithContribBalance;
        summary.projectedWithContribAnnuity += product.projectedWithContribAnnuity;
        summary.monthlyDeposits += product.monthlyDeposits;
        summary.products.push(product);
    });

    Object.values(summaryByCategory).forEach(summary => {
        summary.weightedYearlyReturn = weightedAverage(summary.products, 'yearlyReturn');
        summary.weightedFeesFromBalance = weightedAverage(summary.products, 'feesFromBalance');
    });

    const categorySummaries = MASLEKA_CATEGORIES
        .map(category => summaryByCategory[category.key])
        .filter(summary => summary.productCount > 0);

    const total = createEmptySummary({
        key: 'total',
        labelHe: 'סה"כ',
        labelEn: 'Total',
        color: '#0F172A'
    });
    products.forEach(product => {
        total.productCount += 1;
        if (product.status === 'פעיל') total.activeProductCount += 1;
        total.currentBalance += product.currentBalance;
        total.projectedNoContribBalance += product.projectedNoContribBalance;
        total.projectedNoContribAnnuity += product.projectedNoContribAnnuity;
        total.projectedWithContribBalance += product.projectedWithContribBalance;
        total.projectedWithContribAnnuity += product.projectedWithContribAnnuity;
        total.monthlyDeposits += product.monthlyDeposits;
        total.products.push(product);
    });
    total.weightedYearlyReturn = weightedAverage(products, 'yearlyReturn');
    total.weightedFeesFromBalance = weightedAverage(products, 'feesFromBalance');

    const datesFromFile = [...new Set(products.map(product => product.dataDate).filter(Boolean))];

    return {
        sheetName,
        asOfDate: manualAsOfDate || datesFromFile[0] || '',
        manualAsOfDate,
        fileDataDates: datesFromFile,
        products,
        categories: categorySummaries,
        total
    };
}
