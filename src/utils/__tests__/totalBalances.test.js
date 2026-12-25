import { describe, it, expect } from 'vitest';
import { calculateTotalBalances, computeAge67ComparisonMetrics } from '../totalBalances';

const BASE_INPUTS = {
    currentAge: 53,
    retirementStartAge: 54,
    retirementEndAge: 65,
    currentSavings: 4_500_000,
    inflationRate: 2,
    inflationModel: 'nominal',
    annualReturnRate: 6,
    pensionInterestRate: 4,
    pensionOfficialRetirementAge: 67,
    pensionIncomeSources: [
        {
            id: 'mgr',
            name: 'ביטוח מנהלים כלל',
            type: 'pension',
            startAge: 65,
            amount: 13_000,
            enabled: true,
            currentAsset: {
                kind: 'pension',
                balance: 1_500_000,
                ageAtDate: 53,
                returnRate: 4,
                coefficient: 167,
            },
        },
        {
            id: 'pen',
            name: 'פנסיה מגדל',
            type: 'pension',
            startAge: 67,
            amount: 15_000,
            enabled: true,
            currentAsset: {
                kind: 'pension',
                balance: 1_800_000,
                ageAtDate: 53,
                returnRate: 4,
                coefficient: 210,
            },
        },
        {
            id: 'study',
            name: 'קרן השתלמות',
            type: 'capital',
            startAge: 67,
            amount: 500_000,
            enabled: true,
            includedInSavings: true,
            currentAsset: {
                kind: 'provident',
                balance: 300_000,
                ageAtDate: 53,
                returnRate: 5,
            },
        },
        {
            id: 'ni',
            name: 'ביטוח לאומי',
            type: 'nationalInsurance',
            startAge: 67,
            amount: 2_800,
            enabled: true,
        },
    ],
};

const BASE_RESULTS = {
    balanceAtRetirement: 4_900_000,
    balanceAtEnd: 6_800_000,
};

// The pension at 65 pays exactly for the target, so between 65 and 67 the savings only grow
const COVERED_INPUTS = {
    ...BASE_INPUTS,
    inflationRate: 0,
    monthlyNetIncomeDesired: computeAge67ComparisonMetrics(BASE_INPUTS, { balanceAtEnd: 1 }).pensionNetAtEnd,
};

describe('calculateTotalBalances', () => {
    it('computes today, retirement, and end totals excluding sources marked includedInSavings', () => {
        const res = calculateTotalBalances({ inputs: COVERED_INPUTS, accountResults: BASE_RESULTS });

        // Liquid matches inputs/results
        expect(res.liquid.today).toBe(4_500_000);
        expect(res.liquid.retirement).toBe(4_900_000);
        expect(res.liquid.end).toBe(6_800_000);

        // Active pension sources: mgr + pen (study is excluded, ni has no capital)
        expect(res.activeSources.map((s) => s.id)).toEqual(['mgr', 'pen']);
        expect(res.excludedSources.map((s) => s.id)).toEqual(['study']);

        // Today: 1.5M + 1.8M = 3.3M (study 300K excluded)
        expect(res.pensionTotal.today).toBe(3_300_000);
        expect(res.excludedTotal.today).toBe(300_000);
        expect(res.combined.today).toBe(7_800_000);

        // At retirement (age 54): both mgr & pen still accumulating (1 year @ 4%)
        expect(res.pensionTotal.retirement).toBe(Math.round(1_500_000 * 1.04) + Math.round(1_800_000 * 1.04));

        // At end (age 65): mgr starts at 65 -> converted to annuity (0 capital); pen still accumulating (12 yrs @ 4%)
        const mgrAtEnd = res.activeSources.find((s) => s.id === 'mgr').values.end;
        const penAtEnd = res.activeSources.find((s) => s.id === 'pen').values.end;
        expect(mgrAtEnd.status).toBe('annuity');
        expect(mgrAtEnd.balance).toBe(0);
        expect(mgrAtEnd.annuityMonthly).toBeGreaterThan(0);
        expect(penAtEnd.status).toBe('accumulating');
        expect(penAtEnd.balance).toBe(Math.round(1_800_000 * Math.pow(1.04, 12)));
        expect(res.combined.end).toBe(6_800_000 + penAtEnd.balance);

        // At official pension age (67): liquid grows 2 yrs at pensionInterestRate (4%); both mgr & pen are in annuity
        expect(res.milestones.officialAge).toBe(67);
        expect(res.liquid.official).toBe(Math.round(6_800_000 * Math.pow(1.04, 2)));
        expect(res.activeSources.find((s) => s.id === 'pen').values.official.status).toBe('annuity');
        expect(res.pensionTotal.official).toBe(0);
        expect(res.combined.official).toBe(res.liquid.official);
    });

    it('shows the end age also a moment before the pension that starts then begins to pay', () => {
        const res = calculateTotalBalances({ inputs: BASE_INPUTS, accountResults: BASE_RESULTS });
        const at65 = (balance) => Math.round(balance * Math.pow(1.04, 12));
        const mgr = res.activeSources.find((s) => s.id === 'mgr').values;
        expect(res.pensionStartsAtEnd).toBe(true);
        expect(mgr.endBefore).toEqual({ status: 'accumulating', balance: at65(1_500_000), annuityMonthly: 0 });
        expect(mgr.end.status).toBe('annuity');
        expect(res.liquid.endBefore).toBe(res.liquid.end);
        expect(res.combined.endBefore).toBe(6_800_000 + at65(1_500_000) + at65(1_800_000));
        expect(res.annuityMonthlyTotal.endBefore).toBe(0);

        // Nothing starts at the end age, or it started earlier: before and after are the same
        const later = calculateTotalBalances({ inputs: { ...BASE_INPUTS, retirementEndAge: 63 }, accountResults: BASE_RESULTS });
        expect(later.pensionStartsAtEnd).toBe(false);
        expect(later.combined.endBefore).toBe(later.combined.end);
        const earlier = calculateTotalBalances({ inputs: { ...BASE_INPUTS, retirementEndAge: 66 }, accountResults: BASE_RESULTS });
        expect(earlier.pensionStartsAtEnd).toBe(false);
        expect(earlier.activeSources.find((s) => s.id === 'mgr').values.endBefore.status).toBe('annuity');
    });

    it('handles partially split early annuity sources (remaining slice keeps accumulating)', () => {
        const splitInputs = {
            ...BASE_INPUTS,
            retirementEndAge: 65,
            pensionIncomeSources: [
                {
                    id: 'pen_split',
                    name: 'פנסיה מגדל',
                    type: 'pension',
                    startAge: 60,
                    earlyClaimFraction: 0.75,
                    deferredStartAge: 67,
                    amount: 7_500,
                    enabled: true,
                    currentAsset: {
                        kind: 'pension',
                        balance: 1_800_000,
                        ageAtDate: 53,
                        returnRate: 4,
                        coefficient: 243,
                        baseStartAge: 67,
                        baseCoefficient: 210,
                    },
                },
            ],
        };

        const res = calculateTotalBalances({ inputs: splitInputs, accountResults: BASE_RESULTS });
        const endVal = res.activeSources[0].values.end;
        expect(endVal.status).toBe('partial_annuity');
        expect(endVal.remainingFraction).toBeCloseTo(0.25, 5);
        expect(endVal.balance).toBe(Math.round(1_800_000 * Math.pow(1.04, 12) * 0.25));
        expect(endVal.annuityMonthly).toBeGreaterThan(0);
    });

    it('avoids double-counting lump sums already merged into the portfolio before the plan ends', () => {
        const lumpInputs = {
            ...BASE_INPUTS,
            retirementEndAge: 65,
            pensionIncomeSources: [
                {
                    id: 'prov',
                    name: 'גמל',
                    type: 'capital',
                    startAge: 62,
                    amount: 1_000_000,
                    enabled: true,
                    currentAsset: {
                        kind: 'provident',
                        balance: 600_000,
                        ageAtDate: 53,
                        returnRate: 4,
                    },
                },
            ],
        };
        const res = calculateTotalBalances({ inputs: lumpInputs, accountResults: BASE_RESULTS });
        expect(res.activeSources[0].values.retirement.status).toBe('accumulating');
        expect(res.activeSources[0].values.end.status).toBe('merged_to_portfolio');
        expect(res.activeSources[0].values.end.balance).toBe(0);
    });

    it('deflates future milestones when purchasingPower is enabled', () => {
        const nom = calculateTotalBalances({ inputs: BASE_INPUTS, accountResults: BASE_RESULTS, purchasingPower: false });
        const real = calculateTotalBalances({ inputs: BASE_INPUTS, accountResults: BASE_RESULTS, purchasingPower: true });

        expect(real.combined.today).toBe(nom.combined.today);
        expect(real.combined.retirement).toBeLessThan(nom.combined.retirement);
        expect(real.combined.end).toBeLessThan(nom.combined.end);
        expect(real.liquid.end).toBe(Math.round(6_800_000 / Math.pow(1.02, 12)));
    });

    it('computeAge67ComparisonMetrics returns net monthly pension at 67 and liquid savings at 67 (excluding provident)', () => {
        const metrics = computeAge67ComparisonMetrics(COVERED_INPUTS, BASE_RESULTS, 67);
        // Liquid savings at 67 = 6.8M grown 2 years at 4% (excluding provident/pension capital)
        expect(metrics.savingsAt67).toBe(Math.round(6_800_000 * Math.pow(1.04, 2)));
        // Net monthly pension at 65 (endAge) includes only mgr (starts at 65); at 67 includes mgr + pen + NI
        expect(metrics.endAge).toBe(65);
        expect(metrics.pensionNetAtEnd).toBeGreaterThan(8_000);
        expect(metrics.pensionNetAtEnd).toBeLessThan(metrics.pensionNetAt67);
        expect(metrics.pensionNetAt67).toBeGreaterThan(20_000);
        expect(metrics.pensionNetAt67).toBeLessThan(35_000);
    });
});
