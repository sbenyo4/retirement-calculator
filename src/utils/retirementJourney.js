import { EVENT_TYPES } from '../constants';
import { isNominalModel } from './calculator';
import { isLifeEventPast } from './calculators/helpers';
import {
    buildPensionProjectionModel,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    getPensionView,
    resolveContributionYears,
} from './pensionCalculator';
import { simulatePostPlanSavings } from './postPlanSavings';
import { buildBudgetIncomeByYear } from './retirementSummary';

const EARLY_PENSION_EXTRA_YEARS = 5;

function buildPensionModel(inputs, fiscalParameters, familyStatus, options) {
    const rawSources = Array.isArray(inputs?.pensionIncomeSources)
        ? inputs.pensionIncomeSources.filter((s) => s && s.enabled !== false)
        : [];
    if (rawSources.length === 0) return null;

    const model = buildPensionProjectionModel(
        {
            ...inputs,
            ...(fiscalParameters ? { fiscalParameters } : {}),
            ...(familyStatus ? { familyStatus } : {}),
        },
        options
    );

    return {
        officialAge: model.officialAge,
        annuitySources: model.annuitySources,
        nonNISources: model.nonNISources,
        niSource: model.niSource,
        niParams: model.niParams,
        baseParams: model.baseParams,
        contribYears: model.contribYears,
        familyStatus: model.familyStatus,
    };
}

function getPensionAtAge(pensionModel, age) {
    if (!pensionModel) {
        return {
            pensionGrossMonthly: 0,
            pensionNetMonthly: 0,
            pensionTaxMonthly: 0,
            niMonthly: 0,
            activeSources: [],
            startingSources: [],
        };
    }
    const { nonNISources, niSource, niParams, baseParams, contribYears, familyStatus, annuitySources } = pensionModel;
    const incomeExclNI = calculateIncomeAtAge(nonNISources, age, baseParams);

    let niMonthly = 0;
    let niActive = false;
    if (niSource && niSource.enabled !== false) {
        const niStart = parseFloat(niSource.startAge);
        const niEnd = niSource.endAge === null || niSource.endAge === '' ? null : parseFloat(niSource.endAge);
        if ((isNaN(niStart) || age >= niStart) && (niEnd === null || isNaN(niEnd) || age < niEnd)) {
            niActive = true;
            if (niSource.autoCalculated) {
                const niRes = calculateNationalInsurance(
                    age,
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

    const totalNonNIGross = Math.max(0, incomeExclNI.totalGross || 0);
    const totalNonNINet = Math.max(0, incomeExclNI.totalNet || 0);
    const netToGrossRatio = totalNonNIGross > 0 ? totalNonNINet / totalNonNIGross : 1;

    const activeSources = (incomeExclNI.sources || [])
        .filter((s) => !s.isLumpSum && (parseFloat(s.amount) || 0) > 0)
        .map((s) => {
            const gross = Math.max(0, parseFloat(s.amount) || 0);
            const net = s.isTaxable === false ? gross : gross * netToGrossRatio;
            return {
                id: s.id,
                name: s.name || s.nameEn || 'קצבה',
                nameEn: s.nameEn || s.name || 'Pension',
                type: s.type,
                grossMonthly: gross,
                netMonthly: net,
            };
        });

    if (niActive && niMonthly > 0) {
        activeSources.push({
            id: niSource.id || 'ni',
            name: niSource.name || 'ביטוח לאומי',
            nameEn: niSource.nameEn || 'National Insurance',
            type: 'nationalInsurance',
            grossMonthly: niMonthly,
            netMonthly: niMonthly,
        });
    }

    const ageInt = Math.round(age);
    const startingSources = annuitySources
        .filter((s) => {
            if (s.enabled === false || s.isLumpSum) return false;
            const sa = Math.round(parseFloat(s.startAge));
            return Number.isFinite(sa) && sa === ageInt;
        })
        .map((s) => ({
            id: s.id,
            name: s.name || s.nameEn || (s.type === 'nationalInsurance' ? 'ביטוח לאומי' : 'קצבה'),
            nameEn: s.nameEn || s.name || (s.type === 'nationalInsurance' ? 'National Insurance' : 'Pension'),
            type: s.type,
        }));

    return {
        pensionGrossMonthly: Math.round(totalNonNIGross),
        pensionNetMonthly: Math.round(totalNonNINet),
        pensionTaxMonthly: Math.max(0, Math.round(incomeExclNI.tax || 0)),
        niMonthly: Math.max(0, Math.round(niMonthly || 0)),
        activeSources,
        startingSources,
    };
}

function buildAdditionalIncomeMap(inputs) {
    const map = {};
    const list = Array.isArray(inputs?.additionalYearlyIncome) ? inputs.additionalYearlyIncome : [];
    for (const item of list) {
        if (!item || item.enabled === false) continue;
        const from = parseInt(item.startYear, 10);
        const to = item.endYear ? parseInt(item.endYear, 10) : from;
        const amount = parseFloat(item.monthlyAmount) || 0;
        if (amount > 0 && Number.isFinite(from) && Number.isFinite(to) && to >= from) {
            for (let y = from; y <= to; y++) {
                map[y] = (map[y] || 0) + amount;
            }
        }
    }
    return map;
}

/**
 * Pension of a plan row. When a pension or National Insurance starts in the middle of the row (a fractional
 * current age), the row shows the monthly average actually received in it, so pension and portfolio add up.
 */
function getPensionForPlanRow(pensionModel, age, paidMonthly, cpiPct) {
    const current = getPensionAtAge(pensionModel, age);
    const now = current.pensionNetMonthly + current.niMonthly;
    if (!(paidMonthly > 0) || paidMonthly <= now * (1 + cpiPct / 100) + 1) return current;
    const next = getPensionAtAge(pensionModel, age + 1);
    const growth = next.pensionNetMonthly + next.niMonthly - now;
    if (!(growth > 0)) return current;
    const share = Math.min(1, (paidMonthly - now) / growth);
    const blend = (a, b) => a + (b - a) * share;
    const currentById = new Map(current.activeSources.map((s) => [s.id, s]));
    return {
        ...current,
        pensionGrossMonthly: blend(current.pensionGrossMonthly, next.pensionGrossMonthly),
        pensionNetMonthly: blend(current.pensionNetMonthly, next.pensionNetMonthly),
        pensionTaxMonthly: blend(current.pensionTaxMonthly, next.pensionTaxMonthly),
        niMonthly: blend(current.niMonthly, next.niMonthly),
        activeSources: next.activeSources.map((s) => ({
            ...s,
            grossMonthly: blend(currentById.get(s.id)?.grossMonthly || 0, s.grossMonthly),
            netMonthly: blend(currentById.get(s.id)?.netMonthly || 0, s.netMonthly),
        })),
    };
}

function buildLifeEventsByYear(inputs) {
    const byYear = new Map();
    const autoDisablePast = inputs?.autoDisablePastEvents !== false;
    const rawEvents = Array.isArray(inputs?.lifeEvents) ? inputs.lifeEvents : [];

    const pushToYear = (year, item) => {
        if (!Number.isFinite(year)) return;
        if (!byYear.has(year)) byYear.set(year, []);
        byYear.get(year).push(item);
    };

    for (const ev of rawEvents) {
        if (!ev || ev.enabled === false) continue;
        if (autoDisablePast && isLifeEventPast(ev)) continue;

        const startYear = parseInt(ev.startDate?.year, 10);
        if (!Number.isFinite(startYear)) continue;

        const amount = parseFloat(ev.amount ?? ev.monthlyChange ?? 0) || 0;
        const isOneTime = ev.type === EVENT_TYPES.ONE_TIME_INCOME || ev.type === EVENT_TYPES.ONE_TIME_EXPENSE;
        const isIncome = ev.type === EVENT_TYPES.ONE_TIME_INCOME || ev.type === EVENT_TYPES.INCOME_CHANGE;
        const isExpense = ev.type === EVENT_TYPES.ONE_TIME_EXPENSE || ev.type === EVENT_TYPES.EXPENSE_CHANGE;
        const isContrib = ev.type === EVENT_TYPES.CONTRIBUTION_CHANGE;

        const label = ev.description?.trim() || (
            ev.type === EVENT_TYPES.ONE_TIME_INCOME ? 'הכנסה חד-פעמית'
                : ev.type === EVENT_TYPES.ONE_TIME_EXPENSE ? 'הוצאה חד-פעמית'
                    : ev.type === EVENT_TYPES.CONTRIBUTION_CHANGE ? 'שינוי הפקדה'
                        : ev.type === EVENT_TYPES.INCOME_CHANGE ? 'שינוי הכנסה'
                            : 'שינוי הוצאה'
        );

        pushToYear(startYear, {
            id: ev.id,
            type: ev.type,
            label,
            amount,
            isOneTime,
            isIncome,
            isExpense,
            isContrib,
            endYear: ev.endDate?.year ? parseInt(ev.endDate.year, 10) : null,
        });
    }

    return byYear;
}

/**
 * Builds a unified year-by-year retirement journey from today through early pension years:
 *   Phase 1: 'accumulation' (today -> retirementStartAge) — deposits + life events + balance
 *   Phase 2: 'bridge'       (retirementStartAge -> retirementEndAge) — withdrawals, extra income, budget expenses
 *   Phase 3: 'pension'      (retirementEndAge + 1 -> max(retirementEndAge, officialAge + 5)) — pension + NI + capital interest vs budget
 */
export function buildRetirementJourney({
    inputs,
    results,
    budgetData = null,
    fiscalParameters = null,
    familyStatus = null,
    purchasingPowerView = false,
    budgetInflationRatePct = 0,
    budgetTargetRatio = 0.75,
    now = new Date(),
} = {}) {
    const history = Array.isArray(results?.history) ? results.history : [];
    if (!inputs || history.length === 0) {
        return {
            rows: [],
            milestones: [],
            summary: null,
            hasBudget: false,
            hasPension: false,
            hasBuckets: Boolean(inputs?.enableBuckets),
            phases: { accumulationCount: 0, bridgeCount: 0, pensionCount: 0 },
        };
    }

    const currentAge = parseFloat(inputs.currentAge) || 30;
    const retStartAge = parseFloat(inputs.retirementStartAge) || 60;
    const retEndAge = Math.max(retStartAge, parseFloat(inputs.retirementEndAge) || 65);
    const officialAge = parseFloat(inputs.pensionOfficialRetirementAge) || 67;
    const journeyEndAge = Math.max(Math.ceil(retEndAge), Math.ceil(officialAge) + EARLY_PENSION_EXTRA_YEARS);
    const hasBuckets = Boolean(inputs.enableBuckets);
    const baseYear = now.getFullYear();

    const nominalModel = isNominalModel(inputs);
    const cpiPct = Math.max(0, parseFloat(inputs.inflationRate) || 0);
    const officialAgeInt = Math.round(officialAge);

    // The amounts every pension screen shows (see getPensionView)
    const pensionModel = buildPensionModel(inputs, fiscalParameters, familyStatus, {
        view: getPensionView(inputs, purchasingPowerView),
    });
    const hasPension = Boolean(pensionModel);
    const additionalIncomeByYear = buildAdditionalIncomeMap(inputs);
    const lifeEventsByYear = buildLifeEventsByYear(inputs);
    const incomeOverrides = inputs.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object'
        ? inputs.yearlyIncomeOverrides
        : {};
    const baseDesiredMonthly = parseFloat(inputs.monthlyNetIncomeDesired) || 0;

    // 1. Aggregate history rows by calendar year (covers accumulation + bridge)
    // Note: in history, each snapshot i >= 1 records the end of a period [prevAge -> currAge].
    // For decumulation (bridge) rows, the active age during that year is prevAge (e.g. a 60->65 bridge
    // has 5 bridge years at ages 60, 61, 62, 63, 64, and at age 65 Phase 3 / pension begins).
    const byYear = new Map();
    let prevBalance = Math.max(0, history[0]?.balance ?? parseFloat(inputs.currentSavings) ?? 0);

    for (let i = 0; i < history.length; i++) {
        const h = history[i];
        const age = Number(h.age) || currentAge;
        const prevAge = i > 0 ? (Number(history[i - 1]?.age) || age) : age;
        const isDecum = h.phase === 'decumulation';
        const displayAge = isDecum && i > 0 ? prevAge : age;
        const year = h.calendarYear ?? Math.round(baseYear + (age - currentAge));
        const balance = Math.max(0, Number(h.balance) || 0);
        const contrib = !isDecum ? Math.max(0, Number(h.contribution) || 0) : 0;
        const grossW = isDecum ? Math.max(0, Number(h.yearlyGrossWithdrawal ?? h.withdrawal) || 0) : 0;
        const netW = isDecum ? Math.max(0, Number(h.yearlyNetWithdrawal ?? (grossW - (Number(h.yearlyTaxPaid) || 0))) || 0) : 0;
        const pensionPaid = isDecum ? Math.max(0, Number(h.yearlyPensionIncome) || 0) : 0;
        const taxW = isDecum ? Math.max(0, (Number(h.yearlyTaxPaid) || 0) + (Number(h.safeRefillTax) || 0)) : 0;

        let interest = 0;
        if (typeof h.interestEarned === 'number' && Number.isFinite(h.interestEarned)) {
            interest = h.interestEarned;
        } else if (i > 0) {
            interest = balance - prevBalance - contrib + grossW + (Number(h.safeRefillTax) || 0);
        }

        const existing = byYear.get(year);
        if (!existing) {
            byYear.set(year, {
                year,
                age: Math.round(displayAge * 10) / 10,
                ageInt: Math.floor(displayAge + 0.05),
                phase: isDecum ? 'bridge' : 'accumulation',
                isTransitionYear: false,
                hasBuckets,
                startBalance: i === 0 ? balance : prevBalance,
                endBalance: balance,
                safeBucket: hasBuckets ? Math.max(0, Number(h.safeBucket) || 0) : 0,
                surplusBucket: hasBuckets ? Math.max(0, Number(h.surplusBucket) || 0) : 0,
                safeWithdrawal: hasBuckets && isDecum ? Math.max(0, Number(h.safeWithdrawal) || 0) : 0,
                surplusWithdrawal: hasBuckets && isDecum ? Math.max(0, Number(h.surplusWithdrawal) || 0) : 0,
                yearlyContribution: contrib,
                yearlyGrossWithdrawal: grossW,
                yearlyNetWithdrawal: netW,
                yearlyPensionIncome: pensionPaid,
                yearlyTaxPaid: taxW,
                interestEarned: interest,
                decumMonths: isDecum ? (i > 0 ? Math.max(1, Math.round((h.month || 0) - (history[i - 1]?.month || 0))) : 12) : 0,
                accumMonths: !isDecum ? (i > 0 ? Math.max(0, Math.round((h.month || 0) - (history[i - 1]?.month || 0))) : 0) : 0,
            });
        } else {
            const switchedToBridge = existing.phase === 'accumulation' && isDecum;
            existing.age = Math.round(displayAge * 10) / 10;
            existing.ageInt = Math.floor(displayAge + 0.05);
            if (isDecum) existing.phase = 'bridge';
            if (switchedToBridge) existing.isTransitionYear = true;
            existing.endBalance = balance;
            if (hasBuckets) {
                existing.safeBucket = Math.max(0, Number(h.safeBucket) || 0);
                existing.surplusBucket = Math.max(0, Number(h.surplusBucket) || 0);
                if (isDecum) {
                    existing.safeWithdrawal += Math.max(0, Number(h.safeWithdrawal) || 0);
                    existing.surplusWithdrawal += Math.max(0, Number(h.surplusWithdrawal) || 0);
                }
            }
            existing.yearlyContribution += contrib;
            existing.yearlyGrossWithdrawal += grossW;
            existing.yearlyNetWithdrawal += netW;
            existing.yearlyPensionIncome += pensionPaid;
            existing.yearlyTaxPaid += taxW;
            existing.interestEarned += interest;
            const deltaM = i > 0 ? Math.max(0, Math.round((h.month || 0) - (history[i - 1]?.month || 0))) : 0;
            if (isDecum) existing.decumMonths += deltaM;
            else existing.accumMonths += deltaM;
        }
        prevBalance = balance;
    }

    const coreRows = Array.from(byYear.values()).sort((a, b) => a.year - b.year);

    // 2. Extend with Phase 3: Early Pension years (starting AT retirementEndAge, e.g. 65, up to journeyEndAge)
    const lastCore = coreRows[coreRows.length - 1];
    const retEndAgeInt = Math.round(retEndAge);
    const firstPensionAge = lastCore ? Math.max(retEndAgeInt, lastCore.ageInt + 1) : retEndAgeInt;
    const lastCoreYear = lastCore ? lastCore.year : Math.round(baseYear + (retEndAge - currentAge));

    // The savings after the plan, the same as on every other screen: they complete the pension up to the target
    const postPlan = simulatePostPlanSavings({
        inputs: { ...inputs, ...(fiscalParameters ? { fiscalParameters } : {}), ...(familyStatus ? { familyStatus } : {}) },
        results,
        now,
    });
    const growth = postPlan.growth;

    let runningBal = lastCore ? lastCore.endBalance : 0;

    const pensionRows = [];
    for (let age = firstPensionAge; age <= journeyEndAge; age++) {
        const index = age - firstPensionAge;
        const exactAge = retEndAge + index;
        const total = postPlan.year(index);
        const inView = (amount) => postPlan.toView(amount, exactAge, purchasingPowerView);
        const startBalance = runningBal;
        runningBal = postPlan.toView(total.endBalance, exactAge + 1, purchasingPowerView);
        const lumpSum = inView(total.lumpSum);
        // The balance at the plan's end age is shown without capital received that day, as in the summary
        const startLump = index === 0 ? 0 : inView(total.startLump);
        const gross = inView(total.gross);
        const added = inView(total.added);
        // Buckets exist only until the pension rate starts; from then on the savings are one sum
        const safeShare = growth.safeShareAt(exactAge + 1);

        pensionRows.push({
            year: lastCoreYear + 1 + index,
            age,
            ageInt: age,
            exactAge,
            phase: 'pension',
            isTransitionYear: false,
            startBalance,
            endBalance: runningBal,
            hasBuckets: safeShare !== null,
            safeBucket: runningBal * (safeShare ?? 0),
            surplusBucket: safeShare === null ? 0 : runningBal * (1 - safeShare),
            yearlyContribution: 0,
            yearlyGrossWithdrawal: gross,
            yearlyNetWithdrawal: inView(total.net),
            yearlyPensionIncome: inView(total.pension),
            yearlyTaxPaid: inView(total.tax),
            yearlySurplusAdded: added,
            yearlyAdditionalIncome: inView(total.additional),
            yearlySpending: inView(total.spending),
            fundedShare: total.net + total.unfunded > 0 ? total.net / (total.net + total.unfunded) : 1,
            interestEarned: runningBal - startBalance - lumpSum + gross - added,
            injectedCommutation: Math.round(lumpSum),
            startLump,
            decumMonths: 12,
            accumMonths: 0,
        });
    }

    const allRawRows = [...coreRows, ...pensionRows];

    // The balance at the age written on the row, for the chart. A saving year is named by its last age and a
    // retirement year by its first, so from retirement on it is the balance the year starts with.
    allRawRows.forEach((row, i) => {
        const previous = allRawRows[i - 1];
        if (row.phase === 'accumulation') {
            row.balanceAtAge = row.endBalance;
            row.safeBucketAtAge = row.safeBucket;
        } else if (!previous || previous.phase === 'accumulation') {
            row.balanceAtAge = results.balanceAtRetirement ?? row.startBalance;
            row.safeBucketAtAge = hasBuckets ? (results.safeBucketAtRetirement ?? row.safeBucket) : 0;
        } else {
            row.balanceAtAge = row.startBalance + (row.startLump || 0);
            row.safeBucketAtAge = previous.safeBucket;
        }
    });

    // 3. Compute budget expenses for retirement years (bridge + pension only; NOT accumulation)
    const retirementYears = allRawRows
        .filter((r) => r.phase !== 'accumulation')
        .map((r) => r.year);

    const effectiveBudgetInflation = !purchasingPowerView && budgetInflationRatePct > 0
        ? budgetInflationRatePct / 100
        : 0;

    const budgetPlan = buildBudgetIncomeByYear(budgetData, retirementYears, {
        bufferPct: 0,
        baseYear,
        inflationRate: effectiveBudgetInflation,
    });
    const hasBudget = Boolean(budgetPlan?.hasBudget);

    // 4. Enrich every row with income, expenses, gap, status, events, and milestones
    const ranOutAgeInt = results?.ranOutAtAge != null ? Math.floor(results.ranOutAtAge) : null;

    const milestones = [];
    const seenMilestoneKeys = new Set();
    const addMilestone = (row, key, type, labelHe, labelEn) => {
        const dedupeKey = `${key}_${row.year}`;
        if (seenMilestoneKeys.has(dedupeKey)) return;
        seenMilestoneKeys.add(dedupeKey);
        const ms = { key, type, year: row.year, age: row.ageInt, labelHe, labelEn };
        row.milestones.push(ms);
        milestones.push(ms);
    };

    const rows = allRawRows.map((raw) => {
        const yearsFromNow = Math.max(0, raw.year - baseYear);
        const events = lifeEventsByYear.get(raw.year) || [];

        const enriched = {
            ...raw,
            events,
            milestones: [],
            // Accumulation years intentionally leave income/expense null (only deposits + life events)
            monthlyContribution: raw.phase === 'accumulation' || raw.yearlyContribution > 0
                ? Math.round(raw.yearlyContribution / Math.max(1, raw.accumMonths || 12))
                : 0,
            portfolioNetMonthly: null,
            pensionNetMonthly: null,
            pensionTaxMonthly: null,
            niMonthly: null,
            additionalIncomeMonthly: null,
            activePensionSources: [],
            totalMonthlyIncome: null,
            targetMonthlyIncome: null,
            monthlyExpense: null,
            monthlyGap: null,
            status: 'accumulating', // 'accumulating' | 'healthy' | 'tight' | 'deficit'
        };

        if (raw.phase !== 'accumulation') {
            const overrideVal = parseFloat(incomeOverrides[raw.year]);
            const rawTarget = Number.isFinite(overrideVal) && overrideVal > 0 ? overrideVal : baseDesiredMonthly;
            const targetMonthly = raw.phase === 'pension' ? Math.round(raw.yearlySpending / 12) : purchasingPowerView && nominalModel && cpiPct > 0
                ? Math.round(rawTarget / Math.pow(1 + cpiPct / 100, yearsFromNow))
                : Math.round(rawTarget);

            const addIncRaw = additionalIncomeByYear[raw.year] || 0;
            const additionalIncomeMonthly = raw.phase === 'pension' ? Math.round(raw.yearlyAdditionalIncome / 12) : purchasingPowerView && nominalModel && cpiPct > 0
                ? Math.round(addIncRaw / Math.pow(1 + cpiPct / 100, yearsFromNow))
                : Math.round(addIncRaw);

            const activeDecumMonths = Math.max(1, Math.min(12, raw.decumMonths || 12));
            const pensionInfo = getPensionForPlanRow(
                pensionModel, raw.exactAge ?? raw.ageInt, raw.yearlyPensionIncome / activeDecumMonths, cpiPct
            );
            const pensionNetMonthly = Math.round(pensionInfo.pensionNetMonthly);
            const pensionTaxMonthly = Math.round(pensionInfo.pensionTaxMonthly);
            const niMonthly = Math.round(pensionInfo.niMonthly);
            const activePensionSources = pensionInfo.activeSources.map((s) => ({
                ...s,
                grossMonthly: Math.round(s.grossMonthly),
                netMonthly: Math.round(s.netMonthly),
            }));

            // In bridge phase: portfolio withdrawal is the actual simulated net draw.
            // Note: history slices run on anniversary months (not Jan-Dec), so when yearlyIncomeOverrides
            // vary across calendar years, a funded FIXED-strategy slice can blend two adjacent years' targets.
            // Use the exact calendar-year target (matching Summary's Budget vs Target) when funded & FIXED.
            const rawSimulatedPortfolioNet = raw.phase === 'bridge'
                ? Math.round(raw.yearlyNetWithdrawal / activeDecumMonths)
                : 0;
            const isFixedStrategy = !inputs.withdrawalStrategy || inputs.withdrawalStrategy === 'fixed' || results?.goalSeekBaseWithdrawal != null;
            const hasYearlyOverrides = Object.keys(incomeOverrides).length > 0;
            // The pension rises with the CPI during the year while the row shows its amount at this age. When the
            // year is funded, that small difference is not a shortfall: the portfolio pays exactly the rest.
            const pensionIncome = pensionNetMonthly + niMonthly;
            const isPensionTimingGap = !purchasingPowerView && pensionIncome > 0
                && Math.abs(rawSimulatedPortfolioNet + additionalIncomeMonthly + pensionIncome - targetMonthly) <= pensionIncome * (cpiPct / 100);
            const portfolioNetMonthly = raw.phase === 'bridge'
                ? (isFixedStrategy && (hasYearlyOverrides || isPensionTimingGap) && raw.endBalance > 0 && targetMonthly > 0
                    ? Math.max(0, targetMonthly - additionalIncomeMonthly - pensionNetMonthly - niMonthly)
                    : rawSimulatedPortfolioNet)
                // After the plan the savings pay whatever the pension does not cover, as long as they last
                : Math.round(raw.fundedShare * Math.max(0, targetMonthly - additionalIncomeMonthly - pensionNetMonthly - niMonthly));

            // Interest earned on remaining capital accumulates in the portfolio — NEVER counted as income
            const totalMonthlyIncome = portfolioNetMonthly + additionalIncomeMonthly + pensionNetMonthly + niMonthly;

            const budgetRaw = hasBudget ? (budgetPlan.rawByYear[raw.year] ?? null) : null;
            const monthlyExpense = budgetRaw != null && budgetRaw > 0 ? Math.round(budgetRaw) : null;

            const benchmarkExpense = monthlyExpense ?? targetMonthly;
            const monthlyGap = benchmarkExpense > 0
                ? Math.round(totalMonthlyIncome - benchmarkExpense)
                : 0;

            const isDepleted = raw.phase === 'bridge'
                ? raw.endBalance <= 0 && targetMonthly > (additionalIncomeMonthly + pensionNetMonthly + niMonthly)
                : raw.fundedShare < 0.999;
            const expenseRatio = monthlyExpense != null && totalMonthlyIncome > 0
                ? monthlyExpense / totalMonthlyIncome
                : null;
            let status = 'healthy';
            let statusReason = null;
            if (isDepleted || monthlyGap < -50) {
                status = 'deficit';
                statusReason = isDepleted ? 'depleted' : 'deficit';
            } else if (expenseRatio != null && expenseRatio > budgetTargetRatio + 0.005) {
                status = 'tight';
                statusReason = 'over_ratio';
            } else if (raw.phase === 'bridge' && targetMonthly > 0 && totalMonthlyIncome < targetMonthly * 0.95) {
                status = 'tight';
                statusReason = 'below_target';
            }

            enriched.portfolioNetMonthly = portfolioNetMonthly;
            enriched.surplusToSavingsMonthly = Math.round((raw.yearlySurplusAdded || 0) / 12);
            enriched.pensionNetMonthly = pensionNetMonthly;
            enriched.pensionTaxMonthly = pensionTaxMonthly;
            enriched.niMonthly = niMonthly;
            enriched.additionalIncomeMonthly = additionalIncomeMonthly;
            enriched.activePensionSources = activePensionSources;
            enriched.totalMonthlyIncome = totalMonthlyIncome;
            enriched.targetMonthlyIncome = targetMonthly;
            enriched.monthlyExpense = monthlyExpense;
            enriched.monthlyGap = monthlyGap;
            enriched.status = status;
            enriched.statusReason = statusReason;
            enriched.expenseRatioPct = expenseRatio != null ? Math.round(expenseRatio * 100) : null;
            enriched.budgetTargetPct = Math.round(budgetTargetRatio * 100);
            enriched.periodMonths = raw.phase === 'bridge' ? activeDecumMonths : 12;

            // Mark pension sources that start at this age
            if (pensionInfo.startingSources.length > 0) {
                for (const src of pensionInfo.startingSources) {
                    addMilestone(
                        enriched,
                        `pension_src_${src.id}`,
                        src.type === 'nationalInsurance' ? 'ni' : 'pension',
                        src.name,
                        src.nameEn
                    );
                }
            }
        }

        if (raw.phase === 'accumulation') {
            enriched.periodMonths = raw.accumMonths > 0 ? Math.min(12, raw.accumMonths) : 12;
        }

        // Standard lifecycle milestones
        if (raw.ageInt === retEndAgeInt && raw.phase === 'pension') {
            addMilestone(enriched, 'bridge_end', 'bridgeEnd', `סיום גישור (גיל ${retEndAgeInt})`, `Bridge end (Age ${retEndAgeInt})`);
        }
        if (raw.ageInt === officialAgeInt && hasPension) {
            addMilestone(enriched, 'official_age', 'pension', `גיל פנסיה רשמי (${officialAgeInt})`, `Official pension (${officialAgeInt})`);
        }
        if (raw.injectedCommutation > 0) {
            const has161d = (parseFloat(inputs.pensionForm161d?.commutationAmount) || 0) > 0;
            addMilestone(
                enriched,
                'commutation_161d',
                'lump',
                has161d ? 'הון פנסיוני / 161ד' : 'הון פנסיוני / גמל',
                has161d ? 'Pension Capital / 161d' : 'Pension Capital / Provident'
            );
        }
        const isDepletionRow = raw.phase === 'bridge'
            ? ranOutAgeInt != null && raw.ageInt === ranOutAgeInt
            : ranOutAgeInt == null && postPlan.depletedAtAge !== null
                && postPlan.depletedAtAge >= raw.exactAge && postPlan.depletedAtAge < raw.exactAge + 1;
        if (isDepletionRow) {
            addMilestone(enriched, 'depletion', 'warning', `אזילת הון (גיל ${raw.ageInt})`, `Capital depleted (Age ${raw.ageInt})`);
        }

        return enriched;
    });

    // Place `ret_start` milestone on the ACTUAL first bridge year (aligned with the start of the bridge band
    // and where startBalance === balanceAtRetirement, even when retirementStartAge is fractional like 53.7)
    const firstBridge = rows.find((r) => r.phase === 'bridge');
    if (firstBridge) {
        const retLabelAge = Number.isInteger(retStartAge) ? String(retStartAge) : retStartAge.toFixed(1);
        addMilestone(firstBridge, 'ret_start', 'retirement', `תחילת פרישה (גיל ${retLabelAge})`, `Retirement start (Age ${retLabelAge})`);
    }

    const firstRow = rows[0];
    const retStartRow = rows.find((r) => r.phase === 'bridge') || rows[rows.length - 1];
    const bridgeEndRow = [...rows].reverse().find((r) => r.phase === 'bridge') || retStartRow;
    const officialRow = rows.find((r) => r.ageInt >= officialAgeInt) || rows[rows.length - 1];

    const accumulationCount = rows.filter((r) => r.phase === 'accumulation').length;
    const bridgeCount = rows.filter((r) => r.phase === 'bridge').length;
    const pensionCount = rows.filter((r) => r.phase === 'pension').length;
    const deficitYears = rows.filter((r) => r.status === 'deficit').length;
    const tightYears = rows.filter((r) => r.status === 'tight').length;

    return {
        rows,
        milestones,
        hasBudget,
        hasPension,
        hasBuckets,
        retStartAge,
        retEndAge,
        officialAge,
        journeyEndAge,
        phases: { accumulationCount, bridgeCount, pensionCount },
        summary: {
            postPlanGrowth: growth,
            startBalance: firstRow?.startBalance ?? 0,
            startAge: firstRow?.ageInt ?? Math.floor(currentAge),
            savingYears: Math.max(0, retStartAge - currentAge),
            retirementAge: retStartAge,
            endAge: retEndAge,
            balanceAtRetirement: results.balanceAtRetirement ?? retStartRow?.startBalance ?? 0,
            balanceAtBridgeEnd: results.balanceAtEnd ?? bridgeEndRow?.endBalance ?? 0,
            officialMonthlyIncome: officialRow?.totalMonthlyIncome ?? 0,
            officialPortfolioDraw: officialRow?.portfolioNetMonthly ?? 0,
            officialPensionOnly: (officialRow?.pensionNetMonthly || 0) + (officialRow?.niMonthly || 0),
            officialAge: officialRow?.ageInt ?? officialAgeInt,
            deficitYears,
            tightYears,
        },
    };
}
