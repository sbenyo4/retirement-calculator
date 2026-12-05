import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { validateInputs } from '../calculators/validators';
import { translations } from '../translations';
import { EVENT_TYPES, WITHDRAWAL_STRATEGIES } from '../../constants';

const base = {
    currentAge: 50, retirementStartAge: 60, retirementEndAge: 85,
    currentSavings: 500000, monthlyContribution: 2000,
    monthlyNetIncomeDesired: 8000, annualReturnRate: 5, taxRate: 25,
};

describe('validators', () => {
    it('every validation message has en + he translations', () => {
        const keys = [
            'validationInflationRateBetween', 'validationWithdrawalPercentageBetween',
            'validationBucketRatesBetween', 'validationBucketSafeAmountNonNegative', 'validationContributionYearsBetween',
        ];
        keys.forEach((k) => {
            expect(translations.en[k]).toBeTruthy();
            expect(translations.he[k]).toBeTruthy();
        });
    });

    it('rejects a non-positive withdrawal percentage only for the percentage strategy', () => {
        const bad = { ...base, withdrawalStrategy: WITHDRAWAL_STRATEGIES.PERCENTAGE, withdrawalPercentage: 0 };
        expect(validateInputs(bad)).toContain(translations.en.validationWithdrawalPercentageBetween);
        expect(validateInputs({ ...bad, withdrawalStrategy: 'fixed' })).toEqual([]);
    });

    it('validates bucket rates and safe amount only when buckets are enabled', () => {
        const bad = { ...base, enableBuckets: true, bucketSafeRate: 250, bucketSafeAmount: -5 };
        const errors = validateInputs(bad);
        expect(errors).toContain(translations.en.validationBucketRatesBetween);
        expect(errors).toContain(translations.en.validationBucketSafeAmountNonNegative);
        expect(validateInputs({ ...bad, enableBuckets: false })).toEqual([]);
        expect(validateInputs({ ...base, enableBuckets: true, bucketSafeAmount: null })).toEqual([]);
    });
});

describe('input parsing', () => {
    it('does not coerce unknown boolean/object fields to 0', () => {
        // Would throw / misbehave if lifeEvents-like structures were coerced; sanity: run succeeds
        const res = calculateRetirementProjection({ ...base, someNewFlag: true, someNewMap: { a: 1 } });
        expect(res).toBeTruthy();
    });
});

describe('statistics', () => {
    it('pvOfCapitalPreservation is never negative', () => {
        const res = calculateRetirementProjection({
            ...base, currentAge: 30, retirementStartAge: 65, monthlyContribution: 20000, monthlyNetIncomeDesired: 1000,
        });
        expect(res.pvOfCapitalPreservation).toBeGreaterThanOrEqual(0);
    });
});

describe('bucket required capital', () => {
    it('post-retirement one-time income lowers the bucket-mode required capital', () => {
        const retireYear = new Date().getFullYear() + 10;
        const inputs = {
            ...base, enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 6, bucketSafeAmount: 200000,
        };
        const without = calculateRetirementProjection(inputs);
        const withIncome = calculateRetirementProjection({
            ...inputs,
            lifeEvents: [{
                id: 'inh', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 300000, enabled: true,
                startDate: { year: retireYear + 5, month: 1 },
            }],
        });
        // 300K arriving 5 years into retirement should offset most of its discounted value
        // (the old code ignored it: the drop was only ~16K, from side effects)
        const reduction = without.requiredCapitalAtRetirement - withIncome.requiredCapitalAtRetirement;
        expect(reduction).toBeGreaterThan(150000);
        expect(reduction).toBeLessThan(300000);
    });
});

describe('National Insurance contribution years', () => {
    it('0 years stays 0 instead of falling back to the 35-year default', async () => {
        const { resolveContributionYears, calculateNationalInsurance } = await import('../pensionCalculator');
        expect(resolveContributionYears(0)).toBe(0);
        expect(resolveContributionYears('')).toBe(35);
        expect(resolveContributionYears(undefined)).toBe(35);
        expect(resolveContributionYears('20')).toBe(20);
        const zero = calculateNationalInsurance(70, resolveContributionYears(0));
        const full = calculateNationalInsurance(70, resolveContributionYears(35));
        expect(zero.totalMonthly).toBeLessThan(full.totalMonthly);
    });
});
