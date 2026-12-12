// Shared by the form, startup gate, calculation hook and worker validation.
export const MAX_AGE = 120;

export function ageIssues({ currentAge, retirementStartAge, retirementEndAge }) {
    const age = parseFloat(currentAge);
    const start = parseFloat(retirementStartAge);
    const end = parseFloat(retirementEndAge);
    const inRange = n => Number.isFinite(n) && n >= 0 && n <= MAX_AGE;
    const issues = {};
    if (!inRange(age)) issues.currentAge = 'validationCurrentAgeBetween';
    if (!inRange(start)) issues.retirementStartAge = 'validationRetirementStartAgeBetween';
    else if (start < age) issues.retirementStartAge = 'validationRetirementStartGreater';
    if (!inRange(end)) issues.retirementEndAge = 'validationRetirementEndAgeBetween';
    else if (end <= start) issues.retirementEndAge = 'validationRetirementEndGreater';
    return issues;
}

export const isValidAgeSequence = inputs => Object.keys(ageIssues(inputs)).length === 0;
