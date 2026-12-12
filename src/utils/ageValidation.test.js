import { expect, it } from 'vitest';
import { ageIssues, isValidAgeSequence } from './ageValidation';
import { validateInputs } from './calculators/validators';
import { DEFAULT_INPUTS } from '../constants';

it.each([
    [0, 0, 120, true],
    ['62.5', '62.5', '90', true],
    [53, 52, 90, false],
    [65, 66, 66, false],
    [65, 66, 121, false],
    ['', 66, 90, false],
    [-1, 66, 90, false],
    [65, Infinity, 90, false],
])('agrees across the form and calculation engine for ages %s, %s, %s', (currentAge, retirementStartAge, retirementEndAge, valid) => {
    const inputs = { ...DEFAULT_INPUTS, currentAge, retirementStartAge, retirementEndAge };
    expect(isValidAgeSequence(inputs)).toBe(valid);
    expect(validateInputs(inputs, key => key)).toEqual(Object.values(ageIssues(inputs)));
    expect(validateInputs(inputs).length === 0).toBe(valid);
});
