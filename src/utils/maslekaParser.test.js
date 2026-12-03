import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { addImpliedRatesToMaslekaSummary, parseMaslekaWorkbook, projectMaslekaSummaryToYears } from './maslekaParser';

function createWorkbookBuffer() {
    const rows = [
        [
            'שם מוצר',
            'שם חברה מנהלת',
            'מספר פוליסה',
            'סטטוס',
            'סך הכל חיסכון',
            'תחנת משיכה קרובה',
            'חיסכון צפוי לגיל פרישה לא כולל פרמיות',
            'קיצבה חודשית לגיל פרישה לא כולל פרמיות',
            'חיסכון צפוי לגיל פרישה',
            'קיצבה חודשית לגיל פרישה',
            'שיעור פנסיה זקנה צפויה',
            'שיעור דמי ניהול מהפקדות',
            'שיעור דמי ניהול שנתי מחיסכון צבור',
            'תשואה מתחילת השנה',
            'הפקדות חוסך',
            'הפקדות מעסיק',
            'סוג מוצר',
            'תאריך נכונות נתונים'
        ],
        ['פנסיה חדשה מקיפה', 'חברה א', '1', 'פעיל', 100000, '', 150000, 800, 220000, 1200, 0, 1, 0.2, 5, 100, 200, '', '4/30/2026'],
        ['קופת גמל', 'חברה ב', '2', 'פעיל', 50000, '', 70000, 0, 90000, 0, 0, 0, 0.5, 7, 50, 50, '', '4/30/2026'],
        ['קופת גמל להשקעה', 'חברה ג', '3', 'פעיל', 25000, '', 25000, 0, 25000, 0, 0, 0, 0.6, 4, 0, 0, '', '4/30/2026'],
        ['פוליסת ביטוח חיים משולב חיסכון', 'חברה ד', '4', 'פעיל', 40000, '', 60000, 300, 80000, 400, 0, 0, 0.7, 3, 0, 100, 'עדיף', '4/30/2026']
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'פרטי המוצרים שלי');
    return XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
}

describe('parseMaslekaWorkbook', () => {
    it('summarizes pension, provident, investment provident, and managers insurance', async () => {
        const parsed = await parseMaslekaWorkbook(createWorkbookBuffer(), '2026-05-27');
        const byKey = Object.fromEntries(parsed.categories.map(category => [category.key, category]));

        expect(parsed.products).toHaveLength(4);
        expect(parsed.asOfDate).toBe('2026-05-27');
        expect(byKey.newPensionFunds.projectedWithContribAnnuity).toBe(1200);
        expect(byKey.providentFunds.projectedWithContribBalance).toBe(90000);
        expect(byKey.investmentProvident.currentBalance).toBe(25000);
        expect(byKey.insuranceCompanies.projectedNoContribAnnuity).toBe(300);
        expect(parsed.total.monthlyDeposits).toBe(500);
    });

    it('calculates implied no-deposit and with-deposit annual rates', async () => {
        const parsed = addImpliedRatesToMaslekaSummary(await parseMaslekaWorkbook(createWorkbookBuffer()), 10);
        const pension = parsed.categories.find(category => category.key === 'newPensionFunds');

        expect(pension.impliedNoDepositRate).toBeCloseTo(4.14, 1);
        expect(pension.impliedWithDepositRate).toBeGreaterThan(0);
        expect(parsed.products[0].impliedNoDepositRate).toBeCloseTo(pension.impliedNoDepositRate, 5);
    });

    it('projects retirement balances using a selected number of additional deposit years', async () => {
        const parsed = addImpliedRatesToMaslekaSummary(await parseMaslekaWorkbook(createWorkbookBuffer()), 10);
        const projected = projectMaslekaSummaryToYears(parsed, 5);

        expect(projected.selectedYearsToRetirement).toBe(5);
        expect(projected.selectedDepositYears).toBe(5);
        expect(projected.total.projectedNoContribBalance).toBeCloseTo(parsed.total.projectedNoContribBalance, 0);
        expect(projected.total.projectedWithContribBalance).toBeGreaterThan(projected.total.projectedNoContribBalance);
        expect(projected.total.projectedWithContribBalance).toBeLessThan(parsed.total.projectedWithContribBalance);
        expect(projected.categories[0].projectedWithContribAnnuity).toBeGreaterThan(0);
    });

    it('uses zero additional deposit years as stopping deposits today', async () => {
        const parsed = addImpliedRatesToMaslekaSummary(await parseMaslekaWorkbook(createWorkbookBuffer()), 10);
        const projected = projectMaslekaSummaryToYears(parsed, 0);

        expect(projected.selectedYearsToRetirement).toBe(0);
        expect(projected.selectedDepositYears).toBe(0);
        expect(projected.total.projectedNoContribBalance).toBe(parsed.total.projectedNoContribBalance);
        expect(projected.total.projectedWithContribBalance).toBe(parsed.total.projectedNoContribBalance);
        expect(projected.total.projectedWithContribAnnuity).toBe(parsed.total.projectedNoContribAnnuity);
    });

    it('also recalculates the target year instead of returning raw file values', async () => {
        const parsed = addImpliedRatesToMaslekaSummary(await parseMaslekaWorkbook(createWorkbookBuffer()), 10);
        const projected = projectMaslekaSummaryToYears(parsed, 10);

        expect(projected.total.selectedDepositYears).toBe(10);
        expect(projected.total.projectedNoContribBalance).toBe(parsed.total.projectedNoContribBalance);
        expect(projected.total.projectedWithContribBalance).toBe(parsed.total.projectedWithContribBalance);
        expect(projected.total.projectedWithContribAnnuity).toBe(parsed.total.projectedWithContribAnnuity);
    });

    it('converts percentage-formatted Excel cells (0.005 -> 0.5%) without altering plain numbers', async () => {
        const headers = [
            'שם מוצר',
            'שם חברה מנהלת',
            'מספר פוליסה',
            'סטטוס',
            'סך הכל חיסכון',
            'חיסכון צפוי לגיל פרישה לא כולל פרמיות',
            'חיסכון צפוי לגיל פרישה',
            'שיעור דמי ניהול מהפקדות',
            'שיעור דמי ניהול שנתי מחיסכון צבור',
            'תשואה מתחילת השנה'
        ];
        const rows = [
            headers,
            ['פנסיה חדשה מקיפה', 'חברה א', '10', 'פעיל', 100000, 150000, 220000, 0.02, 0.005, 0.114],
            ['קופת גמל', 'חברה ב', '20', 'פעיל', 50000, 70000, 90000, 1.5, 0.4, 8.2]
        ];
        const sheet = XLSX.utils.aoa_to_sheet(rows);
        // Apply Excel percentage number format to row 2 (index 1), cols 7, 8, 9
        sheet['H2'].z = '0.00%';
        sheet['I2'].z = '0.00%';
        sheet['J2'].z = '0.00%';

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, sheet, 'פרטי המוצרים שלי');
        const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });

        const parsed = await parseMaslekaWorkbook(buffer);
        expect(parsed.products).toHaveLength(2);
        // Percentage-formatted cells converted from decimal to percent points
        expect(parsed.products[0].feesFromDeposits).toBeCloseTo(2, 5);
        expect(parsed.products[0].feesFromBalance).toBeCloseTo(0.5, 5);
        expect(parsed.products[0].yearlyReturn).toBeCloseTo(11.4, 5);
        // Plain unformatted numeric cells preserved as-is
        expect(parsed.products[1].feesFromDeposits).toBeCloseTo(1.5, 5);
        expect(parsed.products[1].feesFromBalance).toBeCloseTo(0.4, 5);
        expect(parsed.products[1].yearlyReturn).toBeCloseTo(8.2, 5);
    });

    it('filters out summary/total rows (סה"כ) to prevent double-counting (H8)', async () => {
        const rows = [
            [
                'שם מוצר',
                'סך הכל חיסכון',
                'חיסכון צפוי לגיל פרישה לא כולל פרמיות',
                'חיסכון צפוי לגיל פרישה'
            ],
            ['פנסיה חדשה מקיפה', 300000, 400000, 500000],
            ['קופת גמל', 200000, 250000, 300000],
            ['סה"כ', 500000, 650000, 800000],
            ['Total', 500000, 650000, 800000]
        ];
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'פרטי המוצרים שלי');
        const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });

        const parsed = await parseMaslekaWorkbook(buffer);
        expect(parsed.products).toHaveLength(2);
        expect(parsed.total.currentBalance).toBe(500000);
    });
});
