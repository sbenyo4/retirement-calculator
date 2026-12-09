import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import {
    buildProjectedPensionLumpSums,
    calculateIncomeAtAge,
    calculateRetirementIncomeSummary,
} from '../pensionCalculator';

// Zero return / tax / inflation so every shekel is traceable
const base = {
    currentAge: 50, retirementStartAge: 55, retirementEndAge: 75,
    currentSavings: 1000000, monthlyContribution: 0,
    monthlyNetIncomeDesired: 3000, annualReturnRate: 0, taxRate: 0, inflationRate: 0,
    pensionOfficialRetirementAge: 67,
};
const capitalSource = (startAge, amount = 200000) => ({
    id: 'study_fund', type: 'capital', name: 'קרן השתלמות', isLumpSum: true, isTaxable: false,
    amount, startAge, endAge: null, enabled: true,
});

describe('pension lump sums in the main projection (includePensionInProjection)', () => {
    it('adds a capital lump sum received during retirement to the portfolio', () => {
        const sources = [capitalSource(60)];
        const without = calculateRetirementProjection({ ...base, pensionIncomeSources: sources, includePensionInProjection: false });
        const withLump = calculateRetirementProjection({ ...base, pensionIncomeSources: sources, includePensionInProjection: true });
        expect(withLump.balanceAtEnd - without.balanceAtEnd).toBeCloseTo(200000, 6);
    });

    it('adds a lump sum received before retirement to the balance at retirement', () => {
        const sources = [capitalSource(53)];
        const withLump = calculateRetirementProjection({ ...base, pensionIncomeSources: sources, includePensionInProjection: true });
        expect(withLump.balanceAtRetirement).toBeCloseTo(1200000, 6);
    });

    it('keeps money paid from the end age on (manager\'s insurance at the end age, pension at 67) out of the plan', () => {
        const plan = { ...base, retirementEndAge: 65, inflationRate: 2 };
        const none = calculateRetirementProjection(plan);
        const sources = [
            capitalSource(65, 300000),
            { ...capitalSource(67, 300000), id: 'cap67' },
            { id: 'mi', type: 'pension', amount: 5000, startAge: 65, endAge: null, isTaxable: true, enabled: true },
            { id: 'p', type: 'pension', amount: 6000, startAge: 67, endAge: null, isTaxable: true, enabled: true },
            { id: 'ni', type: 'nationalInsurance', amount: 2500, startAge: 67, endAge: null, enabled: true },
        ];
        const withAfter = calculateRetirementProjection({
            ...plan, pensionIncomeSources: sources, includePensionInProjection: true,
            pensionForm161d: { commutationAmount: 150000, pastExemptSeverance: 0, commutationSource: 'pension' },
        });
        expect(withAfter.balanceAtEnd).toBeCloseTo(none.balanceAtEnd, 6);
        expect(withAfter.balanceAtRetirement).toBeCloseTo(none.balanceAtRetirement, 6);
    });

    it('ignores lump sums dated in the past and disabled sources', () => {
        const past = calculateRetirementProjection({ ...base, pensionIncomeSources: [capitalSource(45)], includePensionInProjection: true });
        const disabled = calculateRetirementProjection({ ...base, pensionIncomeSources: [{ ...capitalSource(60), enabled: false }], includePensionInProjection: true });
        const none = calculateRetirementProjection(base);
        expect(past.balanceAtEnd).toBeCloseTo(none.balanceAtEnd, 6);
        expect(disabled.balanceAtEnd).toBeCloseTo(none.balanceAtEnd, 6);
    });

    it('injects the Form 161d commutation only when it comes out of the pension fund', () => {
        const pension = { id: 'p1', type: 'pension', amount: 6000, startAge: 67, endAge: null, isTaxable: true, enabled: true };
        const withSource = (commutationSource) => buildProjectedPensionLumpSums({
            ...base, includePensionInProjection: true, pensionIncomeSources: [pension],
            pensionForm161d: { commutationAmount: 150000, pastExemptSeverance: 0, commutationSource },
        });
        expect(withSource('pension')).toEqual([expect.objectContaining({ id: 'form161d_commutation', age: 67, amount: 150000 })]);
        // 'provident': the money is already part of a provident capital source
        expect(withSource('provident')).toEqual([]);
    });

    it('clamps the injected commutation to the remaining exempt basket', () => {
        const lumps = buildProjectedPensionLumpSums({
            ...base, includePensionInProjection: true,
            pensionIncomeSources: [{ id: 'p1', type: 'pension', amount: 6000, startAge: 67, enabled: true }],
            pensionForm161d: { commutationAmount: 5000000, pastExemptSeverance: 100000, commutationSource: 'pension' },
        });
        const basket = 5422 * 180 - 100000 * 1.35;
        expect(lumps[0].amount).toBeCloseTo(basket, 6);
    });
});

describe('Form 161d annuity reduction coefficient', () => {
    const params = (coefficient) => ({
        officialRetirementAge: 67,
        form161d: { commutationAmount: 110000, commutationSource: 'pension', ...(coefficient ? { pensionCoefficient: coefficient } : {}) },
    });

    it('uses the pension source coefficient instead of a fixed 200', () => {
        const source = { id: 'p1', type: 'pension', amount: 6000, startAge: 67, isTaxable: true, appliedCoefficient: 220 };
        const res = calculateIncomeAtAge([source], 67, params());
        expect(res.qualifiedPension).toBeCloseTo(6000 - 110000 / 220, 6);
    });

    it('explicit form161d.pensionCoefficient wins; 200 is the fallback', () => {
        const source = { id: 'p1', type: 'pension', amount: 6000, startAge: 67, isTaxable: true };
        expect(calculateIncomeAtAge([source], 67, params(250)).qualifiedPension).toBeCloseTo(6000 - 110000 / 250, 6);
        expect(calculateIncomeAtAge([source], 67, params()).qualifiedPension).toBeCloseTo(6000 - 110000 / 200, 6);
    });
});

describe('pension summary does not double count lump sums already in the projected capital', () => {
    it('skips lump sums / commutation up to retirementEndAge when capital includes them', () => {
        const args = {
            incomeSources: [capitalSource(67, 100000)],
            retirementStartAge: 55, retirementEndAge: 67,
            capital: 500000, monthlyExpenses: 0, capitalReturnRate: 0,
            parameters: { officialRetirementAge: 67, form161d: { commutationAmount: 50000, commutationSource: 'pension' } },
        };
        const atEnd = (summary) => summary.milestones.find(m => m.age === 67).accumulatedCapital;
        expect(atEnd(calculateRetirementIncomeSummary(args))).toBe(650000);
        expect(atEnd(calculateRetirementIncomeSummary({ ...args, capitalIncludesProjectedLumpSums: true }))).toBe(500000);
    });

    it('carries lump sums received before retirementEndAge to the baseline when pension is NOT in the projection', () => {
        const args = {
            incomeSources: [capitalSource(60, 100000)],
            retirementStartAge: 55, retirementEndAge: 67,
            capital: 500000, monthlyExpenses: 0, capitalReturnRate: 0,
            parameters: { officialRetirementAge: 67 },
            currentAge: 50,
        };
        const atEnd = (summary) => summary.milestones.find(m => m.age === 67).accumulatedCapital;
        // Separate pension capital: previously dropped entirely
        expect(atEnd(calculateRetirementIncomeSummary(args))).toBe(600000);
        // With growth from age 60 to 67
        const grown = atEnd(calculateRetirementIncomeSummary({ ...args, capitalReturnRate: 4 }));
        expect(grown).toBeCloseTo(500000 + 100000 * Math.pow(1.04, 7), -1);
        // Already received (before current age) → not added
        expect(atEnd(calculateRetirementIncomeSummary({ ...args, currentAge: 62 }))).toBe(500000);
    });

    it("does not add a 'provident' 161d commutation on top of a listed provident / capital source", () => {
        const args = {
            incomeSources: [capitalSource(67, 300000)],
            retirementStartAge: 55, retirementEndAge: 67,
            capital: 500000, monthlyExpenses: 0, capitalReturnRate: 0,
            parameters: { officialRetirementAge: 67, form161d: { commutationAmount: 100000, commutationSource: 'provident' } },
        };
        const atEnd = (summary) => summary.milestones.find(m => m.age === 67).accumulatedCapital;
        // The commutation is money inside the listed fund → counted once (via the fund)
        expect(atEnd(calculateRetirementIncomeSummary(args))).toBe(800000);
        // No capital source listed → the commutation amount is the only representation of that money
        expect(atEnd(calculateRetirementIncomeSummary({ ...args, incomeSources: [] }))).toBe(600000);
        // From the pension fund → new money, always added
        const fromPension = { ...args, parameters: { ...args.parameters, form161d: { commutationAmount: 100000, commutationSource: 'pension' } } };
        expect(atEnd(calculateRetirementIncomeSummary(fromPension))).toBe(900000);
    });
});

describe('pension window: accumulated capital split into plan savings and pension capital sources', () => {
    const lump = (id, startAge, amount) => ({ id, type: 'capital', name: id, isLumpSum: true, isTaxable: false, amount, startAge, endAge: null, enabled: true });

    it('keeps the sources money apart from the savings, with its growth, and the parts add up to the total', () => {
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [lump('gemel', 67, 300000)],
            retirementStartAge: 50, retirementEndAge: 65,
            capital: 1000000, monthlyExpenses: 0, capitalReturnRate: 4,
        });
        const at65 = summary.milestones.find(m => m.age === 65);
        const at67 = summary.milestones.find(m => m.age === 67);
        expect(at65.capitalFromSources).toBe(0);
        expect(at65.capitalFromSavings).toBe(at65.accumulatedCapital);
        expect(at67.capitalFromSources).toBe(300000);
        expect(at67.capitalFromSavings).toBeCloseTo(1000000 * 1.04 ** 2, -1);
        expect(at67.capitalFromSavings + at67.capitalFromSources).toBe(at67.accumulatedCapital);
    });

    it('takes a monthly deficit from both parts in proportion', () => {
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [lump('gemel', 66, 500000), { id: 'p', type: 'pension', amount: 1, startAge: 68, endAge: null, isTaxable: false, enabled: true }],
            retirementStartAge: 50, retirementEndAge: 65,
            capital: 500000, monthlyExpenses: 2000, capitalReturnRate: 0,
        });
        const at68 = summary.milestones.find(m => m.age === 68);
        // 66→68: 24 months of ~2,000 deficit on a 50/50 pool (before that only the savings paid)
        expect(at68.capitalFromSavings + at68.capitalFromSources).toBe(at68.accumulatedCapital);
        expect(at68.capitalFromSources).toBeLessThan(500000);
        expect(at68.capitalFromSavings).toBeLessThan(at68.capitalFromSources);
    });
});
