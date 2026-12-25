import { numberOr } from './numberOr';

/** Plan settings that change what a pension analysis says. */
const PLAN_FIELDS = [
    'retirementStartAge', 'retirementEndAge', 'currentSavings', 'monthlyContribution', 'monthlyNetIncomeDesired',
    'annualReturnRate', 'inflationRate', 'taxRate',
];

/** The same text for the same data: numbers typed as text, key order and empty fields make no difference. */
const canonical = (value) => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort()
            .filter(key => value[key] !== undefined && value[key] !== null && value[key] !== '')
            .map(key => `${key}:${canonical(value[key])}`).join(',')}}`;
    }
    return String(numberOr(value, value));
};

const shortHash = (text) => {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        a = Math.imul(a ^ code, 2654435761);
        b = Math.imul(b ^ code, 1597334677);
    }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
};

/** A source as the user set it. Amounts the app works out itself are left out: they move a little as time passes. */
const enteredSource = (source) => {
    const { name, type, startAge, endAge, currentAsset, earlyClaimFraction, deferredStartAge } = source;
    const base = { name, type, startAge, endAge, enabled: source.enabled !== false };
    if (currentAsset) return { ...base, currentAsset, earlyClaimFraction, deferredStartAge };
    if (source.type === 'nationalInsurance' && source.autoCalculated) {
        return { ...base, details: source.details, deferral: source.niDeferralYears || 0 };
    }
    const { id: _id, calculationDetails: _details, calculated: _calculated, ...entered } = source;
    return { ...entered, ...base };
};

/**
 * Short mark of the data an AI pension analysis was written on. It is saved with the analysis; when the mark of the
 * current data is different, the analysis no longer describes it.
 */
export function pensionAnalysisBasis(inputs, { incomeSources, pensionInterestRate, rateStartAge, officialRetirementAge, form161d }) {
    const endAge = numberOr(inputs.retirementEndAge, 0);
    return shortHash(canonical({
        plan: Object.fromEntries(PLAN_FIELDS.map(field => [field, inputs[field]])),
        sources: incomeSources.map(enteredSource),
        pensionInterestRate,
        rateStartAge: Math.max(endAge, numberOr(rateStartAge, endAge)),
        officialRetirementAge,
        pastExemptSeverance: numberOr(form161d?.pastExemptSeverance, 0),
        commutationAmount: numberOr(form161d?.commutationAmount, 0),
        commutationSource: form161d?.commutationSource === 'pension' ? 'pension' : 'provident',
    }));
}
