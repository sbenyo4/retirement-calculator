import { numberOr } from './numberOr';

const round2 = (n) => Math.round(n * 100) / 100;

/** The interest rate set in the pension window (%) */
export function pensionRatePct(inputs) {
    return numberOr(inputs?.pensionInterestRate, 4);
}

/** Age from which the savings grow at the pension window's rate: the plan's end age, or a later age the user set */
export function pensionRateStartAge(inputs) {
    const endAge = numberOr(inputs?.retirementEndAge, 0);
    return Math.max(endAge, numberOr(inputs?.pensionRateStartAge, endAge));
}

/** The plan's own return as text: one rate, or both bucket rates */
export function planReturnText(inputs, isHe) {
    const annual = numberOr(inputs?.annualReturnRate, 0);
    if (!inputs?.enableBuckets) return `${annual}%`;
    const safe = numberOr(inputs.bucketSafeRate, 0);
    const surplus = numberOr(inputs.bucketSurplusRate, annual);
    if (safe === surplus) return `${safe}%`;
    return isHe ? `בטוח ${safe}% · עודף ${surplus}%` : `Safe ${safe}% · Surplus ${surplus}%`;
}

/**
 * Growth of the savings after the plan's end age, the same on every screen: the plan's own return until
 * `pensionRateStartAge`, and the pension window's rate from then on.
 * Buckets exist only until `pensionRateStartAge`: until then each grows at its own rate, starting from its balance
 * at the end of the plan (`results`); from then on all the savings are one sum at the pension window's rate.
 * Money added or drawn in between is taken to be split like the buckets are at that age.
 * `real`: rates above inflation, for balances in today's purchasing power.
 */
export function getPostPlanGrowth(inputs, results, { real = false } = {}) {
    const inflation = real ? numberOr(inputs?.inflationRate, 0) / 100 : 0;
    const endAge = numberOr(inputs?.retirementEndAge, 0);
    const startAge = pensionRateStartAge(inputs);
    const pensionRate = pensionRatePct(inputs);
    const annualRate = numberOr(inputs?.annualReturnRate, 0);
    const multiplier = (ratePct) => 1 + Math.max(-99.99, ratePct) / 100;

    const last = inputs?.enableBuckets ? results?.history?.at(-1) : null;
    const safe = Math.max(0, last?.safeBucket || 0);
    const surplus = Math.max(0, last?.surplusBucket || 0);
    const safeShare = safe + surplus > 0 ? safe / (safe + surplus) : 0;
    const safeRate = numberOr(inputs?.bucketSafeRate, 0);
    const surplusRate = inputs?.enableBuckets ? numberOr(inputs.bucketSurplusRate, annualRate) : annualRate;

    // What each bucket's part of 1 shekel at the plan's end age becomes at `age` (up to startAge)
    const safePart = (age) => safeShare * Math.pow(multiplier(safeRate), age - endAge);
    const surplusPart = (age) => (1 - safeShare) * Math.pow(multiplier(surplusRate), age - endAge);

    const nominalFactor = (fromAge, toAge) => {
        if (!(toAge > fromAge)) return 1;
        const planTo = Math.min(toAge, startAge);
        const planFactor = planTo > fromAge
            ? (safePart(planTo) + surplusPart(planTo)) / (safePart(fromAge) + surplusPart(fromAge))
            : 1;
        return planFactor * Math.pow(multiplier(pensionRate), toAge - Math.max(fromAge, planTo));
    };
    const factor = (fromAge, toAge) => nominalFactor(fromAge, toAge) / Math.pow(1 + inflation, Math.max(0, toAge - fromAge));

    /** Share of the safe bucket in the savings; null once there are no buckets */
    const safeShareAt = (age) => (inputs?.enableBuckets && age <= startAge + 1e-6
        ? safePart(age) / (safePart(age) + surplusPart(age))
        : null);
    const nominalRateAt = (age) => {
        if (age >= startAge - 1e-6) return pensionRate;
        const share = safeShareAt(age) ?? 0;
        return round2(share * safeRate + (1 - share) * surplusRate);
    };

    return {
        startAge,
        pensionRatePct: pensionRate,
        safeShareAt,
        /** Yearly rate (%) as entered, in effect at an age (buckets: their average by balance) */
        nominalRateAt,
        /** Yearly rate (%) for the balances' money: above inflation when `real` */
        rateAt: (age) => (Math.pow(factor(age, age + 1 / 12), 12) - 1) * 100,
        /** What 1 shekel at `fromAge` becomes at `toAge` */
        factor,
        nominalFactor,
    };
}
