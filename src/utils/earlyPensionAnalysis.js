import { calculateRetirementProjection } from './calculator';
import { canShowPurchasingPower } from './valueView';
import {
    buildProjectedPensionLumpSums,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    getIncomeSourcesWithProvidentAnnuities,
    getNationalInsuranceSourceParameters,
    projectCurrentPensionSource,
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
            const baseStartAge = Math.round(parseFloat(s.startAge) || officialAge);
            const manualCoeff = parseFloat(s.currentAsset?.coefficient) || parseFloat(s.pensionCoefficient) || 0;
            const autoCoeff = Math.round((Math.max(baseStartAge + 20, 87) - baseStartAge) * 12);
            const baseCoefficient = manualCoeff > 0 ? Math.round(manualCoeff) : autoCoeff;
            return {
                id: s.id,
                name: s.name || s.label || s.type || 'Pension',
                type: s.type || 'pension',
                baseStartAge,
                hasManualCoefficient: manualCoeff > 0,
                manualCoefficient: manualCoeff > 0 ? manualCoeff : null,
                baseCoefficient,
                balance: parseFloat(s.currentAsset?.balance) || 0,
                monthlyAmount: parseFloat(s.amount) || 0,
                raw: s,
            };
        });
}

function toRealRatePct(nominalPct, inflationPct) {
    if (!inflationPct) return nominalPct || 0;
    return (((1 + (nominalPct || 0) / 100) / Math.max(0.01, 1 + inflationPct / 100)) - 1) * 100;
}

/**
 * Clones pensionIncomeSources shifting each source according to `sourceFractions[src.id]`
 * (0 = stay at baseStartAge, 0 < f < 1 = split into early f at claimAge + deferred 1-f at baseStartAge,
 * 1 = full shift to claimAge). For claimAge >= officialAge, any source with fraction > 0 shifts 100%.
 */
function buildShiftedPensionSources(allSources, sourceFractionsMap, claimAge, officialAge, realPensionRatePct, inflationPct) {
    const result = [];

    for (const src of (allSources || [])) {
        if (!src || src.enabled === false) {
            result.push(src);
            continue;
        }
        const rawFrac = sourceFractionsMap.get(src.id) ?? 0;
        if (rawFrac <= 0) {
            result.push(src);
            continue;
        }
        const frac = claimAge < officialAge ? Math.max(0.05, Math.min(1, rawFrac)) : 1;

        const baseStartAge = parseFloat(src.startAge) || officialAge;
        const coeffRatio = actuarialAnnuityCoefficient(claimAge) / actuarialAnnuityCoefficient(baseStartAge);

        const makeSlice = (sliceFrac, targetAge, isEarlySlice) => {
            const sliceId = isEarlySlice ? src.id : `${src.id}__deferred`;
            if (src.currentAsset && (parseFloat(src.currentAsset.balance) || 0) > 0) {
                const manualCoeff = parseFloat(src.currentAsset.coefficient) || parseFloat(src.pensionCoefficient) || 0;
                const baseAutoCoeff = Math.round((Math.max(baseStartAge + 20, 87) - baseStartAge) * 12);
                const baseCoeff = manualCoeff > 0 ? manualCoeff : baseAutoCoeff;
                const adjustedCoeff = isEarlySlice
                    ? Math.max(100, Math.round(baseCoeff * coeffRatio))
                    : Math.max(100, Math.round(baseCoeff));

                return {
                    ...src,
                    id: sliceId,
                    _parentId: src.id,
                    startAge: targetAge,
                    pensionCoefficient: adjustedCoeff,
                    currentAsset: {
                        ...src.currentAsset,
                        balance: (parseFloat(src.currentAsset.balance) || 0) * sliceFrac,
                        ...(src.currentAsset.targetAnnuity ? { targetAnnuity: (parseFloat(src.currentAsset.targetAnnuity) || 0) * sliceFrac } : {}),
                        coefficient: adjustedCoeff,
                    },
                };
            }

            const baseAmount = parseFloat(src.amount) || 0;
            if (baseAmount > 0 && isEarlySlice && targetAge !== baseStartAge) {
                const yearsShift = targetAge - baseStartAge;
                const srcRateNominal = src.currentAsset?.returnRate !== undefined && src.currentAsset?.returnRate !== ''
                    ? parseFloat(src.currentAsset.returnRate)
                    : null;
                const srcRealRate = srcRateNominal !== null && Number.isFinite(srcRateNominal)
                    ? toRealRatePct(srcRateNominal, inflationPct)
                    : realPensionRatePct;
                const growthFactor = Math.pow(1 + srcRealRate / 100, yearsShift);
                const adjustedAmount = Math.max(0, Math.round((baseAmount * sliceFrac * growthFactor) / coeffRatio));
                return { ...src, id: sliceId, _parentId: src.id, startAge: targetAge, amount: adjustedAmount };
            }

            return {
                ...src,
                id: sliceId,
                _parentId: src.id,
                startAge: targetAge,
                ...(baseAmount > 0 ? { amount: Math.round(baseAmount * sliceFrac) } : {}),
            };
        };

        if (frac < 0.999 && claimAge < baseStartAge) {
            result.push(makeSlice(frac, claimAge, true));
            result.push(makeSlice(1 - frac, baseStartAge, false));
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
    if (niSource) {
        const ni = calculateNationalInsurance(age, contribYears, niParams, familyStatus, res.workIncome || 0);
        niNet = ni?.netMonthly || 0;
        niGross = ni?.totalMonthly || 0;
    }
    return {
        grossMonthly: Math.round((res.totalGross || 0) + niGross),
        netMonthly: Math.round((res.totalNet || 0) + niNet),
        taxMonthly: Math.round(res.tax || 0),
        niNetMonthly: Math.round(niNet),
        effectiveTaxPct: res.effectiveTaxRate || 0,
    };
}

function buildProjectedPensionModel(sources, inputs, currentAge, officialAge, inflationPct, realPensionRatePct) {
    const contribYears = resolveContributionYears(inputs.contributionYears);
    const familyStatus = inputs.familyStatus || 'single';
    const ignoreIncomeTest = Boolean(inputs.fiscalParameters?.ignoreIncomeTest);
    const form161d = inputs.pensionForm161d || null;
    const baseParams = inputs.fiscalParameters
        ? { ...inputs.fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest, ...(form161d ? { form161d } : {}) }
        : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest, ...(form161d ? { form161d } : {}) };

    const projected = (sources || [])
        .filter((s) => s && s.enabled !== false)
        .map((s) => {
            if (s.currentAsset && inflationPct !== 0 && s.currentAsset.returnRate !== undefined && s.currentAsset.returnRate !== '') {
                const realSrcRate = toRealRatePct(parseFloat(s.currentAsset.returnRate), inflationPct);
                return projectCurrentPensionSource(
                    { ...s, currentAsset: { ...s.currentAsset, returnRate: realSrcRate } },
                    currentAge,
                    officialAge,
                    realPensionRatePct
                );
            }
            return projectCurrentPensionSource(s, currentAge, officialAge, realPensionRatePct);
        });

    const annuitySources = getIncomeSourcesWithProvidentAnnuities(projected);
    const nonNISources = annuitySources.filter((s) => s.type !== 'nationalInsurance');
    const niSource = annuitySources.find((s) => s.type === 'nationalInsurance') || null;
    const niParams = getNationalInsuranceSourceParameters(niSource, baseParams);

    return {
        projected,
        annuitySources,
        nonNISources,
        niSource,
        niParams,
        baseParams,
        contribYears,
        familyStatus,
    };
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
    const realPensionRatePct = toRealRatePct(safePensionRate, inflationPct);

    const minAge = Math.max(EARLY_PENSION_MIN_AGE, Math.ceil(retirementStartAge));
    const maxAge = Math.max(minAge, Math.min(EARLY_PENSION_MAX_AGE, options.maxClaimAge ?? EARLY_PENSION_MAX_AGE));
    const bridgeStopAge = Math.max(Math.ceil(retirementStartAge), Math.round(parseFloat(inputs.retirementEndAge) || officialAge));
    const horizonEvalAge = Math.max(bridgeStopAge, officialAge, maxAge);
    const targetWealthAge = Math.max(horizonEvalAge + 5, Math.min(LIFETIME_MAX_AGE, Number(options.targetWealthAge) || 90));

    // Post-67 portfolio return & capital-income rate: use the user's configured pensionInterestRate
    const postOfficialNominalRatePct = safePensionRate;
    const realPostRetDecimal = toRealRatePct(postOfficialNominalRatePct, inflationPct) / 100;
    const capitalIncomeRateDecimal = Math.max(0, postOfficialNominalRatePct) / 100;
    const capGainsTaxDecimal = Math.min(0.5, Math.max(0, (parseFloat(inputs.taxRate) || 25) / 100));

    // Identical target monthly net living expense across all scenarios
    const desiredMonthlyNet = Math.max(0, parseFloat(inputs.monthlyNetIncomeDesired) || 0);
    const annualLivingExpense = desiredMonthlyNet * 12;
    const claimMode = options.claimMode ?? 'full'; // 'full' | 'target' | 'custom'
    const nominalBridgeReturn = inputs.enableBuckets
        ? (parseFloat(inputs.bucketSurplusRate) || parseFloat(inputs.annualReturnRate) || 5)
        : (parseFloat(inputs.annualReturnRate) || 5);
    const realBridgeReturnDecimal = toRealRatePct(nominalBridgeReturn, inflationPct) / 100;
    const nominalModel = inputs.inflationModel !== 'real';
    const usePurchasingPower = Boolean(options.purchasingPower) && canShowPurchasingPower(inputs);
    const inflDecimal = inflationPct / 100;
    // Scale factor to convert a real (today's shekels) amount into the displayed value view at a given age
    const toDisplayAtAge = (realVal, age) => (
        !usePurchasingPower && nominalModel && inflDecimal > 0
            ? realVal * Math.pow(1 + inflDecimal, Math.max(0, age - currentAge))
            : realVal
    );
    // Scale factor to convert a projection engine nominal amount at `month` into the displayed value view
    const projToDisplay = (projVal, month) => (
        usePurchasingPower && nominalModel && inflDecimal > 0
            ? projVal * Math.pow(1 + inflDecimal, -Math.max(0, month || 0) / 12)
            : projVal
    );
    const projToReal = (projVal, month) => (
        nominalModel && inflDecimal > 0
            ? projVal * Math.pow(1 + inflDecimal, -Math.max(0, month || 0) / 12)
            : projVal
    );

    // Summarize ALL pension lump-sum capital sources (e.g. study fund / capital provident / 161d commutation)
    // Lump sums with age < bridgeStopAge enter during Phase 1 (calculator.js);
    // lump sums with age >= bridgeStopAge (e.g. age 67!) are injected in Phase 2 at their exact payout age.
    const lumpSumsIncluded = (() => {
        try {
            const lumps = buildProjectedPensionLumpSums({ ...inputs, includePensionInProjection: true }) || [];
            return lumps
                .filter((l) => Number.isFinite(l.age) && l.age <= LIFETIME_MAX_AGE && l.amount > 0)
                .map((l) => ({
                    label: l.label || l.id,
                    age: l.age,
                    amountReal: Math.round(l.amount),
                    amountDisplay: Math.round(toDisplayAtAge(l.amount, l.age)),
                }));
        } catch {
            return [];
        }
    })();
    const postBridgeLumpsByAge = new Map();
    for (const l of lumpSumsIncluded) {
        const a = Math.round(l.age);
        if (a >= bridgeStopAge) {
            postBridgeLumpsByAge.set(a, (postBridgeLumpsByAge.get(a) || 0) + l.amountReal);
        }
    }

    const rows = [];

    for (let claimAge = minAge; claimAge <= maxAge; claimAge++) {
        // Resolve the effective per-source fraction map for this age
        const ageFractions = new Map(baseSourceFractions);
        if (claimAge < officialAge && claimMode === 'target' && desiredMonthlyNet > 0) {
            // Target net monthly pension in real terms that matches the user's plan spending at `claimAge`
            const targetNetRealAtClaim = (!usePurchasingPower && nominalModel && inflDecimal > 0)
                ? desiredMonthlyNet / Math.pow(1 + inflDecimal, Math.max(0, claimAge - currentAge))
                : desiredMonthlyNet;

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
                    const srcReal = toRealRatePct(Number.isFinite(srcNominal) ? srcNominal : safePensionRate, inflationPct) / 100;
                    // Fraction of base annuity retained if claimed at claimAge (higher = cheaper to claim early!)
                    const retentionRatio = 1 / (Math.pow(1 + srcReal, yearsEarly) * coeffRatio);
                    return { src, retentionRatio };
                })
                .sort((a, b) => b.retentionRatio - a.retentionRatio);

            // Start with 0% for all enabled sources, then greedily fill 100% of the most efficient source first,
            // and binary-search only the marginal source that crosses `targetNetRealAtClaim`.
            const solved = new Map(Array.from(baseSourceFractions.entries()).map(([id]) => [id, 0]));
            const evalNet = (fracMap) => {
                const s = buildShiftedPensionSources(
                    inputs.pensionIncomeSources, fracMap, claimAge, officialAge, realPensionRatePct, inflationPct
                );
                const m = buildProjectedPensionModel(s, inputs, currentAge, officialAge, inflationPct, realPensionRatePct);
                return evaluateMonthlyPensionAtAge(claimAge, m).netMonthly;
            };

            for (const { src } of rankedSources) {
                const withFull = new Map(solved);
                withFull.set(src.id, 1);
                const netWithFull = evalNet(withFull);
                if (netWithFull <= targetNetRealAtClaim) {
                    solved.set(src.id, 1);
                } else {
                    // Binary search exact fraction of this marginal source to hit targetNetRealAtClaim
                    let lo = 0;
                    let hi = 1;
                    for (let iter = 0; iter < 16; iter++) {
                        const mid = (lo + hi) / 2;
                        const probe = new Map(solved);
                        probe.set(src.id, mid);
                        if (evalNet(probe) > targetNetRealAtClaim) hi = mid;
                        else lo = mid;
                    }
                    const exactFrac = Math.max(0, Math.min(1, Math.round(((lo + hi) / 2) * 100) / 100));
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
        }

        const shiftedSources = buildShiftedPensionSources(
            inputs.pensionIncomeSources,
            ageFractions,
            claimAge,
            officialAge,
            realPensionRatePct,
            inflationPct
        );

        const pensionModel = buildProjectedPensionModel(
            shiftedSources,
            inputs,
            currentAge,
            officialAge,
            inflationPct,
            realPensionRatePct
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

        // Reinvest any net pension surplus above living expenses during the bridge (claimAge .. bridgeStopAge - 1)
        let bridgeSurplusAtOfficialReal = 0;
        if (desiredMonthlyNet > 0) {
            for (let a = Math.max(Math.ceil(retirementStartAge), claimAge); a < bridgeStopAge; a++) {
                const pA = evaluateMonthlyPensionAtAge(a, pensionModel);
                const annualSurplus = Math.max(0, (pA.netMonthly - desiredMonthlyNet) * 12);
                if (annualSurplus <= 0) continue;
                bridgeSurplusAtOfficialReal += annualSurplus * Math.pow(1 + realBridgeReturnDecimal, Math.max(0, bridgeStopAge - a - 0.5));
            }
        }

        const lumpAtBridgeStopReal = postBridgeLumpsByAge.get(bridgeStopAge) || 0;
        const portfolioAtBridgeStopReal = Math.round(Math.max(0, projToReal(proj?.balanceAtEnd ?? lastRow?.balance ?? 0, lastRow?.month ?? 0) + bridgeSurplusAtOfficialReal + lumpAtBridgeStopReal));
        const portfolioAtBridgeStop = Math.round(Math.max(0, projToDisplay(proj?.balanceAtEnd ?? lastRow?.balance ?? 0, lastRow?.month ?? 0) + toDisplayAtAge(bridgeSurplusAtOfficialReal + lumpAtBridgeStopReal, bridgeStopAge)));

        // Total net withdrawals drawn from portfolio up to bridgeStopAge
        let portfolioDrawsToOfficial = 0;
        for (const h of hist) {
            if (h.phase === 'decumulation' && Math.round(h.age) <= bridgeStopAge) {
                portfolioDrawsToOfficial += projToDisplay(h.yearlyNetWithdrawal ?? h.withdrawal ?? 0, h.month);
            }
        }

        // Phase 2: Simulate identical-spending lifetime net worth from bridgeStopAge (retirementEndAge, e.g. 65) -> LIFETIME_MAX_AGE (100)
        // using the user's configured conservative `pensionInterestRate` (e.g. 4%) consistently for ALL post-bridge years!
        let balReal = portfolioAtBridgeStopReal;
        const initBalAtRet = Math.max(1, proj?.balanceAtRetirement || balReal || 1);
        const initPrincipal = proj?._accumResult?.totalPrincipal ?? proj?.totalPrincipal ?? initBalAtRet * 0.6;
        let basisRatio = Math.max(0, Math.min(1, initPrincipal / initBalAtRet));
        if (lumpAtBridgeStopReal > 0 && balReal > 0) {
            const preLumpBal = Math.max(0, balReal - lumpAtBridgeStopReal);
            basisRatio = Math.min(1, (preLumpBal * basisRatio + lumpAtBridgeStopReal) / balReal);
        }
        const netWorthByAgeReal = {};
        const netWorthByAge = {};
        netWorthByAgeReal[bridgeStopAge] = Math.round(balReal);
        netWorthByAge[bridgeStopAge] = Math.round(toDisplayAtAge(balReal, bridgeStopAge));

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
        let runningBridgeSurplusReal = 0;
        for (let age = Math.min(claimAge, bridgeStopAge); age <= bridgeStopAge; age++) {
            const pAge = evaluateMonthlyPensionAtAge(age, pensionModel);
            const hRow = histByAge.get(age);
            if (age < bridgeStopAge && age >= Math.max(Math.ceil(retirementStartAge), claimAge) && desiredMonthlyNet > 0) {
                const annSurplus = Math.max(0, (pAge.netMonthly - desiredMonthlyNet) * 12);
                runningBridgeSurplusReal = runningBridgeSurplusReal * (1 + realBridgeReturnDecimal) + annSurplus;
            } else if (age === bridgeStopAge) {
                runningBridgeSurplusReal = bridgeSurplusAtOfficialReal;
            }
            const portDisp = age === bridgeStopAge
                ? portfolioAtBridgeStop
                : Math.round(Math.max(0, projToDisplay(hRow?.balance ?? 0, hRow?.month ?? 0) + toDisplayAtAge(runningBridgeSurplusReal, age)));
            const netPenDisp = Math.round(toDisplayAtAge(pAge.netMonthly, age));
            const grossPenDisp = Math.round(toDisplayAtAge(pAge.grossMonthly, age));
            const expDisp = Math.round(
                !usePurchasingPower && nominalModel && inflDecimal > 0
                    ? desiredMonthlyNet
                    : (nominalModel && inflDecimal > 0
                        ? desiredMonthlyNet * Math.pow(1 + inflDecimal, -Math.max(0, age - currentAge))
                        : desiredMonthlyNet)
            );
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
            const annualNetPension = pAge.netMonthly * 12;
            const gap = annualLivingExpense - annualNetPension;

            // Portfolio growth at configured pensionInterestRate (real)
            const preGrowth = balReal;
            balReal = balReal * (1 + realPostRetDecimal);
            if (balReal > 0 && preGrowth > 0) {
                basisRatio = Math.max(0, Math.min(1, (preGrowth * basisRatio) / balReal));
            }

            // Inject any pension lump sum maturing at this age (e.g. age 68/70)
            const lumpThisAge = postBridgeLumpsByAge.get(age) || 0;
            if (lumpThisAge > 0) {
                const prevBasis = balReal * basisRatio;
                balReal += lumpThisAge;
                basisRatio = balReal > 0 ? Math.min(1, (prevBasis + lumpThisAge) / balReal) : 1;
            }

            if (gap > 0) {
                const profitShare = Math.max(0, 1 - basisRatio);
                const effTax = profitShare * capGainsTaxDecimal;
                const grossDraw = effTax < 0.95 ? gap / (1 - effTax) : gap;
                balReal = Math.max(0, balReal - grossDraw);
            } else if (gap < 0) {
                const surplus = -gap;
                const prevBasis = balReal * basisRatio;
                balReal += surplus;
                basisRatio = balReal > 0 ? Math.min(1, (prevBasis + surplus) / balReal) : 1;
            }
            netWorthByAgeReal[age] = Math.round(balReal);
            netWorthByAge[age] = Math.round(toDisplayAtAge(balReal, age));

            const pNow = evaluateMonthlyPensionAtAge(age, pensionModel);
            const netPenDisp = Math.round(toDisplayAtAge(pNow.netMonthly, age));
            const grossPenDisp = Math.round(toDisplayAtAge(pNow.grossMonthly, age));
            const expDisp = Math.round(toDisplayAtAge(desiredMonthlyNet, age));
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

        const portfolioAtOfficialReal = netWorthByAgeReal[officialAge] ?? portfolioAtBridgeStopReal;
        const portfolioAtOfficial = netWorthByAge[officialAge] ?? portfolioAtBridgeStop;
        const portfolioAtHorizonReal = netWorthByAgeReal[horizonEvalAge] ?? portfolioAtOfficialReal;
        const portfolioAtHorizon = netWorthByAge[horizonEvalAge] ?? portfolioAtOfficial;

        const grossPensionAtClaimDisplay = Math.round(toDisplayAtAge(atClaim.grossMonthly, claimAge));
        const netPensionAtClaimDisplay = Math.round(toDisplayAtAge(atClaim.netMonthly, claimAge));
        const netPensionAtOfficialDisplay = Math.round(toDisplayAtAge(atOfficial.netMonthly, officialAge));
        const steadyAge = Math.max(officialAge, claimAge);
        const netPensionAtSteadyDisplay = Math.round(toDisplayAtAge(atSteady.netMonthly, steadyAge));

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
            const earlyGrossReal = earlySlice ? (earlySlice.providentAnnuityAmount ?? earlySlice.amount ?? 0) : 0;
            const deferredGrossReal = deferredSlice ? (deferredSlice.providentAnnuityAmount ?? deferredSlice.amount ?? 0) : 0;
            const totalGrossDisplay = Math.round(
                toDisplayAtAge(earlyGrossReal, effectiveStartAge) +
                (deferredSlice ? toDisplayAtAge(deferredGrossReal, src.baseStartAge) : 0)
            );
            const balanceReal = slices.reduce((sum, s) => sum + (s?.projectedBalance ?? 0), 0);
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
                projectedBalance: Math.round(toDisplayAtAge(balanceReal, effectiveStartAge)),
                grossMonthly: totalGrossDisplay,
                earlyGrossMonthly: isShifted ? Math.round(toDisplayAtAge(earlyGrossReal, effectiveStartAge)) : 0,
            };
        });

        const activeFracs = Array.from(ageFractions.values()).filter((f) => f > 0);
        const avgFracPct = activeFracs.length > 0
            ? Math.round((activeFracs.reduce((s, v) => s + v, 0) / activeFracs.length) * 100)
            : 100;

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
            niNetAtOfficial: Math.round(toDisplayAtAge(atOfficial.niNetMonthly, officialAge)),
            portfolioAtOfficial,
            portfolioAtOfficialReal,
            portfolioAtHorizon,
            portfolioAtHorizonReal,
            portfolioDrawsToOfficial: Math.round(portfolioDrawsToOfficial),
            totalMonthlyIncomeAtOfficial,
            totalMonthlyIncomeAtSteady,
            netWorthAtTarget: netWorthByAge[targetWealthAge] ?? portfolioAtHorizon,
            netWorthByAge,
            netWorthByAgeReal,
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

        // Break-even age vs officialAge (67) — computed on real netWorthByAgeReal so it is invariant to display mode
        let breakEvenAge = null;
        if (row.claimAge < baselineRow.claimAge) {
            if (row.portfolioAtHorizonReal <= baselineRow.portfolioAtHorizonReal) {
                breakEvenAge = baselineRow.claimAge; // Never ahead even at officialAge
            } else {
                for (let age = horizonEvalAge; age <= LIFETIME_MAX_AGE; age++) {
                    if ((baselineRow.netWorthByAgeReal[age] ?? 0) >= (row.netWorthByAgeReal[age] ?? 0)) {
                        breakEvenAge = age;
                        break;
                    }
                }
            }
        } else if (row.claimAge > baselineRow.claimAge) {
            if (row.portfolioAtHorizonReal >= baselineRow.portfolioAtHorizonReal) {
                breakEvenAge = row.claimAge;
            } else {
                for (let age = horizonEvalAge; age <= LIFETIME_MAX_AGE; age++) {
                    if ((row.netWorthByAgeReal[age] ?? 0) >= (baselineRow.netWorthByAgeReal[age] ?? 0)) {
                        breakEvenAge = age;
                        break;
                    }
                }
            }
        }
        row.breakEvenAgeVsOfficial = breakEvenAge;
    }

    const bestByNetWorth = rows.reduce((best, r) => (r.netWorthAtTarget > best.netWorthAtTarget ? r : best), rows[0]);
    const bestByIncome = rows.reduce((best, r) => (r.totalMonthlyIncomeAtSteady > best.totalMonthlyIncomeAtSteady ? r : best), rows[0]);

    return {
        hasEligibleSources: true,
        eligibleSources,
        selectedSourceIds: [...selectedIdsSet],
        officialAge,
        bridgeStopAge,
        horizonEvalAge,
        targetWealthAge,
        postOfficialRatePct: Math.round(postOfficialNominalRatePct * 10) / 10,
        valueView: usePurchasingPower ? 'today' : 'account',
        lumpSumsIncluded,
        baselineRow,
        bestByNetWorth,
        bestByIncome,
        rows,
    };
}
