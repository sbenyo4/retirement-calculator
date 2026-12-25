import { describe, it, expect, vi, afterEach } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { getRetirementStartYear, computeDualCurve } from '../safeBucketRecommendation';
import {
    calculateNationalInsurance,
    calculatePensionTax,
    calculateIncomeAtAge,
    calculateRetirementIncomeSummary,
    calculateForm161dOptimization,
} from '../pensionCalculator';
import {
    GLOBAL_PENSION_FIELD_ENTRIES,
    GLOBAL_PENSION_INPUT_KEYS,
    extractGlobalPensionFromDoc,
    mergeGlobalPensionFields,
    stripGlobalPensionFields,
} from '../pensionFields';
import { WITHDRAWAL_STRATEGIES } from '../../constants';

const BASE_INPUTS = {
    currentAge: 45,
    retirementStartAge: 65,
    retirementEndAge: 90,
    currentSavings: 1_000_000,
    monthlyContribution: 5_000,
    annualReturnRate: 6,
    inflationRate: 0,
    taxRate: 25,
    monthlyNetIncomeDesired: 15_000,
    enableBuckets: false,
    bucketSafeRate: 3,
    bucketSurplusRate: 7,
    withdrawalStrategy: WITHDRAWAL_STRATEGIES.FIXED,
};

afterEach(() => {
    vi.useRealTimers();
});

describe('Financial Invariants — Self-Consistency', () => {
    const matrix = [
        { taxRate: 0,  annualReturnRate: 0, accumYears: 0  },
        { taxRate: 0,  annualReturnRate: 6, accumYears: 15 },
        { taxRate: 15, annualReturnRate: 5, accumYears: 20 },
        { taxRate: 25, annualReturnRate: 0, accumYears: 20 },
        { taxRate: 25, annualReturnRate: 7, accumYears: 30 },
    ];

    it.each(matrix)(
        'surplus > 0 implies portfolio does not deplete early (tax=$taxRate%, ret=$annualReturnRate%, accum=$accumYears y)',
        ({ taxRate, annualReturnRate, accumYears }) => {
            const probe = calculateRetirementProjection({
                ...BASE_INPUTS,
                currentAge: 60 - accumYears,
                retirementStartAge: 60,
                retirementEndAge: 90,
                currentSavings: 500_000,
                monthlyContribution: 0,
                annualReturnRate,
                taxRate,
                monthlyNetIncomeDesired: 10_000,
                enableBuckets: false,
            });

            if (probe.surplus > 1_000) {
                expect(probe.ranOutAtAge).toBeNull();
            }
            if (probe.ranOutAtAge !== null && probe.ranOutAtAge < 89) {
                expect(probe.surplus).toBeLessThan(0);
            }
        }
    );

    it.each(matrix)(
        'withdrawing maxSustainableNetWithdrawal ends near ₪0 without early depletion (tax=$taxRate%, ret=$annualReturnRate%, accum=$accumYears y)',
        ({ taxRate, annualReturnRate, accumYears }) => {
            const base = calculateRetirementProjection({
                ...BASE_INPUTS,
                currentAge: 60 - accumYears,
                retirementStartAge: 60,
                retirementEndAge: 90,
                currentSavings: 500_000,
                monthlyContribution: 0,
                annualReturnRate,
                taxRate,
                monthlyNetIncomeDesired: 10_000,
                enableBuckets: false,
            });

            const maxW = base.maxSustainableNetWithdrawal;
            expect(Number.isFinite(maxW)).toBe(true);
            expect(maxW).toBeGreaterThan(0);

            // 0.1% below max sustainable withdrawal must survive to retirementEndAge
            const safeRun = calculateRetirementProjection({
                ...BASE_INPUTS,
                currentAge: 60 - accumYears,
                retirementStartAge: 60,
                retirementEndAge: 90,
                currentSavings: 500_000,
                monthlyContribution: 0,
                annualReturnRate,
                taxRate,
                monthlyNetIncomeDesired: maxW * 0.999,
                enableBuckets: false,
            });
            expect(safeRun.ranOutAtAge).toBeNull();
            expect(safeRun.balanceAtEnd).toBeGreaterThanOrEqual(0);
            expect(safeRun.balanceAtEnd).toBeLessThan(base.balanceAtRetirement * 0.01);

            // 0.1% above max sustainable withdrawal must deplete the portfolio
            const overRun = calculateRetirementProjection({
                ...BASE_INPUTS,
                currentAge: 60 - accumYears,
                retirementStartAge: 60,
                retirementEndAge: 90,
                currentSavings: 500_000,
                monthlyContribution: 0,
                annualReturnRate,
                taxRate,
                monthlyNetIncomeDesired: maxW * 1.001,
                enableBuckets: false,
            });
            expect(overRun.balanceAtEnd).toBeLessThanOrEqual(1);
        }
    );
});

describe('Financial Invariants — Monotonicity', () => {
    it('higher savings, higher contribution, higher return -> >= balanceAtEnd; higher tax or withdrawal -> <= balanceAtEnd', () => {
        const base = calculateRetirementProjection(BASE_INPUTS);

        const moreSavings = calculateRetirementProjection({ ...BASE_INPUTS, currentSavings: BASE_INPUTS.currentSavings + 250_000 });
        expect(moreSavings.balanceAtEnd).toBeGreaterThanOrEqual(base.balanceAtEnd);

        const moreContrib = calculateRetirementProjection({ ...BASE_INPUTS, monthlyContribution: BASE_INPUTS.monthlyContribution + 1_000 });
        expect(moreContrib.balanceAtRetirement).toBeGreaterThan(base.balanceAtRetirement);
        expect(moreContrib.balanceAtEnd).toBeGreaterThanOrEqual(base.balanceAtEnd);

        const higherReturn = calculateRetirementProjection({ ...BASE_INPUTS, annualReturnRate: BASE_INPUTS.annualReturnRate + 1 });
        expect(higherReturn.balanceAtEnd).toBeGreaterThanOrEqual(base.balanceAtEnd);

        const higherTax = calculateRetirementProjection({ ...BASE_INPUTS, taxRate: 30 });
        expect(higherTax.totalTaxPaid).toBeGreaterThanOrEqual(base.totalTaxPaid);
        expect(higherTax.balanceAtEnd).toBeLessThanOrEqual(base.balanceAtEnd);

        const higherWithdrawal = calculateRetirementProjection({ ...BASE_INPUTS, monthlyNetIncomeDesired: BASE_INPUTS.monthlyNetIncomeDesired + 2_000 });
        expect(higherWithdrawal.balanceAtEnd).toBeLessThanOrEqual(base.balanceAtEnd);
    });
});

describe('Cross-Date Stability (Jan 1, Jun 15, Dec 31)', () => {
    const testDates = [
        { label: 'Jan 1',  date: new Date(2026, 0, 1) },
        { label: 'Jun 15', date: new Date(2026, 5, 15) },
        { label: 'Dec 31', date: new Date(2026, 11, 31) },
    ];

    it.each(testDates)(
        'getRetirementStartYear matches first decumulation year and pure crash never beats no-crash on $label',
        ({ date }) => {
            vi.useFakeTimers();
            vi.setSystemTime(date);

            const bucketInputs = {
                ...BASE_INPUTS,
                currentAge: 50,
                retirementStartAge: 60,
                retirementEndAge: 85,
                enableBuckets: true,
                bucketSafeRate: 2.5,
                bucketSurplusRate: 7,
            };

            const retStartYear = getRetirementStartYear(bucketInputs, date);
            const proj = calculateRetirementProjection(bucketInputs);
            const firstDecumRow = proj.history.find(h => h.phase === 'decumulation');
            expect(firstDecumRow).toBeDefined();
            // First recorded decumulation row is at month 12 of retirement (or depletion), so its calendarYear >= retStartYear
            expect(firstDecumRow.calendarYear).toBeGreaterThanOrEqual(retStartYear);

            // Pure negative 2-year crash [-35%, -10%] followed by normal returns MUST NOT beat no-crash
            const pureCrashPreset = {
                id: 'pure_crash',
                depth: -35,
                recovery: 2,
                shape: 'linear',
                mode: 'rate',
                historicalRates: [-35, -10],
            };

            const curve = computeDualCurve({
                inputs: bucketInputs,
                totalRetYears: 25,
                autoCapped: 1_500_000,
                amountForYears: (y) => Math.round(y * 100_000),
                drawMode: 'weak',
                weakOrder: 'chronological',
                stressPreset: pureCrashPreset,
                retirementStartYear: retStartYear,
            });

            expect(curve.length).toBeGreaterThan(0);
            for (const pt of curve) {
                expect(pt.stressEnd).toBeLessThanOrEqual(pt.normalEnd + 1);
            }
        }
    );
});

describe('Israeli Tax & Pension Law Golden Cases (2026)', () => {
    it('Section 9A exemption equals full pension up to effectiveMaxMonthly and is monotonically non-decreasing', () => {
        const pensions = [2_000, 5_422, 6_000, 9_430, 15_000, 25_000];
        let prevExemption = 0;
        for (const p of pensions) {
            const res = calculatePensionTax(p, 0, null, 67, 67);
            expect(res.exemptionAmount).toBe(Math.min(p, 5422));
            expect(res.exemptionAmount).toBeGreaterThanOrEqual(prevExemption);
            prevExemption = res.exemptionAmount;
        }
    });

    it('Bituach Leumi enforces Amendment 200 seniority (2%/yr from yr 1, max 50%) and Section 248 deferral cap at age 70', () => {
        expect(calculateNationalInsurance(67, 1, { officialRetirementAge: 67 }, 'single').seniorityBonusPercent).toBe(2);
        expect(calculateNationalInsurance(67, 15, { officialRetirementAge: 67 }, 'single').seniorityBonusPercent).toBe(30);
        expect(calculateNationalInsurance(67, 25, { officialRetirementAge: 67 }, 'single').seniorityBonusPercent).toBe(50);
        expect(calculateNationalInsurance(67, 40, { officialRetirementAge: 67 }, 'single').seniorityBonusPercent).toBe(50);

        // Deferral stops at age 70 regardless of claim age
        expect(calculateNationalInsurance(70, 30, { officialRetirementAge: 67, niStartAge: 70, niQualifiedDeferralYears: 3 }, 'single').deferralBonusPercent).toBe(15);
        expect(calculateNationalInsurance(75, 30, { officialRetirementAge: 67, niStartAge: 75, niQualifiedDeferralYears: 8 }, 'single').deferralBonusPercent).toBe(15);
        // Aging without deferral claim never adds phantom deferral bonus
        expect(calculateNationalInsurance(75, 30, { officialRetirementAge: 67 }, 'single').deferralBonusPercent).toBe(0);
    });

    it('Form 161d clamping matches across optimizer, income-at-age, and summary', () => {
        const pastExemptSeverance = 400_000;
        const requestedCommutation = 800_000; // exceeds remaining basket (975,960 - 540,000 = 435,960)
        const opt = calculateForm161dOptimization({
            monthlyGrossPension: 12_000,
            pastExemptSeverance,
            commutationAmount: requestedCommutation,
            commutationSource: 'pension',
        });
        expect(opt.effectiveCommutation).toBe(5422 * 180 - pastExemptSeverance * 1.35);

        const params = {
            officialRetirementAge: 67,
            form161d: { pastExemptSeverance, commutationAmount: requestedCommutation, commutationSource: 'pension' },
        };
        const sources = [{ id: 'p1', type: 'pension', amount: 12_000, startAge: 67, isTaxable: true, enabled: true }];
        const at67 = calculateIncomeAtAge(sources, 67, params);
        expect(at67.qualifiedPension).toBeCloseTo(12_000 - opt.effectiveCommutation / 200, 1);

        const summary = calculateRetirementIncomeSummary({
            incomeSources: sources,
            retirementStartAge: 67,
            retirementEndAge: 67,
            capital: 0,
            monthlyExpenses: 10_000,
            parameters: params,
        });
        const commEntry = summary.milestones.find(m => m.age === 67)?.capitalBreakdown?.find(i => i.id === 'form161d_commutation');
        expect(commEntry?.amount).toBe(opt.effectiveCommutation);
    });
});

describe('Global Pension Single Source of Truth — Round-Trip', () => {
    it('preserves every global pension field across doc extract -> merge -> profile strip -> re-merge', () => {
        const pensionDoc = {
            sources: [{ id: 'p1', type: 'pension', amount: 9000 }],
            interestRate: 4.2,
            rateStartAge: 70,
            officialRetirementAge: 67,
            managerInsuranceAge: 60,
            form161d: { pastExemptSeverance: 50_000, commutationAmount: 100_000, commutationSource: 'provident' },
            aiInsight: { summary: 'Looks good' },
            maslekaSummary: { total: { currentBalance: 750_000 } },
        };

        const extracted = extractGlobalPensionFromDoc(pensionDoc);
        expect(Object.keys(extracted).sort()).toEqual([...GLOBAL_PENSION_INPUT_KEYS].sort());
        expect(GLOBAL_PENSION_FIELD_ENTRIES.length).toBe(GLOBAL_PENSION_INPUT_KEYS.length);

        const hydrated = mergeGlobalPensionFields({ currentAge: 50, monthlyNetIncomeDesired: 20_000 }, extracted);
        for (const key of GLOBAL_PENSION_INPUT_KEYS) {
            expect(hydrated[key]).toEqual(extracted[key]);
        }

        // Stripping for per-profile save must remove ALL global pension keys
        const stripped = stripGlobalPensionFields(hydrated);
        for (const key of GLOBAL_PENSION_INPUT_KEYS) {
            expect(stripped[key]).toBeUndefined();
        }
        expect(stripped.currentAge).toBe(50);

        // Partial update omitting global fields must preserve every one of them
        const partialUpdated = mergeGlobalPensionFields({ currentAge: 51 }, hydrated, { onlyIfMissing: true });
        for (const key of GLOBAL_PENSION_INPUT_KEYS) {
            expect(partialUpdated[key]).toEqual(extracted[key]);
        }
    });
});

describe('Zero-NaN Stress Matrix across All Withdrawal Strategies & Bucket Modes', () => {
    const strategies = Object.values(WITHDRAWAL_STRATEGIES);
    const now = new Date();
    // Life event dates use the engine's {year, month} shape (strings are silently ignored)
    const thisMonth = { year: now.getFullYear(), month: now.getMonth() + 1 };
    const lastYear = { year: now.getFullYear() - 1, month: now.getMonth() + 1 };
    const futureYear = { year: now.getFullYear() + 12, month: 6 };

    it.each(strategies)('produces finite non-NaN outputs for strategy=%s with and without buckets and life events', (strategy) => {
        for (const enableBuckets of [false, true]) {
            const res = calculateRetirementProjection({
                ...BASE_INPUTS,
                currentAge: 55,
                retirementStartAge: 60,
                retirementEndAge: 85,
                enableBuckets,
                withdrawalStrategy: strategy,
                bucketSafeAmount: enableBuckets ? 300_000 : null,
                bucketSafeRefill: enableBuckets,
                lifeEvents: [
                    { id: 'e1', type: 'incomeChange', monthlyChange: 2000, startDate: lastYear, endDate: thisMonth, enabled: true },
                    { id: 'e2', type: 'oneTimeExpense', amount: 150_000, startDate: futureYear, enabled: true },
                    { id: 'e3', type: 'oneTimeIncome', amount: 50_000, startDate: futureYear, enabled: true },
                ],
            });

            expect(Number.isFinite(res.balanceAtRetirement)).toBe(true);
            expect(Number.isFinite(res.balanceAtEnd)).toBe(true);
            expect(Number.isFinite(res.totalTaxPaid)).toBe(true);
            expect(Number.isFinite(res.surplus)).toBe(true);
            expect(Number.isNaN(res.maxSustainableNetWithdrawal)).toBe(false);
            for (const row of res.history) {
                expect(Number.isFinite(row.balance)).toBe(true);
            }

            // Guard: the life events must actually be applied (a hollow test would pass either way)
            const noEvents = calculateRetirementProjection({
                ...BASE_INPUTS,
                currentAge: 55,
                retirementStartAge: 60,
                retirementEndAge: 85,
                enableBuckets,
                withdrawalStrategy: strategy,
                bucketSafeAmount: enableBuckets ? 300_000 : null,
                bucketSafeRefill: enableBuckets,
                lifeEvents: [],
            });
            expect(res.accumulatedWithdrawals + res.totalTaxPaid)
                .not.toBeCloseTo(noEvents.accumulatedWithdrawals + noEvents.totalTaxPaid, 0);
        }
    });
});
