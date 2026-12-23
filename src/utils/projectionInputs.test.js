import { describe, expect, it } from 'vitest';
import { projectionContext, savedProjectionInputs } from './projectionInputs';
import { normalizeInputs } from './profileUtils';
import { mergeGlobalPensionFields, stripGlobalPensionFields } from './pensionFields';
import { runProjectionWithGoalSeek } from './calculators/goalSeek';

describe('saved profile comparison', () => {
    const globals = {
        pensionIncomeSources: [{ id: 'p1', type: 'pension', name: 'Pension', amount: 8000,
            startAge: 67, endAge: null, isTaxable: true, enabled: true }],
        pensionInterestRate: 4.5,
        pensionOfficialRetirementAge: 67,
        pensionForm161d: { commutationAmount: 0 },
    };
    const settings = { familyStatus: 'single', autoDisablePastEvents: false, fourPercentMode: 'initial' };
    const plan = normalizeInputs({
        currentAge: 50, retirementStartAge: 60, retirementEndAge: 80,
        currentSavings: 2000000, monthlyNetIncomeDesired: 15000, includePensionInProjection: true,
    });

    it.each([true, false])('matches opening the profile with pension inclusion %s', include => {
        const saved = normalizeInputs(stripGlobalPensionFields({ ...plan, ...globals, includePensionInProjection: include }));
        const active = { ...globals, includePensionInProjection: !include, monthlyNetIncomeDesired: 9000 };
        const context = projectionContext(active, settings, 'he', 31);
        const compared = savedProjectionInputs(saved, context);
        const opened = { ...mergeGlobalPensionFields(normalizeInputs(saved), globals), ...settings, language: 'he', capeRatio: 31 };
        expect(compared).toEqual(opened);
        const project = inputs => runProjectionWithGoalSeek(inputs).projection;
        const result = project(compared);
        expect(result.balanceAtEnd).toBeCloseTo(project(opened).balanceAtEnd, 2);
        const withoutPension = project({ ...saved, pensionIncomeSources: [] });
        if (include) expect(result.balanceAtEnd).toBeGreaterThan(withoutPension.balanceAtEnd);
        else expect(result.balanceAtEnd).toBeCloseTo(withoutPension.balanceAtEnd, 2);
    });

    it('uses current fiscal settings while preserving each profile’s own pensionIncomeSources', () => {
        const fiscalParameters = { year: 2026 };
        const context = projectionContext({ pensionIncomeSources: [] }, { fiscalParameters }, 'en', 28);
        expect(savedProjectionInputs({ ...plan, ...globals }, context)).toMatchObject({
            fiscalParameters, pensionIncomeSources: globals.pensionIncomeSources, autoDisablePastEvents: true, capeRatio: 28,
        });
    });

    it('isolates a legacy profile from edits to the active profile’s pensionIncomeSources when fallback is provided', () => {
        const legacyDefault = [{ id: 'orig', type: 'pension', amount: 8000, startAge: 67, enabled: true }];
        const activeEdited = [{ id: 'orig', type: 'pension', amount: 5500, startAge: 60, enabled: true }];
        const legacyProfileWithoutSources = { ...plan }; // no pensionIncomeSources saved yet
        const context = projectionContext({ pensionIncomeSources: activeEdited }, settings, 'he', 30, legacyDefault);
        const resolved = savedProjectionInputs(legacyProfileWithoutSources, context);
        expect(resolved.pensionIncomeSources).toEqual(legacyDefault);
    });
});
