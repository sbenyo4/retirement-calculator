import {
    projectCurrentPensionSource,
    buildPensionProjectionModel,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    resolveContributionYears,
} from './pensionCalculator';
import { canShowPurchasingPower } from './valueView';

/**
 * Compute combined & separated wealth snapshots across liquid savings and pension/provident sources
 * at three milestone ages: today (currentAge), retirement start (retirementStartAge), and end (retirementEndAge).
 *
 * Rules:
 * - Only enabled pension/provident sources with a positive `currentAsset.balance` are included.
 * - Sources marked `includedInSavings: true` are separated into `excludedSources` (for transparency,
 *   not added to totals) to prevent double-counting overlapping assets (e.g. study funds / provident investment).
 * - Annuity sources that have already started paying at a milestone age contribute 0 to capital balance
 *   and are flagged `status: 'annuity'` (with their monthly gross annuity noted). Partially split sources
 *   keep their deferred slice accumulating until `deferredStartAge` (`status: 'partial_annuity'`).
 * - Lump-sum sources that already matured into the liquid portfolio (when `includePensionInProjection` is on)
 *   are flagged `status: 'merged_to_portfolio'` and contribute 0 to avoid double-counting.
 */
export function calculateTotalBalances({ inputs, accountResults, purchasingPower = false }) {
    const safeInputs = inputs || {};
    const currentAge = parseFloat(safeInputs.currentAge) || 0;
    const retirementStartAge = parseFloat(safeInputs.retirementStartAge) || currentAge;
    const retirementEndAge = parseFloat(safeInputs.retirementEndAge) || retirementStartAge;
    const officialAge = parseFloat(safeInputs.pensionOfficialRetirementAge) || 67;
    const defaultPensionRate = safeInputs.pensionInterestRate !== undefined && safeInputs.pensionInterestRate !== ''
        ? parseFloat(safeInputs.pensionInterestRate)
        : (parseFloat(safeInputs.annualReturnRate) || 4);
    const safeDefaultRate = Number.isFinite(defaultPensionRate) ? defaultPensionRate : 4;
    const includePensionInProjection = Boolean(safeInputs.includePensionInProjection);

    const inflationPct = parseFloat(safeInputs.inflationRate) || 0;
    const nominalModel = safeInputs.inflationModel !== 'real';
    const usePurchasingPower = Boolean(purchasingPower) && canShowPurchasingPower(safeInputs);

    const toDisplay = (val, age) => {
        const clean = Math.max(0, Number(val) || 0);
        if (!usePurchasingPower || !nominalModel || inflationPct <= 0) return Math.round(clean);
        const yrs = Math.max(0, age - currentAge);
        return Math.round(clean / Math.pow(1 + inflationPct / 100, yrs));
    };

    const milestones = [
        { key: 'today', age: currentAge },
        { key: 'retirement', age: retirementStartAge },
        { key: 'end', age: retirementEndAge },
        { key: 'official', age: officialAge },
    ];

    const liquidAtEndRaw = Math.max(0, accountResults?.balanceAtEnd ?? 0);
    const computeLiquidAtOfficialRaw = () => {
        if (Math.abs(officialAge - retirementEndAge) < 0.05) return liquidAtEndRaw;
        if (officialAge < retirementEndAge) {
            const hist = Array.isArray(accountResults?.history) ? accountResults.history : [];
            if (hist.length > 0) {
                let best = hist[0];
                let bestDiff = Math.abs((best?.age ?? 0) - officialAge);
                for (const row of hist) {
                    const diff = Math.abs((row?.age ?? 0) - officialAge);
                    if (diff < bestDiff) {
                        best = row;
                        bestDiff = diff;
                    }
                }
                if (best && Number.isFinite(best.balance)) {
                    return Math.max(0, best.balance);
                }
            }
            return liquidAtEndRaw;
        }
        // Post-bridge growth from retirementEndAge -> officialAge at conservative pensionInterestRate
        const extraYears = Math.max(0, officialAge - retirementEndAge);
        return liquidAtEndRaw * Math.pow(1 + safeDefaultRate / 100, extraYears);
    };

    const liquidRaw = {
        today: Math.max(0, parseFloat(safeInputs.currentSavings) || 0),
        retirement: Math.max(0, accountResults?.balanceAtRetirement ?? 0),
        end: liquidAtEndRaw,
        official: computeLiquidAtOfficialRaw(),
    };

    const liquid = {
        today: toDisplay(liquidRaw.today, currentAge),
        retirement: toDisplay(liquidRaw.retirement, retirementStartAge),
        end: toDisplay(liquidRaw.end, retirementEndAge),
        official: toDisplay(liquidRaw.official, officialAge),
    };

    const rawSources = Array.isArray(safeInputs.pensionIncomeSources) ? safeInputs.pensionIncomeSources : [];
    const activeSources = [];
    const excludedSources = [];

    for (const src of rawSources) {
        if (!src || src.enabled === false || src.type === 'nationalInsurance') continue;
        const baseBalance = parseFloat(src.currentAsset?.balance) || 0;
        if (!src.currentAsset || baseBalance <= 0) continue;

        const proj = projectCurrentPensionSource(src, currentAge, officialAge, safeDefaultRate);
        const assetAge = parseFloat(src.currentAsset.ageAtDate);
        const projectionAge = Number.isFinite(assetAge) ? assetAge : currentAge;
        const ratePct = Number.isFinite(proj?.appliedReturnRate) ? proj.appliedReturnRate : safeDefaultRate;
        const rateDec = ratePct / 100;
        const startAge = parseFloat(src.startAge) || officialAge;
        const isPensionAnnuity = src.currentAsset.kind === 'pension';

        const earlyFrac = (isPensionAnnuity && proj?.deferredClaim?.amount > 0)
            ? Math.max(0, Math.min(1, parseFloat(src.earlyClaimFraction) || 1))
            : 1;
        const deferredAge = proj?.deferredClaim?.startAge ? parseFloat(proj.deferredClaim.startAge) : null;

        const balanceAt = (age) => baseBalance * Math.pow(1 + rateDec, Math.max(0, age - projectionAge));

        const evalAtMilestone = (mKey, age) => {
            if (isPensionAnnuity) {
                if (age < startAge - 1e-6) {
                    return {
                        status: 'accumulating',
                        balance: toDisplay(balanceAt(age), age),
                        annuityMonthly: 0,
                    };
                }
                if (earlyFrac < 0.999 && deferredAge && age < deferredAge - 1e-6) {
                    const remainingFrac = 1 - earlyFrac;
                    return {
                        status: 'partial_annuity',
                        balance: toDisplay(balanceAt(age) * remainingFrac, age),
                        annuityMonthly: toDisplay(proj?.amount || 0, age),
                        remainingFraction: remainingFrac,
                    };
                }
                const totalAnnuity = (proj?.amount || 0) + (proj?.deferredClaim?.amount || 0);
                return {
                    status: 'annuity',
                    balance: 0,
                    annuityMonthly: toDisplay(totalAnnuity, age),
                };
            }

            // Capital / provident / severance source
            if (age < startAge - 1e-6) {
                return {
                    status: 'accumulating',
                    balance: toDisplay(balanceAt(age), age),
                    annuityMonthly: 0,
                };
            }
            if (includePensionInProjection && startAge <= retirementEndAge + 1e-6 && mKey !== 'today') {
                return {
                    status: 'merged_to_portfolio',
                    balance: 0,
                    annuityMonthly: toDisplay(proj?.providentAnnuityAmount || 0, age),
                };
            }
            const remainingCapAtStart = Math.max(0, (proj?.projectedBalance || balanceAt(startAge)) - (proj?.providentAnnuityCapitalUsed || 0));
            const grownCap = remainingCapAtStart * Math.pow(1 + safeDefaultRate / 100, Math.max(0, age - startAge));
            return {
                status: 'capital_available',
                balance: toDisplay(grownCap, age),
                annuityMonthly: toDisplay(proj?.providentAnnuityAmount || 0, age),
            };
        };

        const entry = {
            id: src.id,
            name: src.name || '',
            nameEn: src.nameEn || src.name || '',
            kind: src.currentAsset.kind || (isPensionAnnuity ? 'pension' : 'provident'),
            startAge,
            deferredStartAge: deferredAge,
            returnRate: ratePct,
            includedInSavings: Boolean(src.includedInSavings),
            values: {
                today: evalAtMilestone('today', currentAge),
                retirement: evalAtMilestone('retirement', retirementStartAge),
                end: evalAtMilestone('end', retirementEndAge),
                official: evalAtMilestone('official', officialAge),
            },
        };

        if (entry.includedInSavings) {
            excludedSources.push(entry);
        } else {
            activeSources.push(entry);
        }
    }

    const pensionTotal = { today: 0, retirement: 0, end: 0, official: 0 };
    const annuityMonthlyTotal = { today: 0, retirement: 0, end: 0, official: 0 };
    for (const s of activeSources) {
        for (const m of milestones) {
            pensionTotal[m.key] += s.values[m.key].balance;
            annuityMonthlyTotal[m.key] += s.values[m.key].annuityMonthly || 0;
        }
    }

    const excludedTotal = { today: 0, retirement: 0, end: 0, official: 0 };
    for (const s of excludedSources) {
        for (const m of milestones) {
            excludedTotal[m.key] += s.values[m.key].balance;
        }
    }

    const combined = {
        today: liquid.today + pensionTotal.today,
        retirement: liquid.retirement + pensionTotal.retirement,
        end: liquid.end + pensionTotal.end,
        official: liquid.official + pensionTotal.official,
    };

    const liquidSharePct = {};
    const pensionSharePct = {};
    for (const m of milestones) {
        const tot = combined[m.key];
        liquidSharePct[m.key] = tot > 0 ? Math.round((liquid[m.key] / tot) * 100) : 0;
        pensionSharePct[m.key] = tot > 0 ? 100 - liquidSharePct[m.key] : 0;
    }

    return {
        milestones: {
            todayAge: currentAge,
            retirementAge: retirementStartAge,
            endAge: retirementEndAge,
            officialAge,
        },
        usePurchasingPower,
        liquid,
        pensionTotal,
        annuityMonthlyTotal,
        combined,
        liquidSharePct,
        pensionSharePct,
        activeSources,
        excludedSources,
        excludedTotal,
    };
}

function evaluateNetMonthlyPensionAtAge(model, targetAge) {
    const { nonNISources, niSource, niParams, baseParams, contribYears, familyStatus } = model;
    const incomeExclNI = calculateIncomeAtAge(nonNISources, targetAge, baseParams);
    let niMonthly = 0;
    if (niSource && niSource.enabled !== false) {
        const niStart = parseFloat(niSource.startAge);
        const niEnd = niSource.endAge === null || niSource.endAge === '' ? null : parseFloat(niSource.endAge);
        if ((isNaN(niStart) || targetAge >= niStart) && (niEnd === null || isNaN(niEnd) || targetAge < niEnd)) {
            if (niSource.autoCalculated) {
                const niRes = calculateNationalInsurance(
                    targetAge,
                    resolveContributionYears(niSource.details?.contributionYears, contribYears),
                    niParams,
                    familyStatus,
                    incomeExclNI.workIncome
                );
                niMonthly = niRes.netMonthly || 0;
            } else {
                niMonthly = parseFloat(niSource.amount) || 0;
            }
        }
    }
    return Math.round((incomeExclNI?.totalNet || 0) + niMonthly);
}

/**
 * Compute per-profile comparison metrics:
 *  - `pensionNetAtEnd`: net monthly pension at the profile's `retirementEndAge` (e.g. 60 or 65)
 *  - `endAge`: the profile's `retirementEndAge`
 *  - `pensionNetAt67`: net monthly pension at age 67 (annuities + NI after tax & 161d exemption)
 *  - `savingsAt67`: liquid investment/savings portfolio at age 67 (EXCLUDING pension/provident lump sums)
 */
export function computeAge67ComparisonMetrics(colInputs, colResult, targetAge = 67) {
    if (!colInputs || !colResult) {
        return { pensionNetAtEnd: null, endAge: null, pensionNetAt67: null, savingsAt67: null };
    }

    const endAge = Math.round(parseFloat(colInputs.retirementEndAge) || targetAge);

    // 1. Liquid savings at age 67 (excluding provident/pension capital sources)
    const balances = calculateTotalBalances({
        inputs: { ...colInputs, pensionOfficialRetirementAge: targetAge },
        accountResults: colResult,
        purchasingPower: false,
    });
    const savingsAt67 = balances.liquid.official;

    // 2. Net monthly pension at `endAge` and at age 67 (including NI + Form 161d when eligible)
    let pensionNetAtEnd = 0;
    let pensionNetAt67 = 0;
    const sources = Array.isArray(colInputs.pensionIncomeSources) ? colInputs.pensionIncomeSources : [];
    if (sources.length > 0) {
        try {
            const model = buildPensionProjectionModel(colInputs, { deflateReturns: false });
            pensionNetAtEnd = evaluateNetMonthlyPensionAtAge(model, endAge);
            pensionNetAt67 = endAge === targetAge
                ? pensionNetAtEnd
                : evaluateNetMonthlyPensionAtAge(model, targetAge);
        } catch {
            pensionNetAtEnd = 0;
            pensionNetAt67 = 0;
        }
    }

    return { pensionNetAtEnd, endAge, pensionNetAt67, savingsAt67 };
}
