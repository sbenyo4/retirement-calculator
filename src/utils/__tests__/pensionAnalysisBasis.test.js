import { describe, it, expect } from 'vitest';
import { pensionAnalysisBasis } from '../pensionAnalysisBasis';

const inputs = { retirementStartAge: 54, retirementEndAge: 60, currentSavings: 4000000, taxRate: 25 };
const asset = { id: 'a', name: 'קרן', type: 'pension', startAge: 67, amount: 9000, currentAsset: { kind: 'pension', balance: 900000, coefficient: 200 } };
const data = { incomeSources: [asset], pensionInterestRate: 4, rateStartAge: null, officialRetirementAge: 67, form161d: null };
const mark = (plan = {}, changes = {}) => pensionAnalysisBasis({ ...inputs, ...plan }, { ...data, ...changes });

describe('pensionAnalysisBasis', () => {
    it('stays the same for the same data in another form', () => {
        expect(mark({ currentSavings: '4000000', currentAge: 53 })).toBe(mark());
        expect(mark({}, { rateStartAge: 60 })).toBe(mark());
        expect(mark({}, { incomeSources: [{ ...asset, id: 'b', amount: 9010, endAge: null, currentAsset: { coefficient: 200, balance: '900000', kind: 'pension' } }] })).toBe(mark());
        expect(mark({}, { form161d: { pastExemptSeverance: '', commutationAmount: 0 } })).toBe(mark());
    });

    it('changes with anything the analysis is about', () => {
        const others = [
            mark({ currentSavings: 4000001 }), mark({ retirementEndAge: 65 }), mark({}, { rateStartAge: 61 }), mark({}, { pensionInterestRate: 4.5 }),
            mark({}, { officialRetirementAge: 65 }), mark({}, { form161d: { commutationAmount: 100000 } }),
            mark({}, { incomeSources: [{ ...asset, startAge: 60 }] }), mark({}, { incomeSources: [{ ...asset, enabled: false }] }),
            mark({}, { incomeSources: [{ ...asset, currentAsset: { ...asset.currentAsset, balance: 950000 } }] }),
        ];
        expect(new Set([mark(), ...others]).size).toBe(others.length + 1);
    });
});
