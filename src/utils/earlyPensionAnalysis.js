import { calculateRetirementProjection } from './calculator';
import { canShowPurchasingPower } from './valueView';
import {
    buildPensionProjectionModel,
    buildProjectedPensionLumpSums,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    resolveContributionYears,
} from './pensionCalculator';

export const EARLY_PENSION_MIN_AGE = 60;
export const EARLY_PENSION_MAX_AGE = 70;
export const LIFETIME_MAX_AGE = 100;

const EXCLUDED_SOURCE_TYPES = new Set([
    'nationalInsurance',
    'studyFund',
    'capital',
    'lumpSum',
    'oneTime',
]);

/**
 * Realistic Israeli actuarial annuity conversion factor (months) by claiming age (60..70).
 * Reflects conditional remaining life expectancy discounted at ~3.5% real actuarial interest,
 * calibrated to standard Israeli pension fund tables (~200 at 67, ~236 at 60, ~182 at 70).
 */
export function actuarialAnnuityCoefficient(age) {
    const clampedAge = Math.max(55, Math.min(75, Number(age) || 67));
    // Conditional life expectancy rises with survival age (~86.5 at 60 -> ~89.5 at 70)
    const expectedDeathAge = 86.5 + (clampedAge - 60) * 0.30;
    const years = Math.max(10, expectedDeathAge - clampedAge);
    const r = 0.028; // ~2.8% net real actuarial rate (incl. spousal/guarantee loading -> ~200 at 67)
    const pvFactorYears = (1 - Math.pow(1 + r, -years)) / r;
    return Math.round(pvFactorYears * 12 * 1.04);
}

/**
 * Returns all enabled pension / managers insurance / provident annuity sources
 * that can realistically be claimed early (from age 60).
 */
export function getEligibleEarlyPensionSources(inputs) {
    const sources = Array.isArray(inputs?.pensionIncomeSources) ? inputs.pensionIncomeSources : [];
    const officialAge = parseFloat(inputs?.pensionOfficialRetirementAge) || 67;

    return sources
        .filter((s) => {
            if (!s || s.enabled === false) return false;
            if (EXCLUDED_SOURCE_TYPES.has(s.type)) return false;
            if (s.currentAsset) {
                const kind = s.currentAsset.kind;
                const hasBalance = (parseFloat(s.currentAsset.balance) || 0) > 0;
                if (!hasBalance) return false;
                if (kind === 'pension') return true;
                if (kind === 'provident') {
                    return (parseFloat(s.currentAsset.targetAnnuity) || 0) > 0;
                }
                return false; // capital / study fund lump sum
            }
            if (s.isLumpSum) return false;
            return (parseFloat(s.amount) || 0) > 0;
        })
        .map((s) => {
            const baseStartAge = Math.round(parseFloat(s.currentAsset?.baseStartAge ?? s.baseStartAge ?? s.startAge) || officialAge);
            const manualCoeff = parseFloat(s.currentAsset?.baseCoefficient ?? s.baseCoefficient ?? s.currentAsset?.coefficient ?? s.pensionCoefficient) || 0;
            const autoCoeff = Math.round((Math.max(baseStartAge + 20, 87) - baseStartAge) * 12);
            const baseCoefficient = manualCoeff > 0 ? Math.round(manualCoeff) : autoCoeff;
            return {
                id: s.id,
                name: s.name || s.label || s.type || 'Pension',
                type: s.type || 'pension',
                baseStartAge,
                configuredStartAge: Math.round(parseFloat(s.startAge) || baseStartAge),
                configuredEarlyFraction: parseFloat(s.earlyClaimFraction) || 1,
                configuredDeferredStartAge: Math.round(parseFloat(s.deferredStartAge) || baseStartAge),
                hasManualCoefficient: manualCoeff > 0,
                manualCoefficient: manualCoeff > 0 ? manualCoeff : null,
                baseCoefficient,
                balance: parseFloat(s.currentAsset?.balance) || 0,
                monthlyAmount: parseFloat(s.baseAmount ?? s.amount) || 0,
                raw: s,
            };
        });
}

/**
 * Clones pensionIncomeSources shifting each source according to `sourceFractions[src.id]`
 * (0 = stay at baseStartAge, 0 < f < 1 = split into early f at claimAge + deferred 1-f at baseStartAge,
 * 1 = full shift to claimAge). For claimAge >= officialAge, any source with fraction > 0 shifts 100%.
 */
function buildShiftedPensionSources(allSources, sourceFractionsMap, claimAge, officialAge, nominalPensionRatePct) {
    const result = [];

    for (const src of (allSources || [])) {
        if (!src || src.enabled === false || !sourceFractionsMap.has(src.id)) {
            result.push(src);
            continue;
        }
        const rawFrac = sourceFractionsMap.get(src.id) ?? 0;
        const baseStartAge = parseFloat(src.currentAsset?.baseStartAge ?? src.baseStartAge ?? src.startAge) || officialAge;
        const deferredTargetAge = Math.max(claimAge + 1, parseFloat(src.deferredStartAge) || baseStartAge);

        const makeSlice = (sliceFrac, targetAge, isEarlySlice) => {
            const sliceId = isEarlySlice ? src.id : `${src.id}__deferred`;
            const targetCoeffRatio = actuarialAnnuityCoefficient(targetAge) / actuarialAnnuityCoefficient(baseStartAge);
            if (src.currentAsset && (parseFloat(src.currentAsset.balance) || 0) > 0) {
                const manualCoeff = parseFloat(src.currentAsset.baseCoefficient ?? src.baseCoefficient ?? src.currentAsset.coefficient ?? src.pensionCoefficient) || 0;
                const baseAutoCoeff = Math.round((Math.max(baseStartAge + 20, 87) - baseStartAge) * 12);
                const baseCoeff = manualCoeff > 0 ? manualCoeff : baseAutoCoeff;
                const adjustedCoeff = targetAge === baseStartAge
                    ? Math.round(baseCoeff)
                    : Math.max(100, Math.round(baseCoeff * targetCoeffRatio));

                return {
                    ...src,
                    id: sliceId,
                    _parentId: src.id,
                    startAge: targetAge,
                    pensionCoefficient: adjustedCoeff,
                    earlyClaimFraction: 1,
                    deferredStartAge: null,
                    deferredClaim: null,
                    currentAsset: {
                        ...src.currentAsset,
                        balance: (parseFloat(src.currentAsset.balance) || 0) * sliceFrac,
                        ...(src.currentAsset.targetAnnuity ? { targetAnnuity: (parseFloat(src.currentAsset.targetAnnuity) || 0) * sliceFrac } : {}),
                        coefficient: adjustedCoeff,
                    },
                };
            }

            const baseAmount = parseFloat(src.baseAmount ?? src.amount) || 0;
            if (baseAmount > 0 && targetAge !== baseStartAge) {
                const yearsShift = targetAge - baseStartAge;
                const srcRateNominal = src.currentAsset?.returnRate !== undefined && src.currentAsset?.returnRate !== ''
                    ? parseFloat(src.currentAsset.returnRate)
                    : null;
                const effectiveNominalRate = srcRateNominal !== null && Number.isFinite(srcRateNominal)
                    ? srcRateNominal
                    : nominalPensionRatePct;
                const growthFactor = Math.pow(1 + effectiveNominalRate / 100, yearsShift);
                const adjustedAmount = Math.max(0, Math.round((baseAmount * sliceFrac * growthFactor) / targetCoeffRatio));
                return {
                    ...src,
                    id: sliceId,
                    _parentId: src.id,
                    startAge: targetAge,
                    earlyClaimFraction: 1,
                    deferredStartAge: null,
                    deferredClaim: null,
                    amount: adjustedAmount,
                };
            }

            return {
                ...src,
                id: sliceId,
                _parentId: src.id,
                startAge: targetAge,
                earlyClaimFraction: 1,
                deferredStartAge: null,
                deferredClaim: null,
                ...(baseAmount > 0 ? { amount: Math.round(baseAmount * sliceFrac) } : {}),
            };
        };

        // rawFrac <= 0 means "do NOT claim early — keep 100% at baseStartAge"
        // (even if the user's saved pension source was previously shifted to an early startAge like 60!)
        if (rawFrac <= 0) {
            result.push(makeSlice(1, baseStartAge, true));
            continue;
        }

        const frac = claimAge < officialAge ? Math.max(0.01, Math.min(1, rawFrac)) : 1;

        if (frac < 0.999 && claimAge < deferredTargetAge) {
            result.push(makeSlice(frac, claimAge, true));
            result.push(makeSlice(1 - frac, deferredTargetAge, false));
        } else {
            result.push(makeSlice(1, claimAge, true));
        }
    }

    return result;
}

/**
 * Evaluates net & gross monthly pension (including NI and 161d when age >= officialAge)
 * at a specific age for a given projected pension source set.
 */
function evaluateMonthlyPensionAtAge(age, model) {
    const { nonNISources, niSource, niParams, baseParams, contribYears, familyStatus } = model;
    const res = calculateIncomeAtAge(nonNISources, age, baseParams);
    let niNet = 0;
    let niGross = 0;
    if (niSource && niSource.enabled !== false) {
        const niStart = parseFloat(niSource.startAge);
        const niEnd = niSource.endAge === null || niSource.endAge === '' ? null : parseFloat(niSource.endAge);
        if ((isNaN(niStart) || age >= niStart) && (niEnd === null || isNaN(niEnd) || age < niEnd)) {
            if (niSource.autoCalculated) {
                const ni = calculateNationalInsurance(
                    age,
                    resolveContributionYears(niSource.details?.contributionYears, contribYears),
                    niParams,
                    familyStatus,
                    res.workIncome || 0
                );
                niNet = ni?.netMonthly || 0;
                niGross = ni?.totalMonthly || 0;
            } else {
                const manualAmt = parseFloat(niSource.amount) || 0;
                niNet = manualAmt;
                niGross = manualAmt;
            }
        }
    }
    return {
        grossMonthly: Math.round((res.totalGross || 0) + niGross),
        netMonthly: Math.round((res.totalNet || 0) + niNet),
        taxMonthly: Math.round(res.tax || 0),
        niNetMonthly: Math.round(niNet),
        effectiveTaxPct: res.effectiveTaxRate || 0,
    };
}

function buildProjectedPensionModel(sources, inputs, currentAge, officialAge, nominalPensionRatePct) {
    return buildPensionProjectionModel(
        { ...inputs, currentAge, pensionOfficialRetirementAge: officialAge },
        { sources, deflateReturns: false, fallbackReturnRate: nominalPensionRatePct }
    );
}

/**
 * Runs a comprehensive, realistic Israeli early-pension claiming analysis across ages 60..70:
 * - Adjusts fund compounding + actuarial annuity coefficient per claiming age
 * - Applies exact Israeli income tax brackets (NO 161d exemption before officialAge 67; 161d + NI from 67)
 * - Runs the real `calculateRetirementProjection` engine with `includePensionInProjection: true`
 *   to measure exact portfolio withdrawals saved during the bridge period
 * - Simulates post-67 lifetime wealth up to age 100 under IDENTICAL monthly living expenses
 *   (investing pension surpluses / withdrawing shortfalls after capital-gains tax)
 * - Computes exact Break-Even Age vs waiting until official retirement age (67)
 */
export function runEarlyPensionAnalysis(inputs, options = {}) {
    if (!inputs) return null;

    const eligibleSources = getEligibleEarlyPensionSources(inputs);
    if (eligibleSources.length === 0) {
        return { hasEligibleSources: false, eligibleSources: [], rows: [] };
    }

    // Build per-source base fraction map: supports explicit `options.sourceFractions` ({ [id]: 0..1 })
    // or legacy `selectedSourceIds` + `claimFraction`
    const baseSourceFractions = new Map();
    if (options.sourceFractions && typeof options.sourceFractions === 'object') {
        for (const s of eligibleSources) {
            const raw = parseFloat(options.sourceFractions[s.id]);
            baseSourceFractions.set(s.id, Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0);
        }
    } else {
        const selectedIds = Array.isArray(options.selectedSourceIds) && options.selectedSourceIds.length > 0
            ? options.selectedSourceIds
            : eligibleSources.map((s) => s.id);
        const selSet = new Set(selectedIds);
        const defaultFrac = options.claimMode === 'custom' && Number.isFinite(Number(options.claimFraction))
            ? Math.max(0.05, Math.min(1, Number(options.claimFraction)))
            : 1;
        for (const s of eligibleSources) {
            baseSourceFractions.set(s.id, selSet.has(s.id) ? defaultFrac : 0);
        }
    }
    // Guarantee at least one source has > 0 fraction
    const anyActive = Array.from(baseSourceFractions.values()).some((v) => v > 0);
    if (!anyActive) {
        eligibleSources.forEach((s) => baseSourceFractions.set(s.id, 1));
    }
    const selectedIdsSet = new Set(
        Array.from(baseSourceFractions.entries()).filter(([, f]) => f > 0).map(([id]) => id)
    );

    const currentAge = parseFloat(inputs.currentAge) || 30;
    const retirementStartAge = parseFloat(inputs.retirementStartAge) || 55;
    const officialAge = Math.round(parseFloat(inputs.pensionOfficialRetirementAge) || 67);
    const inflationPct = parseFloat(inputs.inflationRate) || 0;
    const nominalPensionRate = inputs.pensionInterestRate !== undefined && inputs.pensionInterestRate !== ''
        ? parseFloat(inputs.pensionInterestRate)
        : (parseFloat(inputs.annualReturnRate) || 4);
    const safePensionRate = Number.isFinite(nominalPensionRate) ? nominalPensionRate : 4;

    const minAge = Math.max(EARLY_PENSION_MIN_AGE, Math.ceil(retirementStartAge));
    const maxAge = Math.max(minAge, Math.min(EARLY_PENSION_MAX_AGE, options.maxClaimAge ?? EARLY_PENSION_MAX_AGE));
    const bridgeStopAge = Math.max(Math.ceil(retirementStartAge), Math.round(parseFloat(inputs.retirementEndAge) || officialAge));
    const horizonEvalAge = Math.max(bridgeStopAge, officialAge, maxAge);
    const targetWealthAge = Math.max(horizonEvalAge + 5, Math.min(LIFETIME_MAX_AGE, Number(options.targetWealthAge) || 90));

    // Post-bridge portfolio return & capital-income rate: use the user's configured nominal pensionInterestRate (e.g. 4%)
    const postOfficialNominalRatePct = safePensionRate;
    const postRetNomDecimal = postOfficialNominalRatePct / 100;
    const capitalIncomeRateDecimal = Math.max(0, postOfficialNominalRatePct) / 100;
    const capGainsTaxDecimal = Math.min(0.5, Math.max(0, (parseFloat(inputs.taxRate) || 25) / 100));

    // Identical target monthly net living expense across all scenarios
    const desiredMonthlyNet = Math.max(0, parseFloat(inputs.monthlyNetIncomeDesired) || 0);
    const claimMode = options.claimMode ?? 'full'; // 'full' | 'target' | 'targetAt67' | 'custom'
    const nominalModel = inputs.inflationModel !== 'real';
    const usePurchasingPower = Boolean(options.purchasingPower) && canShowPurchasingPower(inputs);
    const inflDecimal = inflationPct / 100;
    const targetPensionAt67Input = Math.max(0, parseFloat(options.targetPensionAt67) || 0);
    const targetPensionAt67Nom = usePurchasingPower && nominalModel && inflDecimal > 0
        ? targetPensionAt67Input * Math.pow(1 + inflDecimal, Math.max(0, officialAge - currentAge))
        : targetPensionAt67Input;
    // Scale factor to convert a NOMINAL (account shekels at `age`) amount into the displayed value view
    const nomToDisplayAtAge = (nomVal, age) => (
        usePurchasingPower && nominalModel && inflDecimal > 0
            ? nomVal * Math.pow(1 + inflDecimal, -Math.max(0, age - currentAge))
            : nomVal
    );
    // Monthly living expense at `age` in NOMINAL account shekels:
    // Respects per-year `inputs.yearlyIncomeOverrides` (variable income schedule) when configured!
    const nowYear = new Date().getFullYear();
    const bridgeStartCalYear = Math.floor(nowYear + Math.max(0, retirementStartAge - currentAge));
    const bridgeEndCalYear = Math.round(nowYear + Math.max(0, bridgeStopAge - currentAge));
    const yearlyOverrides = inputs.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object'
        ? inputs.yearlyIncomeOverrides
        : {};
    // Only honor overrides within the active retirement bridge window [bridgeStartCalYear .. bridgeEndCalYear],
    // ignoring any stale keys left over from a previously longer retirementEndAge (e.g. 65 -> 60).
    const overrideEntries = Object.entries(yearlyOverrides)
        .map(([y, v]) => [Number(y), parseFloat(v)])
        .filter(([y, v]) => Number.isFinite(y) && Number.isFinite(v) && v > 0 && y >= bridgeStartCalYear && y <= bridgeEndCalYear)
        .sort((a, b) => a[0] - b[0]);
    const hasOverrides = overrideEntries.length > 0;
    const avgOverrideNet = hasOverrides
        ? overrideEntries.reduce((sum, [, v]) => sum + v, 0) / overrideEntries.length
        : desiredMonthlyNet;
    const lastOverrideYear = hasOverrides ? overrideEntries[overrideEntries.length - 1][0] : nowYear;
    const lastOverrideVal = hasOverrides ? overrideEntries[overrideEntries.length - 1][1] : desiredMonthlyNet;

    const livingExpenseMonthlyNomAtAge = (age) => {
        const calYear = Math.round(nowYear + (age - currentAge));
        if (calYear <= bridgeEndCalYear) {
            const directOverride = parseFloat(yearlyOverrides[calYear]);
            if (Number.isFinite(directOverride) && directOverride > 0) {
                return directOverride;
            }
        }
        if (hasOverrides) {
            // Post-bridge years (after retirementEndAge): continue from the last active override, indexed by inflation
            const baseVal = calYear > lastOverrideYear ? lastOverrideVal : avgOverrideNet;
            const extraYears = Math.max(0, calYear - lastOverrideYear);
            return nominalModel && inflDecimal > 0
                ? baseVal * Math.pow(1 + inflDecimal, extraYears)
                : baseVal;
        }
        return nominalModel && inflDecimal > 0
            ? desiredMonthlyNet * Math.pow(1 + inflDecimal, Math.max(0, age - currentAge))
            : desiredMonthlyNet;
    };
    // Scale factor to convert a projection engine nominal amount at `month` into the displayed value view
    const projToDisplay = (projVal, month) => (
        usePurchasingPower && nominalModel && inflDecimal > 0
            ? projVal * Math.pow(1 + inflDecimal, -Math.max(0, month || 0) / 12)
            : projVal
    );

    // Summarize ALL pension lump-sum capital sources (e.g. study fund / capital provident / 161d commutation)
    // Project lump sums in NOMINAL shekels at their payout age (consistent with PensionIncomeModal).
    const lumpSumsIncluded = (() => {
        try {
            const lumps = buildProjectedPensionLumpSums({ ...inputs, includePensionInProjection: true }) || [];
            return lumps
                .filter((l) => Number.isFinite(l.age) && l.age <= LIFETIME_MAX_AGE && l.amount > 0)
                .map((l) => {
                    const isCommutation = l.id === 'form161d_commutation';
                    const amountNom = !isCommutation && nominalModel && inflDecimal > 0
                        ? l.amount * Math.pow(1 + inflDecimal, Math.max(0, l.age - currentAge))
                        : l.amount;
                    return {
                        label: l.label || l.id,
                        age: l.age,
                        amountNom: Math.round(amountNom),
                        amountDisplay: Math.round(nomToDisplayAtAge(amountNom, l.age)),
                    };
                });
        } catch {
            return [];
        }
    })();
    const postBridgeLumpsByAgeNom = new Map();
    for (const l of lumpSumsIncluded) {
        const a = Math.round(l.age);
        if (a >= bridgeStopAge) {
            postBridgeLumpsByAgeNom.set(a, (postBridgeLumpsByAgeNom.get(a) || 0) + l.amountNom);
        }
    }

    // Compute exact net monthly pension bounds at officialAge (67) across ALL eligible sources:
    // - minNetAtOfficial: 100% of all eligible sources claimed at minAge (60)
    // - maxNetAtOfficial: 0% early claiming (each source stays at its own baseStartAge, e.g. 65 / 67)
    const allOneFractions = new Map(eligibleSources.map((s) => [s.id, 1]));
    const allZeroFractions = new Map(eligibleSources.map((s) => [s.id, 0]));
    const minAtOfficialModel = buildProjectedPensionModel(
        buildShiftedPensionSources(inputs.pensionIncomeSources, allOneFractions, minAge, officialAge, safePensionRate),
        inputs, currentAge, officialAge, safePensionRate
    );
    const maxAtOfficialModel = buildProjectedPensionModel(
        buildShiftedPensionSources(inputs.pensionIncomeSources, allZeroFractions, minAge, officialAge, safePensionRate),
        inputs, currentAge, officialAge, safePensionRate
    );
    const minNetAtOfficial = Math.round(nomToDisplayAtAge(evaluateMonthlyPensionAtAge(officialAge, minAtOfficialModel).netMonthly, officialAge));
    const maxNetAtOfficial = Math.round(nomToDisplayAtAge(evaluateMonthlyPensionAtAge(officialAge, maxAtOfficialModel).netMonthly, officialAge));

    const rows = [];

    for (let claimAge = minAge; claimAge <= maxAge; claimAge++) {
        // Resolve the effective per-source fraction map for this age
        const ageFractions = new Map(baseSourceFractions);
        if (claimAge < officialAge && claimMode === 'target' && (desiredMonthlyNet > 0 || hasOverrides)) {
            // Target net monthly pension in NOMINAL terms:
            // When a variable income schedule (`yearlyIncomeOverrides`) is active, average the remaining bridge years
            // (`claimAge .. bridgeStopAge - 1`) since an early annuity is fixed across those years.
            let targetNetNomAtClaim = livingExpenseMonthlyNomAtAge(claimAge);
            if (hasOverrides && claimAge < bridgeStopAge) {
                let sumExp = 0;
                let cntExp = 0;
                for (let a = claimAge; a < bridgeStopAge; a++) {
                    sumExp += livingExpenseMonthlyNomAtAge(a);
                    cntExp++;
                }
                if (cntExp > 0) targetNetNomAtClaim = sumExp / cntExp;
            }

            // Rank enabled sources by lowest permanent penalty per shekel of early pension
            // (highest ratio of earlyGross / baseGross = least future pension sacrificed per early shekel)
            const enabledSources = eligibleSources.filter((s) => (baseSourceFractions.get(s.id) ?? 0) > 0);
            const rankedSources = enabledSources
                .map((src) => {
                    const baseStartAge = src.baseStartAge;
                    const yearsEarly = Math.max(0, baseStartAge - claimAge);
                    const coeffRatio = actuarialAnnuityCoefficient(claimAge) / actuarialAnnuityCoefficient(baseStartAge);
                    const srcNominal = src.raw?.currentAsset?.returnRate !== undefined && src.raw?.currentAsset?.returnRate !== ''
                        ? parseFloat(src.raw.currentAsset.returnRate)
                        : safePensionRate;
                    const srcNomDec = (Number.isFinite(srcNominal) ? srcNominal : safePensionRate) / 100;
                    // Fraction of base annuity retained if claimed at claimAge (higher = cheaper to claim early!)
                    const retentionRatio = 1 / (Math.pow(1 + srcNomDec, yearsEarly) * coeffRatio);
                    return { src, retentionRatio };
                })
                .sort((a, b) => b.retentionRatio - a.retentionRatio);

            // Start with 0% for all enabled sources, then greedily fill 100% of the most efficient source first,
            // and binary-search only the marginal source that crosses `targetNetNomAtClaim`.
            const solved = new Map(Array.from(baseSourceFractions.entries()).map(([id]) => [id, 0]));
            const evalNet = (fracMap) => {
                const s = buildShiftedPensionSources(
                    inputs.pensionIncomeSources, fracMap, claimAge, officialAge, safePensionRate
                );
                const m = buildProjectedPensionModel(s, inputs, currentAge, officialAge, safePensionRate);
                return evaluateMonthlyPensionAtAge(claimAge, m).netMonthly;
            };

            for (const { src } of rankedSources) {
                const withFull = new Map(solved);
                withFull.set(src.id, 1);
                const netWithFull = evalNet(withFull);
                if (netWithFull <= targetNetNomAtClaim) {
                    solved.set(src.id, 1);
                } else {
                    // Binary search exact fraction of this marginal source to hit targetNetNomAtClaim (8 iters < 0.4% step)
                    let lo = 0;
                    let hi = 1;
                    for (let iter = 0; iter < 8; iter++) {
                        const mid = (lo + hi) / 2;
                        const probe = new Map(solved);
                        probe.set(src.id, mid);
                        if (evalNet(probe) > targetNetNomAtClaim) hi = mid;
                        else lo = mid;
                    }
                    const exactFrac = Math.max(0, Math.min(1, Math.ceil(((lo + hi) / 2) * 100) / 100));
                    solved.set(src.id, exactFrac);
                    break; // Target reached — leave less-efficient sources at 0% (deferred to baseStartAge!)
                }
            }

            // Safety fallback: keep at least one source active if target was tiny
            if (!Array.from(solved.values()).some((v) => v > 0) && rankedSources.length > 0) {
                solved.set(rankedSources[0].src.id, 0.05);
            }

            for (const [id, f] of solved.entries()) {
                ageFractions.set(id, f);
            }
        } else if (claimAge < officialAge && claimMode === 'targetAt67' && targetPensionAt67Nom > 0) {
            // Optimize across ALL eligible sources to maximize early pension claimed (and portfolio preservation)
            // while guaranteeing net monthly pension at officialAge (67) >= targetPensionAt67Nom.
            // Rank sources by highest retentionRatio (lowest permanent penalty per shekel of early pension).
            const rankedSources = eligibleSources
                .map((src) => {
                    const baseStartAge = src.baseStartAge;
                    const yearsEarly = Math.max(0, baseStartAge - claimAge);
                    const coeffRatio = actuarialAnnuityCoefficient(claimAge) / actuarialAnnuityCoefficient(baseStartAge);
                    const srcNominal = src.raw?.currentAsset?.returnRate !== undefined && src.raw?.currentAsset?.returnRate !== ''
                        ? parseFloat(src.raw.currentAsset.returnRate)
                        : safePensionRate;
                    const srcNomDec = (Number.isFinite(srcNominal) ? srcNominal : safePensionRate) / 100;
                    const retentionRatio = 1 / (Math.pow(1 + srcNomDec, yearsEarly) * coeffRatio);
                    return { src, retentionRatio };
                })
                .sort((a, b) => b.retentionRatio - a.retentionRatio);

            const evalNetAtOfficial = (fracMap) => {
                const s = buildShiftedPensionSources(
                    inputs.pensionIncomeSources, fracMap, claimAge, officialAge, safePensionRate
                );
                const m = buildProjectedPensionModel(s, inputs, currentAge, officialAge, safePensionRate);
                return evaluateMonthlyPensionAtAge(officialAge, m).netMonthly;
            };

            const solved = new Map(eligibleSources.map((s) => [s.id, 0]));
            const maxPossibleAtOfficial = evalNetAtOfficial(solved);

            if (maxPossibleAtOfficial >= targetPensionAt67Nom) {
                for (const { src } of rankedSources) {
                    const withFull = new Map(solved);
                    withFull.set(src.id, 1);
                    if (evalNetAtOfficial(withFull) >= targetPensionAt67Nom) {
                        solved.set(src.id, 1);
                    } else {
                        // Binary search the maximum fraction of this marginal source that still keeps net@67 >= target (8 iters < 0.4% step)
                        let lo = 0;
                        let hi = 1;
                        for (let iter = 0; iter < 8; iter++) {
                            const mid = (lo + hi) / 2;
                            const probe = new Map(solved);
                            probe.set(src.id, mid);
                            if (evalNetAtOfficial(probe) >= targetPensionAt67Nom) lo = mid;
                            else hi = mid;
                        }
                        const exactFrac = Math.max(0, Math.min(1, Math.floor(lo * 100) / 100));
                        solved.set(src.id, exactFrac);
                        break;
                    }
                }
            }

            for (const [id, f] of solved.entries()) {
                ageFractions.set(id, f);
            }
        }

        const shiftedSources = buildShiftedPensionSources(
            inputs.pensionIncomeSources,
            ageFractions,
            claimAge,
            officialAge,
            safePensionRate
        );

        const pensionModel = buildProjectedPensionModel(
            shiftedSources,
            inputs,
            currentAge,
            officialAge,
            safePensionRate
        );

        // Weighted average applied coefficient across selected sources
        let coeffWeightedSum = 0;
        let coeffWeight = 0;
        for (const p of pensionModel.projected) {
            if (selectedIdsSet.has(p.id) && p.appliedCoefficient > 0) {
                const w = Math.max(1, p.projectedBalance || p.amount || 1);
                coeffWeightedSum += p.appliedCoefficient * w;
                coeffWeight += w;
            }
        }
        const appliedCoefficient = coeffWeight > 0
            ? Math.round(coeffWeightedSum / coeffWeight)
            : actuarialAnnuityCoefficient(claimAge);

        const atClaim = evaluateMonthlyPensionAtAge(claimAge, pensionModel);
        const atOfficial = evaluateMonthlyPensionAtAge(officialAge, pensionModel);
        const atSteady = evaluateMonthlyPensionAtAge(Math.max(officialAge, claimAge), pensionModel);

        // Run REAL retirement projection up to bridgeStopAge (officialAge = 67) with shifted pension active
        const simInputs = {
            ...inputs,
            retirementEndAge: bridgeStopAge,
            includePensionInProjection: true,
            pensionIncomeSources: shiftedSources,
            targetEndBalance: '',
            scenarioEnabled: false,
            scenario: null,
        };

        let proj = null;
        try {
            proj = calculateRetirementProjection(simInputs, null, { skipValidation: true });
        } catch {
            continue;
        }

        const hist = proj?.history || [];
        const lastRow = hist[hist.length - 1];

        // Note: `calculateRetirementProjection` with `includePensionInProjection: true` ALREADY
        // reinvests any pre-bridge pension surplus (`netWithdrawal < 0` in decumulation.js) into the portfolio,
        // so we do NOT add a separate bridge surplus on top of `proj.balanceAtEnd`.
        const lumpAtBridgeStopNom = postBridgeLumpsByAgeNom.get(bridgeStopAge) || 0;
        const projEndNom = Math.max(0, proj?.balanceAtEnd ?? lastRow?.balance ?? 0);
        const portfolioAtBridgeStopNom = Math.round(Math.max(0, projEndNom + lumpAtBridgeStopNom));
        const portfolioAtBridgeStop = Math.round(Math.max(0, projToDisplay(projEndNom, lastRow?.month ?? 0) + nomToDisplayAtAge(lumpAtBridgeStopNom, bridgeStopAge)));

        // Total net withdrawals drawn from portfolio up to bridgeStopAge
        let portfolioDrawsToOfficial = 0;
        for (const h of hist) {
            if (h.phase === 'decumulation' && Math.round(h.age) <= bridgeStopAge) {
                portfolioDrawsToOfficial += projToDisplay(h.yearlyNetWithdrawal ?? h.withdrawal ?? 0, h.month);
            }
        }

        // Phase 2: Simulate identical-spending lifetime net worth from bridgeStopAge (retirementEndAge, e.g. 65) -> LIFETIME_MAX_AGE (100)
        // in NOMINAL account shekels using the user's configured conservative `pensionInterestRate` (e.g. 4%)!
        let balNom = portfolioAtBridgeStopNom;
        const initBalAtRet = Math.max(1, proj?.balanceAtRetirement || balNom || 1);
        const initPrincipal = proj?._accumResult?.totalPrincipal ?? proj?.totalPrincipal ?? initBalAtRet * 0.6;
        let basisRatio = Math.max(0, Math.min(1, initPrincipal / initBalAtRet));
        if (lumpAtBridgeStopNom > 0 && balNom > 0) {
            const preLumpBal = Math.max(0, balNom - lumpAtBridgeStopNom);
            basisRatio = Math.min(1, (preLumpBal * basisRatio + lumpAtBridgeStopNom) / balNom);
        }
        const netWorthByAgeNom = {};
        const netWorthByAge = {};
        netWorthByAgeNom[bridgeStopAge] = Math.round(balNom);
        netWorthByAge[bridgeStopAge] = Math.round(nomToDisplayAtAge(balNom, bridgeStopAge));

        // Build full year-by-year path from `claimAge` (or bridgeStart) to LIFETIME_MAX_AGE for interactive inspection
        const lumpByAgeDisplay = new Map();
        for (const l of lumpSumsIncluded) {
            const a = Math.round(l.age);
            lumpByAgeDisplay.set(a, (lumpByAgeDisplay.get(a) || 0) + l.amountDisplay);
        }

        const yearlyPath = [];
        // Pre-bridgeStopAge years (from claimAge up to bridgeStopAge)
        const histByAge = new Map();
        for (const h of hist) {
            histByAge.set(Math.round(h.age), h);
        }
        for (let age = Math.min(claimAge, bridgeStopAge); age <= bridgeStopAge; age++) {
            const pAge = evaluateMonthlyPensionAtAge(age, pensionModel);
            const hRow = histByAge.get(age);
            const expNomAge = livingExpenseMonthlyNomAtAge(age);
            const portDisp = age === bridgeStopAge
                ? portfolioAtBridgeStop
                : Math.round(Math.max(0, projToDisplay(hRow?.balance ?? 0, hRow?.month ?? 0)));
            const netPenDisp = Math.round(nomToDisplayAtAge(pAge.netMonthly, age));
            const grossPenDisp = Math.round(nomToDisplayAtAge(pAge.grossMonthly, age));
            const expDisp = Math.round(nomToDisplayAtAge(expNomAge, age));
            const netDiff = netPenDisp - expDisp;
            yearlyPath.push({
                age,
                portfolio: portDisp,
                netPensionMonthly: netPenDisp,
                grossPensionMonthly: grossPenDisp,
                livingExpenseMonthly: expDisp,
                portfolioDrawMonthly: netDiff < 0 ? Math.abs(netDiff) : 0,
                surplusReinvestedMonthly: netDiff > 0 ? netDiff : 0,
                lumpSum: lumpByAgeDisplay.get(age) || 0,
            });
        }

        for (let age = bridgeStopAge + 1; age <= LIFETIME_MAX_AGE; age++) {
            // Year (age - 1) -> age: pension active during that year is evaluated at (age - 1)
            const pAge = evaluateMonthlyPensionAtAge(age - 1, pensionModel);
            const annualNetPensionNom = pAge.netMonthly * 12;
            const annualExpNom = livingExpenseMonthlyNomAtAge(age - 1) * 12;
            const gap = annualExpNom - annualNetPensionNom;

            // Portfolio growth at configured conservative pensionInterestRate (nominal)
            const preGrowth = balNom;
            balNom = balNom * (1 + postRetNomDecimal);
            if (balNom > 0 && preGrowth > 0) {
                basisRatio = Math.max(0, Math.min(1, (preGrowth * basisRatio) / balNom));
            }

            // Inject any pension lump sum maturing at this age (e.g. age 67/68/70)
            const lumpThisAge = postBridgeLumpsByAgeNom.get(age) || 0;
            if (lumpThisAge > 0) {
                const prevBasis = balNom * basisRatio;
                balNom += lumpThisAge;
                basisRatio = balNom > 0 ? Math.min(1, (prevBasis + lumpThisAge) / balNom) : 1;
            }

            if (gap > 0) {
                const profitShare = Math.max(0, 1 - basisRatio);
                const effTax = profitShare * capGainsTaxDecimal;
                const grossDraw = effTax < 0.95 ? gap / (1 - effTax) : gap;
                balNom = Math.max(0, balNom - grossDraw);
            } else if (gap < 0) {
                const surplus = -gap;
                const prevBasis = balNom * basisRatio;
                balNom += surplus;
                basisRatio = balNom > 0 ? Math.min(1, (prevBasis + surplus) / balNom) : 1;
            }
            netWorthByAgeNom[age] = Math.round(balNom);
            netWorthByAge[age] = Math.round(nomToDisplayAtAge(balNom, age));

            const pNow = evaluateMonthlyPensionAtAge(age, pensionModel);
            const netPenDisp = Math.round(nomToDisplayAtAge(pNow.netMonthly, age));
            const grossPenDisp = Math.round(nomToDisplayAtAge(pNow.grossMonthly, age));
            const expDisp = Math.round(nomToDisplayAtAge(livingExpenseMonthlyNomAtAge(age), age));
            const netDiff = netPenDisp - expDisp;
            yearlyPath.push({
                age,
                portfolio: netWorthByAge[age],
                netPensionMonthly: netPenDisp,
                grossPensionMonthly: grossPenDisp,
                livingExpenseMonthly: expDisp,
                portfolioDrawMonthly: netDiff < 0 ? Math.abs(netDiff) : 0,
                surplusReinvestedMonthly: netDiff > 0 ? netDiff : 0,
                lumpSum: lumpByAgeDisplay.get(age) || 0,
            });
        }

        const portfolioAtOfficialNom = netWorthByAgeNom[officialAge] ?? portfolioAtBridgeStopNom;
        const portfolioAtOfficial = netWorthByAge[officialAge] ?? portfolioAtBridgeStop;
        const portfolioAtHorizonNom = netWorthByAgeNom[horizonEvalAge] ?? portfolioAtOfficialNom;
        const portfolioAtHorizon = netWorthByAge[horizonEvalAge] ?? portfolioAtOfficial;

        const grossPensionAtClaimDisplay = Math.round(nomToDisplayAtAge(atClaim.grossMonthly, claimAge));
        const netPensionAtClaimDisplay = Math.round(nomToDisplayAtAge(atClaim.netMonthly, claimAge));
        const netPensionAtOfficialDisplay = Math.round(nomToDisplayAtAge(atOfficial.netMonthly, officialAge));
        const steadyAge = Math.max(officialAge, claimAge);
        const netPensionAtSteadyDisplay = Math.round(nomToDisplayAtAge(atSteady.netMonthly, steadyAge));

        // Consistent with the displayed `portfolioAtHorizon` (age 70) column where all claiming ages (60..70) are active
        const totalMonthlyIncomeAtOfficial = Math.round(netPensionAtOfficialDisplay + (portfolioAtOfficial * capitalIncomeRateDecimal) / 12);
        const totalMonthlyIncomeAtSteady = Math.round(netPensionAtSteadyDisplay + (portfolioAtHorizon * capitalIncomeRateDecimal) / 12);

        // Per-source breakdown (combines early + deferred slices when partial claiming is active)
        const byParentProjected = new Map();
        for (const p of pensionModel.projected) {
            const key = p._parentId || p.id;
            if (!byParentProjected.has(key)) byParentProjected.set(key, []);
            byParentProjected.get(key).push(p);
        }
        const perSource = eligibleSources.map((src) => {
            const slices = byParentProjected.get(src.id) || [];
            const srcFrac = ageFractions.get(src.id) ?? 0;
            const isShifted = srcFrac > 0;
            const earlySlice = slices.find((s) => s.id === src.id) || slices[0];
            const deferredSlice = slices.find((s) => s.id !== src.id) || null;
            const effectiveStartAge = isShifted ? claimAge : src.baseStartAge;
            const earlyGrossNom = earlySlice ? (earlySlice.providentAnnuityAmount ?? earlySlice.amount ?? 0) : 0;
            const deferredGrossNom = deferredSlice ? (deferredSlice.providentAnnuityAmount ?? deferredSlice.amount ?? 0) : 0;
            const totalGrossDisplay = Math.round(
                nomToDisplayAtAge(earlyGrossNom, effectiveStartAge) +
                (deferredSlice ? nomToDisplayAtAge(deferredGrossNom, src.baseStartAge) : 0)
            );
            const balanceNom = slices.reduce((sum, s) => sum + (s?.projectedBalance ?? 0), 0);
            const coeff = earlySlice?.appliedCoefficient ?? earlySlice?.providentAnnuityCoefficient ?? src.baseCoefficient;
            return {
                id: src.id,
                name: src.name,
                type: src.type,
                isShifted,
                isPartial: Boolean(deferredSlice),
                earlyFractionPct: Math.round(srcFrac * 100),
                startAge: effectiveStartAge,
                appliedCoefficient: coeff ? Math.round(coeff) : null,
                projectedBalance: Math.round(nomToDisplayAtAge(balanceNom, effectiveStartAge)),
                grossMonthly: totalGrossDisplay,
                earlyGrossMonthly: isShifted ? Math.round(nomToDisplayAtAge(earlyGrossNom, effectiveStartAge)) : 0,
            };
        });

        const activeFracs = Array.from(ageFractions.values()).filter((f) => f > 0);
        const avgFracPct = activeFracs.length > 0
            ? Math.round((activeFracs.reduce((s, v) => s + v, 0) / activeFracs.length) * 100)
            : (claimMode === 'targetAt67' && claimAge < officialAge ? 0 : 100);

        rows.push({
            claimAge,
            isOfficialAge: claimAge === officialAge,
            isBeforeOfficial: claimAge < officialAge,
            appliedFractionPct: avgFracPct,
            appliedCoefficient,
            perSource,
            grossPensionAtClaim: grossPensionAtClaimDisplay,
            netPensionAtClaim: netPensionAtClaimDisplay,
            taxPctAtClaim: atClaim.effectiveTaxPct,
            netPensionAtOfficial: netPensionAtOfficialDisplay,
            netPensionAtSteady: netPensionAtSteadyDisplay,
            niNetAtOfficial: Math.round(nomToDisplayAtAge(atOfficial.niNetMonthly, officialAge)),
            portfolioAtOfficial,
            portfolioAtOfficialNom,
            portfolioAtHorizon,
            portfolioAtHorizonNom,
            portfolioDrawsToOfficial: Math.round(portfolioDrawsToOfficial),
            totalMonthlyIncomeAtOfficial,
            totalMonthlyIncomeAtSteady,
            netWorthAtTarget: netWorthByAge[targetWealthAge] ?? portfolioAtHorizon,
            netWorthByAge,
            netWorthByAgeNom,
            yearlyPath,
        });
    }

    if (rows.length === 0) {
        return { hasEligibleSources: true, eligibleSources, rows: [] };
    }

    // Compare each row against the baseline officialAge (67) row
    const baselineRow = rows.find((r) => r.claimAge === officialAge) || rows[rows.length - 1];

    for (const row of rows) {
        row.portfolioDeltaAtOfficial = row.portfolioAtOfficial - baselineRow.portfolioAtOfficial;
        row.portfolioDeltaAtHorizon = row.portfolioAtHorizon - baselineRow.portfolioAtHorizon;
        row.pensionDeltaAtSteady = row.netPensionAtSteady - baselineRow.netPensionAtSteady;
        row.incomeDeltaAtSteady = row.totalMonthlyIncomeAtSteady - baselineRow.totalMonthlyIncomeAtSteady;
        row.netWorthDeltaAtTarget = row.netWorthAtTarget - baselineRow.netWorthAtTarget;

        // Break-even age vs officialAge (67) — computed on nominal netWorthByAgeNom (at identical age, invariant to display mode)
        let breakEvenAge = null;
        if (row.claimAge < baselineRow.claimAge) {
            if (row.portfolioAtHorizonNom <= baselineRow.portfolioAtHorizonNom) {
                breakEvenAge = baselineRow.claimAge; // Never ahead even at officialAge
            } else {
                for (let age = horizonEvalAge; age <= LIFETIME_MAX_AGE; age++) {
                    if ((baselineRow.netWorthByAgeNom[age] ?? 0) >= (row.netWorthByAgeNom[age] ?? 0)) {
                        breakEvenAge = age;
                        break;
                    }
                }
            }
        } else if (row.claimAge > baselineRow.claimAge) {
            if (row.portfolioAtHorizonNom >= baselineRow.portfolioAtHorizonNom) {
                breakEvenAge = row.claimAge;
            } else {
                for (let age = horizonEvalAge; age <= LIFETIME_MAX_AGE; age++) {
                    if ((row.netWorthByAgeNom[age] ?? 0) >= (baselineRow.netWorthByAgeNom[age] ?? 0)) {
                        breakEvenAge = age;
                        break;
                    }
                }
            }
        }
        row.breakEvenAgeVsOfficial = breakEvenAge;
    }

    const feasibleRows = (claimMode === 'targetAt67' && targetPensionAt67Input > 0)
        ? rows.filter((r) => r.netPensionAtOfficial >= targetPensionAt67Input - 1)
        : rows;
    const candidateRows = feasibleRows.length > 0 ? feasibleRows : rows;
    const bestByNetWorth = candidateRows.reduce((best, r) => (r.netWorthAtTarget > best.netWorthAtTarget ? r : best), candidateRows[0]);
    const bestByIncome = rows.reduce((best, r) => (r.totalMonthlyIncomeAtSteady > best.totalMonthlyIncomeAtSteady ? r : best), rows[0]);

    return {
        hasEligibleSources: true,
        eligibleSources,
        selectedSourceIds: [...selectedIdsSet],
        officialAge,
        bridgeStopAge,
        horizonEvalAge,
        targetWealthAge,
        claimMode,
        targetPensionAt67: claimMode === 'targetAt67' ? targetPensionAt67Input : null,
        targetAt67Feasible: claimMode === 'targetAt67' ? feasibleRows.length > 0 : true,
        minNetAtOfficial,
        maxNetAtOfficial,
        postOfficialRatePct: Math.round(postOfficialNominalRatePct * 10) / 10,
        valueView: usePurchasingPower ? 'today' : 'account',
        lumpSumsIncluded,
        baselineRow,
        bestByNetWorth,
        bestByIncome,
        rows,
    };
}

/**
 * Builds a 2D matrix of (progressive early-claim tier × claiming age 60..officialAge-1)
 * powering both the Heatmap and the Efficient Frontier (Pension at 67 vs Lifetime Wealth) views.
 *
 * Tiers are ordered by source efficiency (lowest permanent penalty per early shekel first —
 * e.g. managers insurance before pension fund).
 */
export function buildEarlyPensionMatrix(inputs, options = {}) {
    const eligibleSources = getEligibleEarlyPensionSources(inputs);
    if (eligibleSources.length === 0) {
        return { hasEligibleSources: false, ages: [], tiers: [], baseline: null };
    }

    const officialAge = Math.round(parseFloat(inputs.pensionOfficialRetirementAge) || 67);
    const retirementStartAge = parseFloat(inputs.retirementStartAge) || 55;
    const minAge = Math.max(EARLY_PENSION_MIN_AGE, Math.ceil(retirementStartAge));
    const safePensionRate = inputs.pensionInterestRate !== undefined && inputs.pensionInterestRate !== ''
        ? (parseFloat(inputs.pensionInterestRate) || 4)
        : (parseFloat(inputs.annualReturnRate) || 4);

    // Rank sources by lowest permanent penalty per shekel at minAge (highest retentionRatio first)
    const ranked = eligibleSources
        .map((src) => {
            const yearsEarly = Math.max(0, src.baseStartAge - minAge);
            const coeffRatio = actuarialAnnuityCoefficient(minAge) / actuarialAnnuityCoefficient(src.baseStartAge);
            const srcNom = src.raw?.currentAsset?.returnRate !== undefined && src.raw?.currentAsset?.returnRate !== ''
                ? parseFloat(src.raw.currentAsset.returnRate)
                : safePensionRate;
            const srcNomDec = (Number.isFinite(srcNom) ? srcNom : safePensionRate) / 100;
            const retentionRatio = 1 / (Math.pow(1 + srcNomDec, yearsEarly) * coeffRatio);
            return { src, retentionRatio };
        })
        .sort((a, b) => b.retentionRatio - a.retentionRatio)
        .map((r) => r.src);

    const shortName = (name) => {
        const clean = String(name || '').trim();
        if (clean.length <= 16) return clean;
        return `${clean.slice(0, 15)}…`;
    };

    const tierDefs = [];
    if (ranked.length === 1) {
        const s0 = ranked[0];
        for (const pct of [25, 50, 75, 100]) {
            tierDefs.push({
                id: `single_${pct}`,
                labelHe: `${pct}% ${shortName(s0.name)}`,
                labelEn: `${pct}% ${shortName(s0.name)}`,
                fractions: { [s0.id]: pct / 100 },
            });
        }
    } else {
        const primary = ranked[0];
        const rest = ranked.slice(1);
        const restLabel = rest.length === 1 ? shortName(rest[0].name) : 'שאר המקורות';
        const restLabelEn = rest.length === 1 ? shortName(rest[0].name) : 'Other sources';
        const makeFracs = (pFrac, rFrac) => {
            const f = { [primary.id]: pFrac };
            for (const r of rest) f[r.id] = rFrac;
            return f;
        };
        tierDefs.push(
            { id: 'p50', labelHe: `50% ${shortName(primary.name)}`, labelEn: `50% ${shortName(primary.name)}`, fractions: makeFracs(0.5, 0) },
            { id: 'p100', labelHe: `100% ${shortName(primary.name)}`, labelEn: `100% ${shortName(primary.name)}`, fractions: makeFracs(1, 0) },
            { id: 'p100_r25', labelHe: `100% ${shortName(primary.name)} + 25% ${restLabel}`, labelEn: `100% ${shortName(primary.name)} + 25% ${restLabelEn}`, fractions: makeFracs(1, 0.25) },
            { id: 'p100_r50', labelHe: `100% ${shortName(primary.name)} + 50% ${restLabel}`, labelEn: `100% ${shortName(primary.name)} + 50% ${restLabelEn}`, fractions: makeFracs(1, 0.5) },
            { id: 'p100_r75', labelHe: `100% ${shortName(primary.name)} + 75% ${restLabel}`, labelEn: `100% ${shortName(primary.name)} + 75% ${restLabelEn}`, fractions: makeFracs(1, 0.75) },
            { id: 'all100', labelHe: '100% מכל המקורות', labelEn: '100% All Sources', fractions: makeFracs(1, 1) },
        );
    }

    const ages = [];
    for (let a = minAge; a < officialAge; a++) ages.push(a);

    let baseline = null;
    let minDelta = Infinity;
    let maxDelta = -Infinity;
    let bestCell = null;

    const tiers = tierDefs.map((def) => {
        const res = runEarlyPensionAnalysis(inputs, {
            sourceFractions: def.fractions,
            targetWealthAge: options.targetWealthAge ?? 90,
            purchasingPower: Boolean(options.purchasingPower),
            claimMode: 'custom',
            maxClaimAge: officialAge,
        });

        if (!baseline && res?.baselineRow) {
            baseline = {
                claimAge: res.baselineRow.claimAge,
                netPensionAtOfficial: res.baselineRow.netPensionAtOfficial,
                netWorthAtTarget: res.baselineRow.netWorthAtTarget,
                portfolioAtHorizon: res.baselineRow.portfolioAtHorizon,
            };
        }

        const cellsByAge = new Map();
        for (const r of (res?.rows || [])) {
            if (r.claimAge >= officialAge) continue;
            const claimPoint = r.yearlyPath?.find((p) => p.age === r.claimAge);
            const livingExpAtClaim = claimPoint?.livingExpenseMonthly ?? 0;
            const cell = {
                tierId: def.id,
                tierLabelHe: def.labelHe,
                tierLabelEn: def.labelEn,
                fractions: def.fractions,
                claimAge: r.claimAge,
                netPensionAtClaim: r.netPensionAtClaim,
                netPensionAtOfficial: r.netPensionAtOfficial,
                portfolioAtHorizon: r.portfolioAtHorizon,
                portfolioDeltaAtOfficial: r.portfolioDeltaAtOfficial,
                netWorthAtTarget: r.netWorthAtTarget,
                netWorthDeltaAtTarget: r.netWorthDeltaAtTarget,
                coversSpendingAtClaim: livingExpAtClaim > 0 ? r.netPensionAtClaim >= livingExpAtClaim : false,
            };
            cellsByAge.set(r.claimAge, cell);
            if (cell.netWorthDeltaAtTarget < minDelta) minDelta = cell.netWorthDeltaAtTarget;
            if (cell.netWorthDeltaAtTarget > maxDelta) maxDelta = cell.netWorthDeltaAtTarget;
            if (!bestCell || cell.netWorthAtTarget > bestCell.netWorthAtTarget) bestCell = cell;
        }

        return {
            ...def,
            cells: ages.map((a) => cellsByAge.get(a) || null),
        };
    });

    return {
        hasEligibleSources: true,
        officialAge,
        targetWealthAge: options.targetWealthAge ?? 90,
        ages,
        tiers,
        baseline,
        bestCell,
        minDelta: Number.isFinite(minDelta) ? minDelta : 0,
        maxDelta: Number.isFinite(maxDelta) ? maxDelta : 0,
    };
}
