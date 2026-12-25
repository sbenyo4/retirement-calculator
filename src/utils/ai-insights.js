
import { getProviderEnvKey } from '../config/ai-models';
import { logger } from './logger';

/**
 * Robustly extracts and parses a JSON object from raw AI response text.
 * Handles: markdown fences, BOM, control characters, trailing commas.
 */
function parseAiJson(raw) {
    return parseAiJsonObject(raw);
}

/**
 * Classify an AI API error into a structured { type, raw } object.
 * type: 'balance' | 'quota' | 'auth' | 'context' | 'network' | 'unknown'
 * Handles both human-readable messages (from callAIProvider) and raw SDK errors
 * (from getRangeAIInsights etc.) which may use underscore formats like "rate_limit_error".
 */
export function classifyAiError(err) {
    const msg = (err?.message || '').toLowerCase();
    const status = Number(err?.status || err?.statusCode || 0);
    // Anthropic SDK stores the parsed error body in err.error; OpenAI uses err.error.type too
    const sdkType = ((err?.error?.type || err?.type || err?.code || '')).toLowerCase();

    const isBalance = msg.includes('balance') || msg.includes('credit') || msg.includes('billing')
        || sdkType.includes('billing') || status === 402;
    const isQuota   = !isBalance && (
        msg.includes('quota') || msg.includes('rate limit') || msg.includes('rate_limit')
        || sdkType.includes('rate_limit') || sdkType.includes('overloaded')
        || status === 429 || msg.includes('429') || msg.includes('overloaded') || msg.includes('too many')
    );
    const isAuth    = msg.includes('401') || msg.includes('api key') || msg.includes('api_key')
        || msg.includes('authentication') || msg.includes('unauthorized')
        || sdkType.includes('authentication') || status === 401;
    const isContext = msg.includes('too long') || msg.includes('context_length') || msg.includes('prompt is too long')
        || sdkType.includes('context') || status === 413;
    const isNetwork = msg.includes('network') || msg.includes('fetch') || msg.includes('econnrefused')
        || msg.includes('timeout') || msg.includes('enotfound');

    const type = isBalance ? 'balance' : isQuota ? 'quota' : isAuth ? 'auth' : isContext ? 'context' : isNetwork ? 'network' : 'unknown';
    return { type, raw: err?.message || '' };
}
import { calculateRetirementProjection } from './calculator';
import { parseAiJsonObject } from './aiJson';
import { withRetry } from './aiRetry';
import { DEFAULT_TAX_BRACKETS } from './fiscalDefaults';
import { calculateRetirementIncomeSummary, getPensionView, pensionExemptionAtOfficialAge } from './pensionCalculator';
import { getPostPlanGrowth, pensionRateStartAge } from './postPlanGrowth';
import { simulatePostPlanSavings } from './postPlanSavings';
import {
    computeBucketHealthSummary,
    computeCrashResilienceSummary,
    computeFireAndSafetyMetrics,
    computeMonteCarloSuccessSummary,
    computeOneMoreYearAnalysis,
    budgetInflationRate,
    summarizeBudgetData,
} from './retirementSummary';
import { getBudgetTargetRatio, getDisplayPref } from './displayPrefs';
import { cleanHebrewDeep } from './hebrewText';
import { STRONG_SCORE, computeOneYearDelayCriteria, readinessScoreCap, scoreAtRetirementAge, scoreFromBreakdown, describeReadinessRubric } from './readinessScore';
import { runRetirementAgeSearch } from './readinessWorker';
import { runHistoricalBacktest, loadCachedExtraHistoricalRows } from './historicalBacktest';

/**
 * Computes the same stress-test, Monte Carlo, pension floor, bucket health, budget,
 * and margin-of-safety metrics shown in the Executive Summary so the AI readiness
 * score and commentary stay 100% aligned with the summary dashboard.
 */
export function computeAIReadinessContext(inputs, results, budgetData = null) {
    let crashSummary = null;
    let monteCarlo = null;
    let historicalBacktest = null;
    let fireMetrics = null;
    let oneMoreYear = null;
    let delayCriteria = null;
    let bucketHealth = null;
    let budgetSummary = null;
    let pensionFloor = null;

    try {
        crashSummary = computeCrashResilienceSummary(inputs);
    } catch (err) {
        logger.warn('AI readiness crash summary skipped:', err);
    }
    try {
        monteCarlo = computeMonteCarloSuccessSummary(inputs);
    } catch (err) {
        logger.warn('AI readiness Monte Carlo skipped:', err);
    }
    try {
        historicalBacktest = runHistoricalBacktest(inputs, {
            equityWeight: 0.8,
            scope: 'decumulation',
            baseProjection: results || null,
            extraRows: loadCachedExtraHistoricalRows(),
        });
    } catch (err) {
        logger.warn('AI readiness historical backtest skipped:', err);
    }
    try {
        if (budgetData) {
            // Same view as the summary screen: budget grown by inflation when the budget inflation switch is on
            budgetSummary = summarizeBudgetData(budgetData, inputs, undefined, undefined, {
                targetRatio: getBudgetTargetRatio(),
                ...(getDisplayPref('budgetInflation') ? { inflationRate: budgetInflationRate(inputs) } : {}),
            });
        }
    } catch (err) {
        logger.warn('AI readiness budget summary skipped:', err);
    }
    try {
        const rawSources = Array.isArray(inputs?.pensionIncomeSources) ? inputs.pensionIncomeSources : [];
        if (rawSources.length > 0) {
            const retStartAge = parseFloat(inputs?.retirementStartAge) || 60;
            const retEndAge = parseFloat(inputs?.retirementEndAge) || 65;
            const officialAge = parseFloat(inputs?.pensionOfficialRetirementAge) || 67;
            const growth = getPostPlanGrowth(inputs, results, { real: results?.valueView === 'today' });
            const summaryObj = calculateRetirementIncomeSummary({
                currentAge: parseFloat(inputs?.currentAge),
                incomeSources: rawSources,
                retirementStartAge: retStartAge,
                retirementEndAge: retEndAge,
                capital: Math.max(0, Number(results?.balanceAtEnd) || 0),
                monthlyExpenses: parseFloat(inputs?.monthlyNetIncomeDesired) || 0,
                postPlan: simulatePostPlanSavings({ inputs, results }),
                parameters: {
                    ...(inputs?.fiscalParameters || {}),
                    retirementAge: officialAge,
                    officialRetirementAge: officialAge,
                    familyStatus: inputs?.familyStatus || 'single',
                    form161d: inputs?.pensionForm161d || null,
                    currentAge: parseFloat(inputs?.currentAge),
                    pensionView: getPensionView(inputs, results?.valueView === 'today'),
                },
            });
            const findMs = (age) => (summaryObj?.milestones || []).find((m) => Math.abs((m.age ?? -1) - age) < 0.05) || null;
            const toStage = (age) => {
                const ms = findMs(age);
                if (!ms) return null;
                const cap = Math.max(0, ms.accumulatedCapital ?? 0);
                return {
                    age,
                    netMonthly: Math.round(ms.income?.totalNet || 0),
                    grossMonthly: Math.round(ms.income?.totalGross || 0),
                    capital: cap,
                    interestMonthly: Math.round((cap * (growth.nominalRateAt(age) / 100)) / 12),
                    ratePct: growth.nominalRateAt(age),
                };
            };
            pensionFloor = {
                atRetEnd: toStage(retEndAge),
                atOfficial: toStage(officialAge),
            };
        }
    } catch (err) {
        logger.warn('AI readiness pension floor skipped:', err);
    }
    try {
        fireMetrics = computeFireAndSafetyMetrics(inputs, results, budgetSummary, pensionFloor?.atOfficial || null);
    } catch (err) {
        logger.warn('AI readiness FIRE/safety metrics skipped:', err);
    }
    try {
        oneMoreYear = computeOneMoreYearAnalysis(inputs, results, crashSummary);
    } catch (err) {
        logger.warn('AI readiness One-More-Year skipped:', err);
    }
    // How one year of delay moves each scoring criterion (same monthly withdrawal) — data to reason about the age
    try {
        delayCriteria = computeOneYearDelayCriteria(inputs, results, budgetData, {
            crashSummary,
            monteCarlo,
            historicalBacktest,
            fireMetrics,
            budgetSummary,
            endBalanceMonthsOfSpending: (() => {
                const baseD = Math.max(0, parseFloat(inputs?.monthlyNetIncomeDesired) || 0);
                const mD = budgetSummary?.targetAvg > 0 ? budgetSummary.targetAvg : baseD;
                const eb = Number(results?.balanceAtEnd) || 0;
                return mD > 0 ? Math.round((eb / mD) * 10) / 10 : null;
            })(),
            fundingGap: (Number(results?.balanceAtRetirement) || 0) - (Number(results?.requiredCapitalAtRetirement) || 0),
        });
    } catch (err) {
        logger.warn('AI readiness delay criteria skipped:', err);
    }
    try {
        bucketHealth = computeBucketHealthSummary(inputs, results, crashSummary);
    } catch (err) {
        logger.warn('AI readiness bucket health skipped:', err);
    }

    const baseDesired = Math.max(0, parseFloat(inputs?.monthlyNetIncomeDesired) || 0);
    const monthlyDesired = (() => {
        if (budgetSummary?.targetAvg > 0) return budgetSummary.targetAvg;
        const overrides = inputs?.yearlyIncomeOverrides;
        if (overrides && typeof overrides === 'object' && Object.keys(overrides).length > 0) {
            const vals = Object.values(overrides).map((v) => parseFloat(v)).filter((v) => Number.isFinite(v) && v > 0);
            if (vals.length > 0) return vals.reduce((s, v) => s + v, 0) / vals.length;
        }
        return baseDesired;
    })();
    const endBalance = Number(results?.balanceAtEnd) || 0;
    const endBalanceMonthsOfSpending = monthlyDesired > 0
        ? Math.round((endBalance / monthlyDesired) * 10) / 10
        : null;
    const fundingGap = (Number(results?.balanceAtRetirement) || 0) - (Number(results?.requiredCapitalAtRetirement) || 0);

    return {
        crashSummary,
        monteCarlo,
        historicalBacktest,
        fireMetrics,
        oneMoreYear,
        delayCriteria,
        bucketHealth,
        budgetSummary,
        pensionFloor,
        endBalanceMonthsOfSpending,
        fundingGap,
    };
}

/**
 * Hard ceiling for the AI's readinessScore: the same caps as the computed score (runs out → 45, capital below the
 * required capital → 55, Monte Carlo below the strong minimum → just under the strong band). Everything else (crashes,
 * withdrawal rate, buffer, margin, budget) is scored by the rubric's points, not capped, as in the computed score.
 */
export function computeMaxAllowedReadinessScore(context, results) {
    return Math.max(0, Math.min(100, Math.round(readinessScoreCap(context, results))));
}

const INSIGHT_RETRY_OPTIONS = {
    maxRetries: 1,
    timeoutMs: 30000,
};

/**
 * Generates a specialized prompt for AI qualitative analysis of retirement data.
 * @param {Object} inputs - User inputs (financials, age, etc.)
 * @param {Object} results - Calculated mathematical results
 * @param {string} language - 'he' or 'en'
 * @returns {string} The prompt string
 */
export const generateInsightPrompt = (inputs, results, language, precomputedContext = null) => {
    const isHebrew = language === 'he';
    const currency = isHebrew ? '₪' : '$';
    const readinessContext = precomputedContext || computeAIReadinessContext(inputs, results);
    // Format Life Events if they exist (only active ones)
    let lifeEventsText = "None";
    const activeEvents = (inputs.lifeEvents || []).filter(event => event.enabled !== false);
    if (activeEvents.length > 0) {
        lifeEventsText = activeEvents.map(event =>
            `- ${event.title || event.name}: ${currency}${event.amount || event.monthlyChange} (${event.type}, Start: ${event.startDate?.year})`
        ).join('\n    ');
    }

    // Handle Variable Rates
    let returnRateText = `${inputs.annualReturnRate}%`;
    if (inputs.variableRatesEnabled && inputs.variableRates) {
        const rates = Object.values(inputs.variableRates).map(v => parseFloat(v)).filter(Number.isFinite);
        if (rates.length > 0) {
            const avgRate = (rates.reduce((a, b) => a + b, 0) / rates.length).toFixed(1);
            returnRateText = `Variable Rates Active (Avg: ${avgRate}%, Range: ${Math.min(...rates)}% - ${Math.max(...rates)}%)`;
        }
    }

    // Handle Bucket Strategy (including custom Safe Bucket amount/years, draw mode, refill, and risk metrics)
    let bucketRatesText = "";
    if (inputs.enableBuckets) {
        const retYears = Math.max(0, (parseFloat(inputs.retirementEndAge) || 0) - (parseFloat(inputs.retirementStartAge) || 0));
        const autoReq = results?.safeBucketAutoRequired || 0;
        const retBal = results?.balanceAtRetirement || 0;
        const autoCap = Math.min(retBal, autoReq);
        const customAmt = inputs.bucketSafeAmount !== null && inputs.bucketSafeAmount !== undefined && inputs.bucketSafeAmount !== ''
            ? parseFloat(inputs.bucketSafeAmount)
            : null;
        const safeAmt = customAmt !== null && !isNaN(customAmt) ? Math.min(retBal, Math.max(0, customAmt)) : autoCap;
        const approxSafeYears = autoCap > 0 && retYears > 0 ? ((safeAmt / autoCap) * retYears).toFixed(1) : '?';
        const drawModeLabels = {
            weak: 'Weak years (draw Safe when Surplus return < Safe rate)',
            negative: 'Down years only (draw Safe when Surplus return < 0%)',
            drawdown: 'Below peak / Drawdown (draw Safe while Surplus market index is below High-Water Mark)',
            first: 'Always Safe first (classic 2-bucket draw from Safe until depleted)',
        };
        const drawModeDesc = drawModeLabels[inputs.bucketSafeDrawMode] || drawModeLabels.weak;
        const weakOrderDesc = inputs.bucketSafeDrawMode !== 'first'
            ? (inputs.bucketSafeWeakOrder === 'weakest' ? 'Weakest years first' : 'Chronological order')
            : 'N/A';
        const refillDesc = inputs.bucketSafeRefill
            ? `ENABLED (${inputs.bucketSafeRefillTaxable !== false ? 'Taxable — capital gains tax on profit sold' : 'Tax-free track switch'})`
            : 'Disabled (one-time Safe Bucket cushion)';

        bucketRatesText += `\n    - Withdrawal Strategy: Bucket Strategy (Two-bucket approach)`;
        bucketRatesText += `\n    - Safe Bucket Rate: ${inputs.bucketSafeRate || 0}%`;
        bucketRatesText += `\n    - Surplus/Growth Bucket Rate: ${inputs.bucketSurplusRate || 0}%`;
        bucketRatesText += `\n    - Safe Bucket Allocation: ${customAmt !== null && !isNaN(customAmt) ? `Custom ${currency}${Math.round(safeAmt).toLocaleString()} (~${approxSafeYears} of ${retYears.toFixed(1)} retirement yrs)` : `Auto Max Required ${currency}${Math.round(autoCap).toLocaleString()} (full ${retYears.toFixed(1)} yrs)`}`;
        bucketRatesText += `\n    - Safe Bucket Draw Mode: ${drawModeDesc}${inputs.bucketSafeDrawMode !== 'first' ? ` | Overflow order: ${weakOrderDesc}` : ''}`;
        bucketRatesText += `\n    - Annual Safe Bucket Refill (in good/peak years): ${refillDesc}`;
        if (results) {
            if (typeof results.maxMarketDrawdownPct === 'number') {
                bucketRatesText += `\n    - Portfolio Max Market Drawdown: -${results.maxMarketDrawdownPct.toFixed(1)}%`;
            }
            if (typeof results.forcedLossSales === 'number') {
                bucketRatesText += `\n    - Forced Surplus Sales Below Peak (Loss Sales): ${currency}${Math.round(results.forcedLossSales).toLocaleString()}`;
            }
            if (typeof results.totalTaxPaid === 'number' && results.totalTaxPaid > 0) {
                bucketRatesText += `\n    - Total Retirement Capital Gains Tax Paid: ${currency}${Math.round(results.totalTaxPaid).toLocaleString()}${results.totalRefillTaxPaid > 0 ? ` (includes Refill tax: ${currency}${Math.round(results.totalRefillTaxPaid).toLocaleString()})` : ''}`;
            }
        }
        if (inputs.variableRatesEnabled) {
            const safeRates = Object.values(inputs.safeVariableRates || {}).map(v => parseFloat(v)).filter(Number.isFinite);
            const surplusRates = Object.values(inputs.surplusVariableRates || {}).map(v => parseFloat(v)).filter(Number.isFinite);
            if (safeRates.length > 0) {
                const avgSafe = (safeRates.reduce((a, b) => a + b, 0) / safeRates.length).toFixed(1);
                bucketRatesText += `\n    - Safe Bucket Variable Rates: Avg ${avgSafe}%, Range ${Math.min(...safeRates)}% - ${Math.max(...safeRates)}%`;
            }
            if (surplusRates.length > 0) {
                const avgSurplus = (surplusRates.reduce((a, b) => a + b, 0) / surplusRates.length).toFixed(1);
                bucketRatesText += `\n    - Surplus Bucket Variable Rates: Avg ${avgSurplus}%, Range ${Math.min(...surplusRates)}% - ${Math.max(...surplusRates)}%`;
            }
        }
    }


    // --- Sensitivity / "What Moves the Needle" Calculation ---
    // We run a few quick simulations to give the AI hard data on what changes impact the result the most.
    let sensitivityText = "";
    {
        const baseBalance = results.balanceAtEnd;
        const sensitivityScenarios = [];
        const runSensitivity = (name, modInputs) => {
            try {
                const res = calculateRetirementProjection(modInputs);
                if (res && Number.isFinite(res.balanceAtEnd)) {
                    sensitivityScenarios.push({ name, diff: res.balanceAtEnd - baseBalance });
                }
            } catch (err) {
                logger.warn(`Sensitivity scenario "${name}" skipped:`, err);
            }
        };

        // 1. Delay Retirement (Work 1 more year)
        const delayRetireAge = (parseFloat(inputs.retirementStartAge) || 67) + 1;
        const endAge = parseFloat(inputs.retirementEndAge) || 90;
        if (delayRetireAge <= 80 && delayRetireAge < endAge) {
            runSensitivity("Delaying Retirement by 1 year", { ...inputs, retirementStartAge: delayRetireAge });
        }

        // 2. Higher Returns (+1% Accumulation)
        runSensitivity("Increasing Annual Return by 1%", { ...inputs, annualReturnRate: Math.min(100, (parseFloat(inputs.annualReturnRate) || 0) + 1) });

        // 3. Save More (+500 monthly)
        runSensitivity("Saving 500 more per month", { ...inputs, monthlyContribution: (parseFloat(inputs.monthlyContribution) || 0) + 500 });

        // 4. Spend Less (-500 monthly in retirement)
        const reducedSpend = Math.max(0, (parseFloat(inputs.monthlyNetIncomeDesired) || 0) - 500);
        runSensitivity("Reducing Retirement Spending by 500/mo", { ...inputs, monthlyNetIncomeDesired: reducedSpend });

        // 5. Bucket Specifics (if enabled)
        if (inputs.enableBuckets) {
            runSensitivity("Improving Safe Bucket Return by 1%", { ...inputs, bucketSafeRate: Math.min(100, (parseFloat(inputs.bucketSafeRate) || 0) + 1) });
            runSensitivity("Improving Surplus Bucket Return by 1%", { ...inputs, bucketSurplusRate: Math.min(100, (parseFloat(inputs.bucketSurplusRate) || 0) + 1) });
        }

        // 6. Inflation Impact (+1%)
        runSensitivity("Increasing Inflation by 1%", { ...inputs, inflationRate: (parseFloat(inputs.inflationRate) || 0) + 1 });

        if (sensitivityScenarios.length > 0) {
            sensitivityScenarios.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
            sensitivityText = sensitivityScenarios.map(s =>
                `- ${s.name}: ${s.diff >= 0 ? '+' : ''}${currency}${Math.round(s.diff).toLocaleString()} change in final balance`
            ).join('\n    ');
        } else {
            sensitivityText = "Data unavailable";
        }
    }

    // Format Crash Scenario (supports both real historical sequences and parametric crashes)
    let crashScenarioText = "None (base case — no market crash simulated)";
    if (inputs.scenarioEnabled && inputs.scenario) {
        const s = inputs.scenario;
        const bucketNote = inputs.enableBuckets
            ? (s.affectsSafeBucket ? " Affects BOTH safe and surplus buckets." : " Affects surplus bucket only (safe bucket protected).")
            : "";
        if (Array.isArray(s.historicalRates) && s.historicalRates.length > 0) {
            const endYr = (s.startYear || 0) + s.historicalRates.length - 1;
            const seqStr = s.historicalRates.map((r) => `${r > 0 ? '+' : ''}${r}%`).join(', ');
            crashScenarioText = `ACTIVE — Real historical market crash sequence:\n    - Years: ${s.startYear}–${endYr} (${s.historicalRates.length} years)\n    - Annual Returns Sequence: [${seqStr}]\n    -${bucketNote || ' No bucket strategy active.'}`;
        } else {
            crashScenarioText = `ACTIVE — Market crash scenario is enabled:\n    - Crash Start Year: ${s.startYear}\n    - Crash Depth: ${s.crashDepth}%\n    - Recovery Period: ${s.recoveryYears} years (${s.recoveryShape} recovery)\n    - Recovery Mode: ${s.recoveryMode === 'value' ? `Recover portfolio value to target avg rate of ${s.targetAvgRate}%` : 'Gradually recover return rate back to base rate'}\n    -${bucketNote || ' No bucket strategy active.'}`;
        }
    }

    // Format Pension Sources — enriched
    let pensionText = "None";
    if (inputs.pensionIncomeSources && inputs.pensionIncomeSources.length > 0) {
        pensionText = inputs.pensionIncomeSources.map(s => {
            const grossInfo = s.isTaxable !== false ? " (taxable/Gross)" : " (tax-exempt/Net)";
            const isLump = Boolean(s.isLumpSum || s.type === 'capital');
            const endInfo = s.endAge ? `, End: ${s.endAge}` : ' (lifetime)';
            let line = isLump
                ? `- ${s.name || s.type} [${s.type}]: ${currency}${Math.round(parseFloat(s.amount) || 0).toLocaleString()} (one-time lump sum)${grossInfo}, Age: ${s.startAge}`
                : `- ${s.name || s.type} [${s.type}]: ${currency}${s.amount}/mo${grossInfo}, Start: ${s.startAge}${endInfo}${s.autoCalculated ? ' (auto-calculated)' : ''}`;
            const extras = [];
            if (s.currentAsset?.balance) {
                const bal = Math.round(parseFloat(s.currentAsset.balance));
                const ageAt = s.currentAsset.ageAtDate ? ` at age ${s.currentAsset.ageAtDate}` : '';
                extras.push(`fund balance: ${currency}${bal.toLocaleString()}${ageAt}`);
                if (s.currentAsset.kind) extras.push(`kind: ${s.currentAsset.kind}`);
                if (s.currentAsset.returnRate !== undefined && s.currentAsset.returnRate !== '') extras.push(`fund return: ${s.currentAsset.returnRate}%`);
            }
            if (s.calculationDetails) {
                const d = s.calculationDetails;
                if (d.totalMonthly) extras.push(`NI total: ${currency}${Math.round(d.totalMonthly)}/mo`);
                if (d.baseAmount) extras.push(`NI base: ${currency}${Math.round(d.baseAmount)}/mo`);
                if (d.dependentAddition) extras.push(`NI dependent add-on: ${currency}${Math.round(d.dependentAddition)}/mo`);
            }
            if (extras.length) line += `\n      (${extras.join(' | ')})`;
            return line;
        }).join('\n    ');
    }

    // Pension interest rate
    const pensionRate = inputs.pensionInterestRate !== undefined ? parseFloat(inputs.pensionInterestRate) : null;

    // Masleka pension clearinghouse data
    const fmtM = (v) => `${currency}${Math.round(v || 0).toLocaleString()}`;
    let maslekaBlock = '';
    const ms = inputs.pensionMaslekaSummary;
    if (ms?.total) {
        const tot = ms.total;
        const catLines = (ms.categories || []).map(c => {
            const label = isHebrew ? (c.labelHe || c.labelEn) : (c.labelEn || c.labelHe);
            return `      • ${label}: current ${fmtM(c.currentBalance)} | w/contrib → ${fmtM(c.projectedWithContribBalance)} (${fmtM(c.projectedWithContribAnnuity)}/mo) | w/o contrib → ${fmtM(c.projectedNoContribBalance)} (${fmtM(c.projectedNoContribAnnuity)}/mo) | deposits: ${fmtM(c.monthlyDeposits)}/mo | return: ${c.weightedYearlyReturn?.toFixed(1) ?? '?'}% | fees: ${c.weightedFeesFromBalance?.toFixed(2) ?? '?'}%`;
        }).join('\n');
        maslekaBlock = `\n    Pension Fund Clearinghouse (Masleka${ms.asOfDate ? `, as of ${ms.asOfDate}` : ''}):\n    - Total current balance: ${fmtM(tot.currentBalance)}\n    - With contributions → balance: ${fmtM(tot.projectedWithContribBalance)} | annuity: ${fmtM(tot.projectedWithContribAnnuity)}/mo\n    - Without contributions → balance: ${fmtM(tot.projectedNoContribBalance)} | annuity: ${fmtM(tot.projectedNoContribAnnuity)}/mo\n    - Monthly deposits (employee+employer): ${fmtM(tot.monthlyDeposits)}\n    - Weighted return: ${tot.weightedYearlyReturn?.toFixed(1) ?? '?'}% | fees: ${tot.weightedFeesFromBalance?.toFixed(2) ?? '?'}%\n    - By category:\n${catLines}`;
    }

    // Stored pension AI insight
    let pensionAiBlock = '';
    const pai = inputs.pensionAIInsight;
    if (pai?.summary) {
        pensionAiBlock = `\n    Previous Pension AI Analysis:\n    ${pai.summary}${pai.recommendations?.length ? '\n    Recommendations: ' + pai.recommendations.join(' | ') : ''}`;
    }

    // Pension phase coverage calculations
    const retireAge = parseFloat(inputs.retirementStartAge) || 67;
    const retireYear = new Date().getFullYear() + Math.max(0, Math.round(retireAge - (parseFloat(inputs.currentAge) || 0)));
    const monthlyDesired = parseFloat(inputs.monthlyNetIncomeDesired) || 0;
    const activePensionSources = (inputs.pensionIncomeSources || []).filter(s => s.enabled !== false);

    const pensionAtAge = (age) => activePensionSources
        .filter(s => !s.isLumpSum && s.type !== 'capital')
        .filter(s => parseFloat(s.startAge) <= age && (s.endAge == null || parseFloat(s.endAge) > age))
        .reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);

    // Additional yearly income (reduces savings burden per year range)
    const activeAdditional = (inputs.additionalYearlyIncome || [])
        .filter(e => e.enabled !== false && parseFloat(e.monthlyAmount) > 0 && e.startYear);
    const additionalIncomeText = activeAdditional.length > 0
        ? activeAdditional.map(e => {
            const end = e.endYear ? `–${e.endYear}` : ' (ongoing)';
            return `  • ${e.description || 'Additional income'}: ${currency}${Math.round(parseFloat(e.monthlyAmount))}/mo, years ${e.startYear}${end}`;
        }).join('\n')
        : '  None';

    // Yearly income overrides (desired income target changes by year)
    const overrides = inputs.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object'
        ? Object.entries(inputs.yearlyIncomeOverrides)
            .filter(([, v]) => parseFloat(v) > 0)
            .sort(([a], [b]) => parseInt(a) - parseInt(b))
        : [];
    const incomeScheduleText = overrides.length > 0
        ? overrides.map(([yr, amt]) => `  • Year ${yr}: ${currency}${Math.round(parseFloat(amt))}/mo`).join('\n')
          + `\n  • All other years: ${currency}${monthlyDesired}/mo (base)`
        : `  None — fixed ${currency}${monthlyDesired}/mo throughout`;

    // Helper: additional income active in a given calendar year
    const additionalAtYear = (yr) => activeAdditional
        .filter(e => parseInt(e.startYear) <= yr && (!e.endYear || parseInt(e.endYear) >= yr))
        .reduce((sum, e) => sum + (parseFloat(e.monthlyAmount) || 0), 0);

    // Helper: desired income for a given calendar year (override or base)
    const targetAtYear = (yr) => {
        const ov = inputs.yearlyIncomeOverrides?.[String(yr)];
        return ov && parseFloat(ov) > 0 ? parseFloat(ov) : monthlyDesired;
    };

    // Compute effective gap at each key milestone
    const keyAges = retireAge < 67
        ? [{ age: retireAge, label: `retirement (age ${retireAge})` }, { age: 67, label: 'age 67 (NI starts)' }, { age: 70, label: 'age 70 (NI unconditional)' }]
        : [{ age: 67, label: 'age 67 (NI + full pension)' }, { age: 70, label: 'age 70 (NI unconditional)' }];

    const milestoneLines = keyAges.map(({ age, label }) => {
        const yr = retireYear + Math.round(age - retireAge);
        const pension = pensionAtAge(age);
        const additional = additionalAtYear(yr);
        const target = targetAtYear(yr);
        const totalIncome = pension + additional;
        const gap = target - totalIncome;
        const covPct = target > 0 ? Math.round((totalIncome / target) * 100) : 0;
        const addNote = additional > 0 ? ` + additional ${currency}${Math.round(additional)}/mo` : '';
        const targetNote = target !== monthlyDesired ? ` [income target: ${currency}${Math.round(target)}/mo this year]` : '';
        return `- At ${label}: pension ${currency}${Math.round(pension)}/mo${addNote} = total ${currency}${Math.round(totalIncome)}/mo → covers ${covPct}% of ${currency}${Math.round(target)} target${targetNote} | savings gap: ${currency}${Math.round(Math.abs(gap))}/mo ${gap > 0 ? '(from savings)' : '(surplus)'}`;
    }).join('\n');

    // Pension phase block
    const pensionPhaseBlock = `
POST-RETIREMENT INCOME ANALYSIS (pension + additional income vs savings gap):
- Base desired monthly income: ${currency}${monthlyDesired.toLocaleString()}/mo
${milestoneLines}
`;

    // National Insurance Context
    const niThreshold = results.niThreshold || 20000; // Fallback or from results
    // Check if user has any WORK income sources active at age 67
    const workSources = (inputs.pensionIncomeSources || []).filter(s => s.type === 'work' && s.enabled !== false && 67 >= s.startAge && (s.endAge === null || 67 < s.endAge));
    const workIncomeAt67 = workSources.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);
    const pensionIncomeAt67 = results.incomeAtNIStart?.nonWorkIncome || 0;

    const niContext = `
    National Insurance (Old Age Pension) Rules:
    - Base Start Age: 67
    - Income Test (Mivchan Hakhnasot) applies between ages 67-70, but ONLY to WORK INCOME (הכנסה מעבודה).
    - IMPORTANT: Pension annuity income, savings withdrawals, and unrealized investment gains are NOT considered work income and do NOT affect eligibility.
    - The work income threshold is ~${currency}${niThreshold}/month. Only if work income exceeds this, the pension is reduced/cancelled until age 70.
    - At age 70, the pension is paid regardless of any income.
    - User's work income at age 67: ${currency}${workIncomeAt67} (${workIncomeAt67 > 0 ? 'has work income' : 'not working - fully eligible for NI at 67'}).
    - User's pension/annuity income at age 67: ${currency}${pensionIncomeAt67} (does NOT affect NI eligibility).
    `;

    const basePrompt = `
    Act as a senior financial advisor and retirement planner.
    Analyze the following retirement scenario and provide precise, data-driven insights using the exact numbers provided.
    CRITICAL RULE: Every sentence MUST include specific numbers (${currency} amounts, ages, percentages) from the data below.
    NEVER write generic advice like "consider saving more" — instead write "saving ${currency}500 more/month improves your final balance by ${currency}X (from the sensitivity data below)".
    NEVER write "your plan looks solid" — instead write "your projected balance of ${currency}X at retirement covers Y years of ${currency}Z/month withdrawals".

    User Profile:
    - Current Age: ${inputs.currentAge}
    - Retirement Start Age: ${inputs.retirementStartAge}
    - Retirement End Age: ${inputs.retirementEndAge}
    - Years Until Retirement: ${Math.max(0, Math.round((parseFloat(inputs.retirementStartAge) - parseFloat(inputs.currentAge)) * 10) / 10)}
    - Years in Retirement (drawdown period): ${Math.round(parseFloat(inputs.retirementEndAge) - parseFloat(inputs.retirementStartAge))}
    - Years from Early Retirement to Full Pension Age (67): ${Math.max(0, Math.round(67 - parseFloat(inputs.retirementStartAge)))}
    - Current Savings: ${currency}${inputs.currentSavings}${parseFloat(inputs.taxExemptSavings) > 0 ? ` (of which ${currency}${Math.round(parseFloat(inputs.taxExemptSavings)).toLocaleString()} is tax-exempt Keren Hishtalmut — 0% capital gains tax${results?.taxExemptRatio ? `, ~${Math.round(results.taxExemptRatio * 100)}% of retirement portfolio` : ''})` : ''}
    - Monthly Contribution: ${currency}${inputs.monthlyContribution}
    - Desired Monthly Net Income: ${currency}${inputs.monthlyNetIncomeDesired}${inputs.targetEndBalance && results.initialNetWithdrawal ? `\n    - Achievable Monthly Income (with target balance goal): ${currency}${Math.round(results.initialNetWithdrawal)} (${results.initialNetWithdrawal >= parseFloat(inputs.monthlyNetIncomeDesired || 0) ? `+${currency}${Math.round(results.initialNetWithdrawal - parseFloat(inputs.monthlyNetIncomeDesired || 0))} ABOVE desired` : `-${currency}${Math.round(parseFloat(inputs.monthlyNetIncomeDesired || 0) - results.initialNetWithdrawal)} BELOW desired — income reduction needed to meet target`})` : ''}
    - Assumed Annual Return: ${returnRateText}${bucketRatesText}
    - Inflation Rate: ${inputs.inflationRate || 0}%
    - Tax Rate on Capital Gains: ${inputs.taxRate ?? 25}%
    - Target End Balance: ${inputs.targetEndBalance ? `${currency}${inputs.targetEndBalance}` : 'Not set (no legacy/inheritance goal)'}
    
    Pension Income Sources (INCLUDED in the main projection from each source's start age; sources starting at or after the Retirement End Age fund later years only):${pensionRate !== null ? `\n    - Pension fund assumed return rate, and growth of the remaining savings from age ${pensionRateStartAge(inputs)}: ${pensionRate}%/yr (until that age the savings grow at the plan's own return)` : ''}
    ${pensionText}
    ${maslekaBlock}${pensionAiBlock}

    ${niContext}

    ${pensionPhaseBlock}
    Additional Income Sources (reduce savings withdrawals during active years):
    ${additionalIncomeText}

    Income Schedule (desired monthly target overridden by year):
    ${incomeScheduleText}

    Significant Life Events (One-time or recurring changes):
    ${lifeEventsText}

    Market Crash Scenario:
    ${crashScenarioText}

    Israeli Tax Rules (used by the calculator):
    - Income tax brackets (monthly): ${(() => {
        const brackets = inputs.fiscalParameters?.taxBrackets || DEFAULT_TAX_BRACKETS;
        return brackets.map((b, i) => {
            const prev = i === 0 ? 0 : brackets[i - 1].limit;
            const range = b.limit ? `${currency}${prev.toLocaleString()}–${currency}${b.limit.toLocaleString()}` : `above ${currency}${prev.toLocaleString()}`;
            return `${range}: ${Math.round(b.rate * 100)}%`;
        }).join(' | ');
    })()}
    - Pension income exemption (פטור מקצבה מזכה): ${Math.round(pensionExemptionAtOfficialAge(inputs).rate * 1000) / 10}% of qualifying pension exempt, up to ${currency}${pensionExemptionAtOfficialAge(inputs).maxMonthly}/mo (qualifying income cap: ${currency}${inputs.fiscalParameters?.pensionExemption?.maxQualifiedIncome ?? 9430}/mo)
    - Capital gains tax on savings withdrawals: ${inputs.taxRate ?? 25}% flat

    Simulation Results (Base Case):
    - Projected Balance at Retirement: ${currency}${Math.round(results.balanceAtRetirement || 0).toLocaleString()}
    - Projected Balance at End of Retirement: ${currency}${Math.round(results.balanceAtEnd || 0).toLocaleString()}${readinessContext.endBalanceMonthsOfSpending !== null ? ` (safety buffer: ~${readinessContext.endBalanceMonthsOfSpending} months of desired spending)` : ''}
    - Average Monthly Withdrawal: ${currency}${Math.round(results.averageNetWithdrawal ?? results.initialNetWithdrawal ?? 0).toLocaleString()}/mo net (${currency}${Math.round(results.averageGrossWithdrawal ?? results.initialGrossWithdrawal ?? 0).toLocaleString()}/mo gross)
    - Ran Out of Money At Age: ${results.ranOutAtAge ? Number(results.ranOutAtAge).toFixed(2) : 'Never (Base case funded)'}
    - Required Capital at Retirement: ${currency}${Math.round(results.requiredCapitalAtRetirement || 0).toLocaleString()} (Funding gap at retirement: ${readinessContext.fundingGap >= 0 ? '+' : ''}${currency}${Math.round(readinessContext.fundingGap).toLocaleString()})
    - Deficit (Needed Today): ${currency}${Math.round(results.pvOfDeficit || 0).toLocaleString()}${inputs.targetEndBalance ? `\n    - Target End Balance Goal: ${currency}${inputs.targetEndBalance}\n    - Gap to Target: ${currency}${Math.round(results.balanceAtEnd - parseFloat(inputs.targetEndBalance)).toLocaleString()} (${results.balanceAtEnd >= parseFloat(inputs.targetEndBalance) ? 'TARGET MET ✓' : 'SHORTFALL'})` : ''}

    STRESS TEST, CRASH RESILIENCE & MARGIN OF SAFETY (Executive Summary Data — MUST drive the readinessScore):
    ${(() => {
        const lines = [];
        const cs = readinessContext.crashSummary;
        if (cs && cs.totalCount > 0) {
            lines.push(`- Historical & Tomorrow Crash Resilience: ${cs.survivedCount}/${cs.totalCount} crashes survived`);
            cs.crashes.forEach((c) => {
                const outcome = c.survived
                    ? `SURVIVED (end balance ${currency}${Math.round(c.endBalance).toLocaleString()})`
                    : `FAILED — ran out at age ${c.ranOutAtAge != null ? Number(c.ranOutAtAge).toFixed(2) : '?'}`;
                lines.push(`  • ${c.en} (worst start ${c.worstStartYear}): ${outcome}`);
            });
        }
        const mc = readinessContext.monteCarlo;
        if (mc) {
            lines.push(`- Monte Carlo Simulation (${mc.iterations || 250} runs): ${mc.successRatePct}% success rate | Median end balance: ${currency}${Math.round(mc.medianBalance || 0).toLocaleString()} | P10 (worst 10%) end balance: ${currency}${Math.round(mc.p10Balance || 0).toLocaleString()}`);
        }
        const hb = readinessContext.historicalBacktest;
        if (hb && hb.totalCohorts > 0) {
            const worstDesc = hb.worstCohort
                ? (hb.worstCohort.survived
                    ? `${hb.worstCohort.startYear} (survived, end ${currency}${Math.round(hb.worstCohort.endBalance || 0).toLocaleString()})`
                    : `${hb.worstCohort.startYear} (depleted at age ${Math.round(hb.worstCohort.ranOutAtAge || 0)})`)
                : 'N/A';
            lines.push(`- Historical Rolling Backtest (${hb.firstStartYear}–${hb.dataLastYear || hb.lastStartYear}, 80/20 Stocks/Bonds with real CPI): ${hb.successRate}% success (${hb.survivedCount}/${hb.totalCohorts} cohorts) | vs Plan: ${hb.abovePlanCount} above (${hb.abovePlanPct}%), ${hb.nearPlanCount} near ±${hb.nearPlanBandPct ?? 10}% (${hb.nearPlanPct}%), ${hb.belowPlanSurvivedCount} below survived (${hb.belowPlanSurvivedPct}%), ${hb.failedCount} depleted | Median end balance: ${currency}${Math.round(hb.medianEndBalance || 0).toLocaleString()} (median CAGR ${hb.medianRealCagr}% real / ${hb.medianNominalCagr}% nom vs plan ${hb.planRealRate}% real / ${hb.planNominalRate}% nom) | Worst historical start year: ${worstDesc}`);
        }
        const fm = readinessContext.fireMetrics;
        if (fm) {
            lines.push(`- Withdrawal Rate (4% Rule): ${fm.swrGrossPct?.toFixed(2) ?? '?'}% gross (${fm.swrNetPct?.toFixed(2) ?? '?'}% net) | 4% Rule monthly gross cap: ${currency}${Math.round(fm.fourPctMonthlyGross || 0).toLocaleString()} | Status: ${fm.swrStatus}`);
            if (fm.fireNumber > 0) {
                lines.push(`- FIRE Readiness (25x): FIRE number ${currency}${Math.round(fm.fireNumber).toLocaleString()} | Today ${fm.firePctToday}% | At retirement ${fm.firePctAtRetirement}% | Tier: ${fm.fireTier}`);
            }
            if (fm.breakEvenReturn !== null) {
                lines.push(`- Break-even Annual Return: ${fm.breakEvenReturn.toFixed(1)}% | Return Margin of Safety: ${fm.returnMarginOfSafety >= 0 ? '+' : ''}${fm.returnMarginOfSafety}%`);
            }
            if (fm.inflationRate > 0) {
                lines.push(`- Inflation-Adjusted Real End Balance: ${currency}${Math.round(fm.realEndBalance || 0).toLocaleString()} (${fm.realPreservationPct}% preserved)`);
            }
            if (fm.maxSustainableMonthly != null) {
                lines.push(`- Max Sustainable Monthly Spending: ${currency}${Math.round(fm.maxSustainableMonthly).toLocaleString()} (${fm.spendingHeadroom >= 0 ? '+' : ''}${currency}${Math.round(fm.spendingHeadroom || 0).toLocaleString()} vs target)`);
            }
            if (fm.pensionCoversTargetPct != null) {
                lines.push(`- Guaranteed Net Pension Floor (official age): covers ${fm.pensionCoversTargetPct}% of monthly target${fm.pensionCoversFixedPct != null ? ` (${fm.pensionCoversFixedPct}% of fixed expenses)` : ''}`);
            }
        }
        const pf = readinessContext.pensionFloor;
        if (pf?.atRetEnd || pf?.atOfficial) {
            const parts = [];
            if (pf.atRetEnd) parts.push(`Age ${pf.atRetEnd.age}: ${currency}${pf.atRetEnd.netMonthly.toLocaleString()}/mo net (+${pf.atRetEnd.ratePct}% capital: ${currency}${pf.atRetEnd.interestMonthly.toLocaleString()}/mo)`);
            if (pf.atOfficial) parts.push(`Age ${pf.atOfficial.age}: ${currency}${pf.atOfficial.netMonthly.toLocaleString()}/mo net (+${pf.atOfficial.ratePct}% capital: ${currency}${pf.atOfficial.interestMonthly.toLocaleString()}/mo)`);
            lines.push(`- Net Pension Milestones: ${parts.join(' | ')}`);
        }
        const bh = readinessContext.bucketHealth;
        if (bh) {
            lines.push(`- Safe/Surplus Bucket Health: ${bh.enabled ? `Safe ${bh.safePct}% (~${bh.safeYearsCoverage}y) / Surplus ${bh.surplusPct}% | Status: ${bh.status}${bh.worstCrashDeltaVsNoBuckets != null ? ` | vs No-Bucket worst crash: ${bh.worstCrashDeltaVsNoBuckets >= 0 ? '+' : ''}${currency}${Math.round(bh.worstCrashDeltaVsNoBuckets).toLocaleString()}` : ''}` : 'Disabled (100% exposed to market sequence risk)'}`);
        }
        const bs = readinessContext.budgetSummary;
        if (bs?.hasData) {
            lines.push(`- Detailed Budget vs Target (${bs.monthsCount} retirement months): Avg budget ${currency}${Math.round(bs.budgetAvg).toLocaleString()}/mo (${bs.pctOfTarget}% of target) | Calendar years with a deficit: ${bs.deficitYearsCount}/${bs.yearsCount} | Spending goal (expenses at most ${Math.round((bs.targetRatio ?? 0.75) * 100)}% of the withdrawal): met in ${bs.yearsCount - (bs.ratioOverYearsCount ?? 0)} of ${bs.yearsCount} years, exceeded in ${bs.ratioOverYearsCount ?? 0}${bs.firstRatioOverYear ? ` (from ${bs.firstRatioOverYear})` : ''}${bs.worstYear && bs.deficitYearsCount > 0 ? ` (worst deficit ${currency}${Math.round(Math.abs(bs.worstYear.diff)).toLocaleString()}/mo in ${bs.worstYear.year})` : ''}`);
        }
        const omy = readinessContext.oneMoreYear;
        if (omy) {
            lines.push(`- "One More Year" (+1 yr delay ${omy.currentRetAge}→${omy.delayedRetAge}): +${currency}${Math.round(omy.endBalanceGain || 0).toLocaleString()} end balance | Crash survival: ${omy.survivedBefore}/${omy.totalCrashes} → ${omy.survivedAfter}/${omy.totalCrashes}`);
        }
        const dc = readinessContext.delayCriteria;
        if (dc) {
            const arrow = (a, b, unit = '') => (a == null && b == null ? null : `${a ?? '?'}${unit} → ${b ?? '?'}${unit}`);
            const parts = [
                ['crashes survived', dc.now.crashesTotal ? arrow(`${dc.now.crashesSurvived}/${dc.now.crashesTotal}`, `${dc.delayed.crashesSurvived}/${dc.delayed.crashesTotal}`) : null],
                ['Monte Carlo', arrow(dc.now.monteCarloPct, dc.delayed.monteCarloPct, '%')],
                ['gross withdrawal rate', arrow(dc.now.swrGrossPct, dc.delayed.swrGrossPct, '%')],
                ['end buffer', arrow(dc.now.bufferMonths, dc.delayed.bufferMonths, ' months')],
                ['return margin', arrow(dc.now.returnMargin, dc.delayed.returnMargin, '%')],
                ['funding gap at retirement', arrow(`${currency}${dc.now.fundingGap.toLocaleString()}`, `${currency}${dc.delayed.fundingGap.toLocaleString()}`)],
                ['runs out', arrow(dc.now.ranOut ? 'yes' : 'no', dc.delayed.ranOut ? 'yes' : 'no')],
                ['budget deficit years', dc.now.budgetYears ? arrow(`${dc.now.deficitYears}/${dc.now.budgetYears}`, `${dc.delayed.deficitYears}/${dc.delayed.budgetYears}`) : null],
                ['years meeting the spending goal', dc.now.budgetYears ? arrow(`${dc.now.budgetYears - dc.now.overGoalYears}/${dc.now.budgetYears}`, `${dc.delayed.budgetYears - dc.delayed.overGoalYears}/${dc.delayed.budgetYears}`) : null],
            ].filter(([, v]) => v).map(([k, v]) => `${k} ${v}`);
            lines.push(`- Scoring criteria at retirement age ${dc.age} → ${dc.delayedAge} (same monthly withdrawal, end-balance target ignored): ${parts.join(' | ')}`);
        }
        return lines.length > 0 ? lines.join('\n    ') : 'Unavailable';
    })()}
    
    Sensitivity Analysis (Impact of changes on Final Balance):
    ${sensitivityText}
    
    READINESS SCORE RUBRIC (0-100) — the same rules the app's own computed score uses, so the two can be compared:
    ${describeReadinessRubric(Math.round(getBudgetTargetRatio() * 100)).join('\n    ')}
    - Work out each criterion's points from the data above yourself, then the total. You may move the total by at most 5 points for risks the criteria do not cover (e.g. pension floor, bucket health, concentration), and say which.
    - Do NOT award a high score just because the base case barely stays above ${currency}0.
    - Always explicitly mention the user's gross/net withdrawal rate vs the 4% Rule in your executiveSummary or weaknesses/strengths.

    Your Output Requirements:
    1. **Language**: The response MUST be in ${isHebrew ? 'Hebrew (Modern, professional yet accessible), written in Hebrew letters only — no Arabic letters' : 'English'}.
    2. **Format**: Return a strict JSON object with the following structure:
    {
        "scoreBreakdown": [ // Your points for EVERY rubric criterion that has data above (budget and budgetRatio too when the Detailed Budget line is present — zero deficit years is data that earns full points, not missing data). key is one of: crashes, monteCarlo, historicalBacktest, withdrawalRate, buffer, returnMargin, budget, budgetRatio
            { "key": "string", "points": number, "max": number, "note": "string" } // note: the value you used and how it scored, written in ${isHebrew ? 'HEBREW (e.g. "מונטה קרלו 92% — קרוב לניקוד מלא")' : 'English (e.g. "Monte Carlo 92% — close to full points")'}
        ],
        "scoreAdjustment": { "points": number, "reason": "string" }, // Your judgement adjustment (−5…+5, 0 if none) and why, written in ${isHebrew ? 'HEBREW' : 'English'}
        // readinessScore MUST equal round(sum of scoreBreakdown points / sum of their max × 100) + scoreAdjustment.points — consistent with your own breakdown
        "readinessScore": number, // 0-100: written AFTER the breakdown above, and equal to it (sum of points / sum of max × 100 + adjustment)
        "executiveSummary": "string", // 2-3 sentences with specific numbers: current savings, projected balance at retirement, balance at end, monthly income vs required
        "retirementAgeRecommendation": {
            "reasoning": "string", // Write this FIRST, before choosing the age. Must show the check: at the recommended age, the estimated value of the criteria that limited the score (e.g. Monte Carlo, buffer months, withdrawal rate) and why they reach the ${STRONG_SCORE}+ band there but not one year earlier. Exact amounts and percentages.
            "expectedScore": number, // 0-100, on the same scale as readinessScore (points / available points × 100 + adjustment — not the sum of points). The readinessScore you expect this plan to get at recommendedAge under the rubric above (the app checks it against its own computed score for that age). It must be ${STRONG_SCORE}+: if your estimate for an age is below that, that age is NOT the answer — move later and re-estimate, year by year. Do not settle for a nearer age because it is "an improvement". Only if no age before the end age reaches ${STRONG_SCORE}, give the age with your highest expected score and say so in the reasoning.
            "recommendedAge": number // The EARLIEST retirement age — not below the current age (${inputs.currentAge}), below the end age (${inputs.retirementEndAge}) — at which this plan, with the SAME monthly withdrawal, would score ${STRONG_SCORE}+ under the rubric above, and keep scoring ${STRONG_SCORE}+ at later ages. The end age is when the pensions start — it is not a candidate retirement age: the answer is when to stop working and live on the savings until then, so go through the ages between the current plan and the end age year by year. Estimate how each criterion moves per year of delay (use the "Scoring criteria at retirement age … → …" line, the contributions, the return and the shorter drawdown; effects are not linear: Monte Carlo and the buffer usually improve faster at first). If the current plan already scores ${STRONG_SCORE}+, consider earlier ages too.
        },
        "analysis": {
            "strengths": ["string", "string"], // List of 2-3 strong points
            "weaknesses": ["string", "string"], // List of 2-3 weak points/risks
            "marketDependency": "string", // Assessment of how dependent the plan is on market returns
            "sensitivityAnalysis": "string" // dedicated insight about what factor impacts the result the most (based on the provided sensitivity data)
        },
        "recommendations": [
            {
                "title": "string", // Short title
                "description": "string", // Actionable advice
                "impact": "string" // MUST be a concrete number from the sensitivity data, e.g. "+${currency}320,000 to final balance" or "closes ${currency}150,000 of the deficit"
            }
        ], // Provide 3-4 distinct recommendations
        "conclusion": "string" // Final encouraging or cautionary closing statement
    }
    
    Guidance for Analysis:
    - PENSION INCOME PHASE (mandatory — always analyze this even if pension is small):
      1. Use "POST-RETIREMENT INCOME ANALYSIS" data. State the effective savings gap at each key age — pension + additional income combined, against the ACTUAL income target for that year (override if set, base otherwise). Never use the base income as the target if an override exists for that year.
      2. Quantify the gap: how much must come from savings/portfolio each month, and for how long.
      3. If the user retires before 67: highlight the "bridge period" — years with no NI, potentially reduced pension, fully relying on savings.
      4. If pension fully covers desired income (gap ≤ 0): note that savings act as a buffer/legacy, not as income, and the plan is pension-driven.
      5. If Masleka data is present: reference the projected annuity from actual fund data vs the income sources entered. Flag any discrepancy.
    - VARIABLE INCOME (mandatory if present):
      1. Additional income sources: for each active entry, state the monthly amount, the year range, and by how much it reduces the savings withdrawal during those years.
      2. Income schedule overrides: if the desired income target changes by year, explicitly state the target for each override period — never assume the base income applies uniformly when overrides exist.
      3. Factor both into the recommendations: e.g. "during 2026–2030 rental income covers ₪X/mo of the gap, reducing the savings draw to ₪Y/mo".
    - If there are significant life events, specifically mention their impact.
    - LOOK at the "Sensitivity Analysis" section. Use it to populate the 'sensitivityAnalysis' field.
      Quote the EXACT numbers from the data. Identify the TOP 2 most impactful factors.
      Example format: "Delaying retirement by 1 year is your strongest lever (+${currency}2,100,000 to final balance), followed by increasing returns by 1% (+${currency}480,000). Saving ${currency}500/month more adds only +${currency}95,000 by comparison."
    - Return Rate Risk Assessment: An annual return of ~4% is considered conservative/solid for a long-term diversified portfolio (not risky).
      5-6% is moderate. Only rates above 7-8% should be flagged as aggressive or market-dependent.
      When a bucket strategy is used, assess each bucket independently: a safe bucket at 3-4% is very conservative, a surplus bucket at 6-8% is reasonable for growth allocation.
    - If a Market Crash Scenario is active, specifically address: how severe the crash is, whether the recovery timeline is realistic, and whether the plan survives the crash (based on the simulation results). If the safe bucket is protected, note that as a risk-mitigation strength.
    - If the user runs out of money early, emphasize increasing savings or delaying retirement.
    - If the user has a large surplus, suggest leaving a legacy or spending more.
    - Be empathetic but realistic.
    - If the user has set a Target End Balance (inheritance/legacy goal), specifically analyze:
      1. Whether the current plan achieves this target (compare "Projected Balance at End" vs the target).
      2. If there is a gap, quantify it and suggest specific changes (more savings, later retirement, higher returns) that could close it.
      3. If the target is already exceeded, acknowledge the success and note the surplus.
      4. If the "Achievable Monthly Income" is lower than "Desired Monthly Net Income", explain the trade-off: reaching the target requires reducing monthly spending by the difference. Suggest whether the target is realistic or if it should be lowered.
      5. If no target is set, skip this analysis entirely.
    `;

    return basePrompt;
};

/**
 * Generates a prompt for AI analysis of crash simulation results.
 */
export const generateCrashInsightPrompt = (analysisInputs, sweepResults, language) => {
    const isHebrew = language === 'he';
    const currency = isHebrew ? '₪' : '$';
    const s = analysisInputs?.scenario || {};
    const baseline = sweepResults?.baseline ?? 0;
    const sweep = sweepResults?.sweep ?? [];
    const valid = sweep.filter(r => !r.error);
    if (!valid.length) return null;

    const best = valid.reduce((a, b) => b.balance > a.balance ? b : a, valid[0]);
    const worst = valid.reduce((a, b) => b.balance < a.balance ? b : a, valid[0]);
    const fmtNum = (v) => `${currency}${Math.round(Math.abs(v)).toLocaleString()}`;

    // Bucket comparison: at worst year, compare shielded vs exposed
    let bucketComparisonText = 'N/A — no bucket strategy active';
    if (analysisInputs?.enableBuckets) {
        try {
            const withProtection = calculateRetirementProjection({
                ...analysisInputs, scenarioEnabled: true,
                scenario: { ...s, startYear: worst.year, affectsSafeBucket: false }
            });
            const withoutProtection = calculateRetirementProjection({
                ...analysisInputs, scenarioEnabled: true,
                scenario: { ...s, startYear: worst.year, affectsSafeBucket: true }
            });
            const diff = withProtection.balanceAtEnd - withoutProtection.balanceAtEnd;
            bucketComparisonText = `At worst crash year (${worst.year}):
    - Safe bucket SHIELDED: ${fmtNum(withProtection.balanceAtEnd)} final balance
    - Safe bucket EXPOSED: ${fmtNum(withoutProtection.balanceAtEnd)} final balance
    - Value of protection: ${fmtNum(diff)} (${diff >= 0 ? 'shielding is better' : 'exposing is better — unusual'})
    - Current setting: safe bucket is ${s.affectsSafeBucket ? 'EXPOSED (affected by crash)' : 'SHIELDED (protected from crash)'}`;
        } catch {
            bucketComparisonText = 'Calculation unavailable';
        }
    }

    return `Act as a senior financial advisor specializing in sequence-of-returns risk.
Analyze the following crash simulation results and provide specific, data-driven insights.
CRITICAL RULE: Every field MUST cite exact ${currency} amounts and years from the data. No generic sentences allowed.

CRASH PARAMETERS:
- Depth: ${Math.abs(s.crashDepth ?? 20)}% drop
- Recovery: ${s.recoveryYears ?? 5} years (${s.recoveryShape ?? 'linear'})
- Recovery mode: ${s.recoveryMode === 'value' ? `Recover portfolio value to target avg rate of ${s.targetAvgRate}%` : 'Gradually recover return rate back to base rate'}
- Bucket strategy: ${analysisInputs?.enableBuckets ? `Active — safe bucket is currently ${s.affectsSafeBucket ? 'exposed' : 'shielded'}` : 'None'}

YEAR SWEEP (crash tested from ${sweep[0]?.year ?? '?'} to ${sweep[sweep.length - 1]?.year ?? '?'}):
- Baseline (no crash): ${fmtNum(baseline)}
- BEST timing: Year ${best.year} → ${fmtNum(best.balance)} (${best.pctDiff >= 0 ? '+' : ''}${best.pctDiff.toFixed(1)}% vs baseline) [${best.isPreRetirement ? 'pre-retirement' : 'in-retirement'}]
- WORST timing: Year ${worst.year} → ${fmtNum(worst.balance)} (${worst.pctDiff.toFixed(1)}% vs baseline) [${worst.isPreRetirement ? 'pre-retirement' : 'in-retirement'}]
- Years above baseline: ${valid.filter(r => r.balance >= baseline).length} / ${valid.length}

BUCKET STRATEGY COMPARISON:
${bucketComparisonText}

Return ONLY a strict JSON object in this exact shape:
{
  "summary": "string",
  "timingAnalysis": "string",
  "bucketImpact": "string",
  "worstCase": { "year": number, "assessment": "string", "mitigation": "string" },
  "bestCase": { "year": number, "assessment": "string" },
  "recommendation": "string"
}

Language: ${isHebrew ? 'Hebrew (Modern, professional)' : 'English'}.`;
};

/**
 * Fetches AI crash analysis using the selected provider.
 */
export async function getCrashAIInsights(analysisInputs, sweepResults, provider, model, apiKeyOverride = null, language = 'he', { signal } = {}) {
    const prompt = generateCrashInsightPrompt(analysisInputs, sweepResults, language);
    if (!prompt) throw new Error('No sweep data available');

    const envKey = getProviderEnvKey(provider);
    const apiKey = apiKeyOverride?.trim() || (envKey ? import.meta.env[envKey]?.trim() : null);
    if (!apiKey) throw new Error('Missing API Key');

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const onRetry = null;
    let responseText = '';

    if (provider === 'gemini') {
        const { GoogleGenerativeAI } = await import('@google/generative-ai');
        const genAI = new GoogleGenerativeAI(apiKey);
        responseText = await withRetry(async () => {
            const genModel = genAI.getGenerativeModel({ model, generationConfig: { responseMimeType: 'application/json' } });
            const result = await genModel.generateContent(prompt);
            return (await result.response).text();
        }, { onRetry });
    } else if (provider === 'openai') {
        const { default: OpenAI } = await import('openai');
        const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });
        const completion = await withRetry(() => openai.chat.completions.create({
            messages: [{ role: 'user', content: prompt }],
            model,
            response_format: { type: 'json_object' }
        }), { onRetry });
        responseText = completion.choices[0].message.content;
    } else if (provider === 'anthropic') {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        const anthropic = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
        const message = await withRetry(() => anthropic.messages.create({
            model, max_tokens: 4096,
            messages: [{ role: 'user', content: prompt }]
        }), { onRetry });
        responseText = message.content[0].text;
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return parseAiJson(responseText);
}

/**
 * Generates a prompt for AI analysis of a sensitivity range scan.
 */
export const generateRangeInsightPrompt = (rangeResults, parameterLabel, currentValue, language) => {
    const isHebrew = language === 'he';
    const currency = isHebrew ? '₪' : '$';

    const current = rangeResults.find(r => r.isCurrent);
    const positive = rangeResults.filter(r => r.balanceAtEnd >= 0);

    let breakEven = null;
    for (let i = 1; i < rangeResults.length; i++) {
        if (rangeResults[i - 1].balanceAtEnd < 0 && rangeResults[i].balanceAtEnd >= 0) {
            breakEven = rangeResults[i];
            break;
        }
    }

    const best = rangeResults.reduce((a, b) => b.balanceAtEnd > a.balanceAtEnd ? b : a, rangeResults[0]);
    const worst = rangeResults.reduce((a, b) => b.balanceAtEnd < a.balanceAtEnd ? b : a, rangeResults[0]);

    const rangeText = rangeResults.map(r =>
        `  ${r.label}${r.isCurrent ? ' [CURRENT]' : ''}: ${currency}${Math.round(r.balanceAtEnd).toLocaleString()}`
    ).join('\n');

    return `Act as a senior retirement financial advisor. Analyze this sensitivity scan and give sharp, data-driven conclusions.
CRITICAL: Every sentence must include exact ${currency} amounts or values from the data. No generic advice.

PARAMETER SCANNED: ${parameterLabel}
CURRENT VALUE: ${currentValue}
SCAN RESULTS:
${rangeText}

KEY FACTS:
- Current balance at end: ${currency}${Math.round(current?.balanceAtEnd ?? 0).toLocaleString()} (${(current?.balanceAtEnd ?? 0) >= 0 ? 'SURPLUS' : 'DEFICIT'})
- Break-even value: ${breakEven ? breakEven.label : 'Not reached in this range'}
- Safe values (positive balance): ${positive.length} / ${rangeResults.length}
- Best outcome: ${best.label} → ${currency}${Math.round(best.balanceAtEnd).toLocaleString()}
- Worst outcome: ${worst.label} → ${currency}${Math.round(worst.balanceAtEnd).toLocaleString()}

Return ONLY strict JSON:
{
  "headline": "string — one sharp sentence with the most important finding and exact numbers",
  "currentPosition": "string — where the user stands: exact value, balance, safe or at risk",
  "breakEven": "string — minimum value needed for non-negative outcome, with exact amount",
  "safeZone": "string — which values produce safe outcomes and by how much surplus",
  "riskZone": "string — which values produce deficits and by how much",
  "sensitivity": "string — average change per step, is this parameter highly sensitive or stable",
  "recommendation": "string — one concrete action with exact numbers"
}
Language: ${isHebrew ? 'Hebrew (Modern, professional)' : 'English'}.`;
};

/**
 * Fetches AI range sensitivity analysis.
 */
export async function getRangeAIInsights(rangeResults, parameterLabel, currentValue, provider, model, apiKeyOverride = null, language = 'he', { signal } = {}) {
    const prompt = generateRangeInsightPrompt(rangeResults, parameterLabel, currentValue, language);

    const envKey = getProviderEnvKey(provider);
    const apiKey = apiKeyOverride?.trim() || (envKey ? import.meta.env[envKey]?.trim() : null);
    if (!apiKey) throw new Error('Missing API Key');

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const onRetry = null;
    let responseText = '';

    if (provider === 'gemini') {
        const { GoogleGenerativeAI } = await import('@google/generative-ai');
        const genAI = new GoogleGenerativeAI(apiKey);
        responseText = await withRetry(async () => {
            const genModel = genAI.getGenerativeModel({ model, generationConfig: { responseMimeType: 'application/json' } });
            const result = await genModel.generateContent(prompt);
            return (await result.response).text();
        }, { onRetry });
    } else if (provider === 'openai') {
        const { default: OpenAI } = await import('openai');
        const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });
        const completion = await withRetry(() => openai.chat.completions.create({
            messages: [{ role: 'user', content: prompt }],
            model, response_format: { type: 'json_object' }
        }), { onRetry });
        responseText = completion.choices[0].message.content;
    } else if (provider === 'anthropic') {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        const anthropic = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
        const message = await withRetry(() => anthropic.messages.create({
            model, max_tokens: 2048,
            messages: [{ role: 'user', content: prompt }]
        }), { onRetry });
        responseText = message.content[0].text;
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return parseAiJson(responseText);
}

/**
 * Generates a prompt for global analysis across all sensitivity parameters.
 */
export const generateGlobalRangeInsightPrompt = (allParamResults, language) => {
    const isHebrew = language === 'he';
    const currency = isHebrew ? '₪' : '$';

    const paramsText = allParamResults.map(({ label, currentValue, currentBalance, breakEven, safeCount, totalCount, bestBalance, worstBalance }) => {
        return `• ${label} (current: ${currentValue}):
    - Balance at current value: ${currency}${Math.round(currentBalance).toLocaleString()} (${currentBalance >= 0 ? 'SURPLUS' : 'DEFICIT'})
    - Break-even: ${breakEven || 'Not reached in range'}
    - Safe outcomes: ${safeCount}/${totalCount}
    - Best: ${currency}${Math.round(bestBalance).toLocaleString()} | Worst: ${currency}${Math.round(worstBalance).toLocaleString()}`;
    }).join('\n');

    return `Act as a senior retirement financial advisor. Analyze ALL sensitivity parameters together and give a comprehensive cross-parameter assessment.
CRITICAL: Every sentence must include exact numbers. No generic advice.

ALL PARAMETER SCANS:
${paramsText}

Return ONLY strict JSON:
{
  "overallRisk": "low" | "medium" | "high",
  "overallRiskExplanation": "string — why this risk level, with exact numbers",
  "mostCriticalParameter": "string — which parameter has the most impact and why, with exact amounts",
  "safestParameter": "string — which parameter the plan is least sensitive to, with numbers",
  "currentSituation": "string — overall assessment of where the user stands across all parameters",
  "keyInsights": ["string", "string", "string"],
  "topRecommendation": "string — the single most impactful action the user can take, with exact numbers"
}
Language: ${isHebrew ? 'Hebrew (Modern, professional)' : 'English'}.`;
};

/**
 * Fetches global AI analysis across all sensitivity parameters.
 */
export async function getGlobalRangeAIInsights(allParamResults, provider, model, apiKeyOverride = null, language = 'he', { signal } = {}) {
    const prompt = generateGlobalRangeInsightPrompt(allParamResults, language);

    const envKey = getProviderEnvKey(provider);
    const apiKey = apiKeyOverride?.trim() || (envKey ? import.meta.env[envKey]?.trim() : null);
    if (!apiKey) throw new Error('Missing API Key');

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const onRetry = null;
    let responseText = '';

    if (provider === 'gemini') {
        const { GoogleGenerativeAI } = await import('@google/generative-ai');
        const genAI = new GoogleGenerativeAI(apiKey);
        responseText = await withRetry(async () => {
            const genModel = genAI.getGenerativeModel({ model, generationConfig: { responseMimeType: 'application/json' } });
            const result = await genModel.generateContent(prompt);
            return (await result.response).text();
        }, { onRetry });
    } else if (provider === 'openai') {
        const { default: OpenAI } = await import('openai');
        const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });
        const completion = await withRetry(() => openai.chat.completions.create({
            messages: [{ role: 'user', content: prompt }],
            model, response_format: { type: 'json_object' }
        }), { onRetry });
        responseText = completion.choices[0].message.content;
    } else if (provider === 'anthropic') {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        const anthropic = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
        const message = await withRetry(() => anthropic.messages.create({
            model, max_tokens: 2048,
            messages: [{ role: 'user', content: prompt }]
        }), { onRetry });
        responseText = message.content[0].text;
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return parseAiJson(responseText);
}

/**
 * Fetches AI insights using the selected provider.
 * @param {Object} inputs
 * @param {Object} results
 * @param {string} provider
 * @param {string} model
 * @param {string} apiKeyOverride
 * @param {string} language
 * @returns {Promise<Object>} The JSON response from the AI
 */
export async function getAIInsights(inputs, results, provider, model, apiKeyOverride = null, language = 'he', { signal, budgetData = null } = {}) {
    const readinessContext = computeAIReadinessContext(inputs, results, budgetData);
    const maxAllowedScore = computeMaxAllowedReadinessScore(readinessContext, results);
    const prompt = generateInsightPrompt(inputs, results, language, readinessContext);

    const envKey = getProviderEnvKey(provider);
    const apiKey = apiKeyOverride?.trim() || (envKey ? import.meta.env[envKey]?.trim() : null);

    if (!apiKey) {
        throw new Error("Missing API Key");
    }

    let responseText = "";

    try {
        // Check if already aborted
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

        const onRetry = null;

        // One request to the chosen model (also used for the age check round)
        const callModel = async (promptText) => {
        let responseText = "";
        if (provider === 'gemini') {
            const { GoogleGenerativeAI } = await import("@google/generative-ai");
            const genAI = new GoogleGenerativeAI(apiKey);

            responseText = await withRetry(async () => {
                const genModel = genAI.getGenerativeModel({
                    model: model,
                    generationConfig: { responseMimeType: "application/json", temperature: 0 }
                });
                // Pass the abort signal so aborting actually cancels the in-flight request.
                const result = await genModel.generateContent(promptText, { signal });
                const response = await result.response;
                return response.text();
            }, { onRetry, ...INSIGHT_RETRY_OPTIONS });

        } else if (provider === 'openai') {
            const { default: OpenAI } = await import("openai");
            const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });

            const completion = await withRetry(async () => {
                return openai.chat.completions.create({
                    messages: [{ role: "user", content: promptText }],
                    model: model,
                    temperature: 0,
                    response_format: { type: "json_object" }
                }, { signal });
            }, { onRetry, ...INSIGHT_RETRY_OPTIONS });

            responseText = completion.choices[0].message.content;

        } else if (provider === 'anthropic') {
            const { default: Anthropic } = await import("@anthropic-ai/sdk");
            const anthropic = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

            const message = await withRetry(async () => {
                return anthropic.messages.create({
                    model: model,
                    max_tokens: 4096,
                    temperature: 0,
                    messages: [{ role: "user", content: promptText }]
                }, { signal });
            }, { onRetry, ...INSIGHT_RETRY_OPTIONS });

            responseText = message.content[0].text;
        }
        return responseText;
        };
        // The AI request runs while the deterministic score / recommended age are computed locally
        const aiPromise = callModel(prompt);
        aiPromise.catch(() => {}); // handled when awaited below

        // Deterministic score + recommended age from the same criteria, for comparison with the AI
        let codeReadiness = null;
        try {
            codeReadiness = await runRetirementAgeSearch(inputs, results, budgetData, { signal });
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
            logger.warn('Deterministic readiness skipped:', err);
        }
        responseText = await aiPromise;

        // Check if aborted while waiting for response
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

        // Parse JSON and enforce objective stress-test ceiling on readinessScore.
        // Hebrew answers: stray Arabic letters (e.g. "و" for "ו") are mapped/removed before display
        const parsedRaw = parseAiJson(responseText);
        const parsed = language === 'he' ? cleanHebrewDeep(parsedRaw) : parsedRaw;
        if (parsed && typeof parsed.readinessScore === 'number' && Number.isFinite(parsed.readinessScore)) {
            parsed.readinessScore = Math.max(0, Math.min(maxAllowedScore, Math.round(parsed.readinessScore)));
        }
        // The score follows the AI's own breakdown (the rule it was given): when the number it wrote differs,
        // it is kept as aiStatedScore and the score is recomputed from its points + adjustment
        if (parsed) {
            const fromPoints = scoreFromBreakdown(parsed.scoreBreakdown, parsed.scoreAdjustment?.points, maxAllowedScore);
            if (fromPoints != null) {
                if (Number.isFinite(parsed.readinessScore) && parsed.readinessScore !== fromPoints) {
                    parsed.aiStatedScore = parsed.readinessScore;
                }
                parsed.readinessScore = fromPoints;
            }
        }
        if (parsed && codeReadiness) {
            parsed.codeReadiness = {
                score: codeReadiness.currentScore,
                components: codeReadiness.currentComponents,
                cap: codeReadiness.currentCap,
                recommendedAge: codeReadiness.age,
                recommendedAgeScore: codeReadiness.score,
                strong: codeReadiness.strong,
                threshold: STRONG_SCORE,
                checked: codeReadiness.checked,
            };
            // Check the AI's own recommended age against the definition, with the app's calculator:
            // before the plan's end age, scoring in the strong band, and the EARLIEST such age (one year earlier is not strong).
            // When it fails, the AI gets only the facts about ITS age (criteria + score there) and revises — at most MAX_AGE_ROUNDS times.
            const MAX_AGE_ROUNDS = 2;
            const planEndAge = parseFloat(inputs?.retirementEndAge);
            const planCurrentAge = parseFloat(inputs?.currentAge);
            const scoredCache = new Map();
            const scoreAgeFull = (age) => {
                const key = Math.round(age * 100) / 100;
                if (!scoredCache.has(key)) {
                    let scored = null;
                    try { scored = scoreAtRetirementAge(inputs, results, key, budgetData); } catch (err) { logger.warn('AI age check skipped:', err); }
                    scoredCache.set(key, scored);
                }
                return scoredCache.get(key);
            };
            const scoreOfAge = (age) => {
                const row = codeReadiness.checked.find((r) => Math.abs(r.age - age) < 0.005);
                if (row) return { age: row.age, score: row.score };
                const scored = scoreAgeFull(age);
                return scored ? { age: scored.age, score: scored.score } : null;
            };
            const criteriaTextAt = (age) => (scoreAgeFull(age)?.components || [])
                .map((c) => `${c.en} ${c.detailEn} → ${c.points}/${c.max}`)
                .join('; ');
            // → { age, check: {age, score} | null, problem: null | 'end' | 'low' | 'late', earlier?: {age, score} }
            const verifyAge = (age) => {
                if (Number.isFinite(planEndAge) && age >= planEndAge) return { age, check: null, problem: 'end' };
                const check = scoreOfAge(age);
                if (!check) return { age, check: null, problem: null };
                if (!codeReadiness.strong) return { age, check, problem: null };
                if (check.score < STRONG_SCORE) return { age, check, problem: 'low' };
                const earlierAge = Math.round((age - 1) * 100) / 100;
                if (!Number.isFinite(planCurrentAge) || earlierAge >= planCurrentAge) {
                    const earlier = scoreOfAge(earlierAge);
                    if (earlier && earlier.score >= STRONG_SCORE) return { age, check, problem: 'late', earlier };
                }
                return { age, check, problem: null };
            };
            const feedbackFor = (v) => {
                if (v.problem === 'end') {
                    return `Age ${v.age} is at or after the plan's end age (${inputs.retirementEndAge}): no retirement years would be left in the plan, so it is not a valid answer. The end age is when the pensions start, not a retirement age: the question is when to stop working and draw on the savings until then.`;
                }
                const here = `Check by the app's calculator of age ${v.check.age} (same monthly withdrawal): ${criteriaTextAt(v.check.age)}. Computed score at that age: ${v.check.score}`;
                if (v.problem === 'low') return `${here} — below the ${STRONG_SCORE}+ band, so this age does not meet the definition.`;
                return `${here}. One year earlier, at ${v.earlier.age}: ${criteriaTextAt(v.earlier.age)}. Computed score there: ${v.earlier.score} — also ${STRONG_SCORE}+, so ${v.check.age} is not the EARLIEST age that meets the definition.`;
            };

            const firstRec = parsed.retirementAgeRecommendation;
            const firstAge = parseFloat(firstRec?.recommendedAge);
            if (Number.isFinite(firstAge)) {
                let current = verifyAge(firstAge);
                const firstVerdict = current;
                const history = []; // previous answers + their checks, so the AI does not go back and forth
                let rounds = 0;
                while (current.problem && rounds < MAX_AGE_ROUNDS) {
                    rounds += 1;
                    history.push({ answer: parsed.retirementAgeRecommendation, feedback: feedbackFor(current) });
                    let revised = null;
                    try {
                        const checkPrompt = `${prompt}

    ---
    Your previous answers on the retirement age, and the app's check of each:
    ${history.map((h, i) => `${i + 1}. ${JSON.stringify({ reasoning: h.answer?.reasoning, expectedScore: h.answer?.expectedScore, recommendedAge: h.answer?.recommendedAge })}
       Check: ${h.feedback}`).join('\n    ')}

    Revise only the retirement age recommendation, with the same rules (reasoning first, then expectedScore, then recommendedAge): the EARLIEST age, not below the current age (${inputs.currentAge}) and below the end age (${inputs.retirementEndAge}), that scores ${STRONG_SCORE}+. Use the checks above as known points and estimate again how the criteria move with each year between them.
    Return a strict JSON object: { "retirementAgeRecommendation": { "reasoning": "string", "expectedScore": number, "recommendedAge": number } } — reasoning in ${language === 'he' ? 'HEBREW' : 'English'}.`;
                        const revisedText = await callModel(checkPrompt);
                        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
                        const revisedRaw = parseAiJson(revisedText)?.retirementAgeRecommendation;
                        revised = language === 'he' ? cleanHebrewDeep(revisedRaw) : revisedRaw;
                    } catch (err) {
                        if (err?.name === 'AbortError') throw err;
                        logger.warn('AI age check round skipped:', err);
                        break;
                    }
                    const revisedAge = parseFloat(revised?.recommendedAge);
                    if (!Number.isFinite(revisedAge)) break;
                    const next = verifyAge(revisedAge);
                    // An age outside the plan is never shown as the answer: keep the previous one if the last round still gives one
                    if (next.problem === 'end' && rounds >= MAX_AGE_ROUNDS) break;
                    parsed.retirementAgeRecommendation = { ...firstRec, ...revised, recommendedAge: revisedAge };
                    current = next;
                }
                if (parsed.retirementAgeRecommendation !== firstRec) {
                    parsed.retirementAgeRecommendation = {
                        ...parsed.retirementAgeRecommendation,
                        firstAge,
                        firstExpectedScore: firstRec?.expectedScore,
                    };
                    parsed.codeReadiness.aiFirstAgeCheck = firstVerdict.problem === 'end'
                        ? { age: firstAge, score: null, outOfPlan: true }
                        : (firstVerdict.check || null);
                }
                parsed.codeReadiness.aiAgeCheck = current.check || null;
                parsed.codeReadiness.aiAgeRounds = rounds;
                // Still at/after the plan's end age after the check rounds → shown as invalid, beside the computed age
                parsed.codeReadiness.aiAgeOutOfPlan = current.problem === 'end';
            }
        }
        // A score is 0–100 (points / available points × 100), never the raw sum of points (which can reach 105)
        const rec = parsed?.retirementAgeRecommendation;
        if (rec) {
            for (const k of ['expectedScore', 'firstExpectedScore']) {
                const v = Number(rec[k]);
                if (rec[k] != null && Number.isFinite(v)) rec[k] = Math.max(0, Math.min(100, Math.round(v)));
            }
        }
        return parsed;

    } catch (error) {
        console.error("AI Insight Error:", error);
        throw error;
    }
}

/**
 * Generates a prompt for AI analysis of pension income data.
 */
export const generatePensionInsightPrompt = (incomeSources, summary, inputs, language) => {
    const isHebrew = language === 'he';
    const currency = isHebrew ? '₪' : '$';

    const activeSources = (incomeSources || []).filter(s => s.enabled !== false);

    // Pension start = earliest active income source age
    const earlyRetirementAge = parseFloat(inputs.retirementStartAge) || 67;
    const pensionStartAge = activeSources.length > 0
        ? Math.min(...activeSources.map(s => parseFloat(s.startAge) || 67))
        : earlyRetirementAge;
    const monthlyExpenses = parseFloat(inputs.monthlyNetIncomeDesired) || 0;

    // Income sources list — clear separation from capital
    const sourcesText = activeSources.map(s => {
        const taxNote = s.isTaxable === false ? 'tax-exempt' : 'taxable';
        const isLump = Boolean(s.isLumpSum || s.type === 'capital');
        if (isLump) {
            return `  • ${s.name || s.type} [CAPITAL LUMP SUM / הון חד-פעמי]: ${currency}${Math.round(parseFloat(s.amount) || 0).toLocaleString()} one-time at age ${s.startAge}, ${taxNote}`;
        }
        const end = s.endAge ? `, ends age ${s.endAge}` : ', lifetime';
        return `  • ${s.name || s.type} [PENSION INCOME / קצבה]: ${currency}${Math.round(s.amount)}/month gross, starts age ${s.startAge}${end}, ${taxNote}`;
    }).join('\n');

    // Milestones — read from correct nested structure, clearly label capital vs income
    const milestonesText = (summary?.milestones || []).map(m => {
        const gross = Math.round(m.income?.totalGross ?? 0);
        const net = Math.round(m.income?.totalNet ?? 0);
        const capital = Math.round(m.accumulatedCapital ?? 0);
        const taxRate = m.income?.effectiveTaxRate ?? 0;
        const gap = net - monthlyExpenses;
        const sourceBreakdown = (m.income?.sources || [])
            .map(s => `${s.name || s.type}: ${currency}${Math.round(s.amount)}/mo`)
            .join(', ');
        return `  Age ${m.age}:\n    - PENSION INCOME (קצבה): gross ${currency}${gross} → net ${currency}${net} after ${taxRate.toFixed(1)}% tax${sourceBreakdown ? ` [${sourceBreakdown}]` : ''}\n    - CAPITAL (הון — savings pool, NOT income): ${currency}${capital.toLocaleString()}\n    - Gap vs desired: ${gap >= 0 ? `surplus +${currency}${gap}` : `shortfall -${currency}${Math.abs(gap)}`}`;
    }).join('\n');

    const firstMilestone = summary?.milestones?.find(m => m.age >= pensionStartAge) || summary?.milestones?.[0];
    const netAtPensionStart = Math.round(firstMilestone?.income?.totalNet ?? 0);
    const coveragePct = monthlyExpenses > 0 ? Math.round((netAtPensionStart / monthlyExpenses) * 100) : 0;

    const taxBrackets = (inputs.fiscalParameters?.taxBrackets || []).map((b, i, arr) => {
        const prev = i === 0 ? 0 : arr[i - 1].limit;
        const range = b.limit ? `${currency}${prev.toLocaleString()}–${currency}${b.limit.toLocaleString()}` : `${currency}${prev.toLocaleString()}+`;
        return `${range}: ${Math.round(b.rate * 100)}%`;
    }).join(' | ');

    const pensionExemption = pensionExemptionAtOfficialAge(inputs);
    const pensionExemptionRate = Math.round(pensionExemption.rate * 1000) / 10;
    const pensionExemptionMax = pensionExemption.maxMonthly;

    // Pension interest rate and Masleka for pension prompt
    const pensionReturnRate = inputs.pensionInterestRate !== undefined ? parseFloat(inputs.pensionInterestRate) : null;
    const fmtP = (v) => `${currency}${Math.round(v || 0).toLocaleString()}`;
    let maslekaBlockP = '';
    const msP = inputs.pensionMaslekaSummary;
    if (msP?.total) {
        const totP = msP.total;
        const catLinesP = (msP.categories || []).map(c => {
            const label = isHebrew ? (c.labelHe || c.labelEn) : (c.labelEn || c.labelHe);
            return `  • ${label}: current ${fmtP(c.currentBalance)} | w/contrib → ${fmtP(c.projectedWithContribBalance)} (${fmtP(c.projectedWithContribAnnuity)}/mo) | w/o → ${fmtP(c.projectedNoContribBalance)} (${fmtP(c.projectedNoContribAnnuity)}/mo) | deposits ${fmtP(c.monthlyDeposits)}/mo | return ${c.weightedYearlyReturn?.toFixed(1) ?? '?'}% | fees ${c.weightedFeesFromBalance?.toFixed(2) ?? '?'}%`;
        }).join('\n');
        maslekaBlockP = `\nPENSION FUND CLEARINGHOUSE DATA (Masleka${msP.asOfDate ? `, as of ${msP.asOfDate}` : ''}):\n- Total current balance: ${fmtP(totP.currentBalance)}\n- With contributions: balance ${fmtP(totP.projectedWithContribBalance)}, annuity ${fmtP(totP.projectedWithContribAnnuity)}/mo\n- Without contributions: balance ${fmtP(totP.projectedNoContribBalance)}, annuity ${fmtP(totP.projectedNoContribAnnuity)}/mo\n- Monthly deposits (employee+employer): ${fmtP(totP.monthlyDeposits)}\n- Weighted return: ${totP.weightedYearlyReturn?.toFixed(1) ?? '?'}% | fees: ${totP.weightedFeesFromBalance?.toFixed(2) ?? '?'}%\n- By category:\n${catLinesP}\n`;
    }

    return `Act as a senior Israeli retirement financial advisor specializing in pension income.
Analyze ONLY the pension income phase from age ${pensionStartAge} onwards. Do NOT mention or analyze any earlier period.
CRITICAL: Every sentence MUST include specific numbers. No generic advice.

PENSION PHASE (age ${pensionStartAge} to ${inputs.retirementEndAge || 90}, ${(inputs.retirementEndAge || 90) - pensionStartAge} years):
- Desired monthly net income: ${currency}${monthlyExpenses}
- Net pension income at age ${pensionStartAge}: ${currency}${netAtPensionStart} — covers ${coveragePct}% of desired${pensionReturnRate !== null ? `\n- Pension fund assumed return rate: ${pensionReturnRate}%/yr` : ''}

INCOME SOURCES (${activeSources.length} active):
${sourcesText || 'None'}
${maslekaBlockP}

INCOME BY AGE MILESTONE:
${milestonesText || 'No milestones'}

ISRAELI TAX RULES:
- Income tax brackets (monthly): ${taxBrackets}
- Pension exemption (פטור קצבה מזכה): ${pensionExemptionRate}% of qualifying pension exempt, up to ${currency}${pensionExemptionMax}/month
- National Insurance (ביטוח לאומי): starts age 67 (income test for work income only applies until age 70)

IMPORTANT: The analysis must start from age ${pensionStartAge}. Do not reference any period before this age.

The pension phases are the periods BETWEEN consecutive milestone ages. For example if milestones are ages 65, 67, 70, 90 then the phases are: 65–67, 67–70, 70–90.

Return ONLY a strict JSON object:
{
  "periodScores": [
    {
      "fromAge": number,
      "toAge": number,
      "score": number,  // MUST be between 0 and 100. 100 = income fully covers expenses. 0 = no income at all. Never exceed 100.
      "label": "string — one short phrase describing this period (e.g. 'קצבה חלקית' / 'Partial pension')",
      "note": "string — one sentence with exact amounts explaining the score"
    }
  ],
  "summary": "string — 2-3 sentences with exact amounts: net income per period vs desired, key changes",
  "incomeAnalysis": "string — analyze each source: amount, tax treatment, timing. Note which are most valuable.",
  "taxOptimization": "string — concrete tax insights: effective rate per period, exempt amount used, potential savings",
  "gaps": "string — specific shortfalls: which periods, by how much, what could fill them",
  "recommendations": [
    { "title": "string", "description": "string with exact numbers", "impact": "string — concrete amount/percentage" }
  ],
  "conclusion": "string"
}

Language: ${isHebrew ? 'Hebrew (Modern, professional)' : 'English'}.`;
};

/**
 * Fetches AI pension analysis using the selected provider.
 */
export async function getPensionAIInsights(incomeSources, summary, inputs, provider, model, apiKeyOverride = null, language = 'he', { signal } = {}) {
    const prompt = generatePensionInsightPrompt(incomeSources, summary, inputs, language);

    const envKey = getProviderEnvKey(provider);
    const apiKey = apiKeyOverride?.trim() || (envKey ? import.meta.env[envKey]?.trim() : null);
    if (!apiKey) throw new Error('Missing API Key');

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const onRetry = null;
    let responseText = '';

    if (provider === 'gemini') {
        const { GoogleGenerativeAI } = await import('@google/generative-ai');
        const genAI = new GoogleGenerativeAI(apiKey);
        responseText = await withRetry(async () => {
            const genModel = genAI.getGenerativeModel({ model, generationConfig: { responseMimeType: 'application/json' } });
            const result = await genModel.generateContent(prompt);
            return (await result.response).text();
        }, { onRetry });
    } else if (provider === 'openai') {
        const { default: OpenAI } = await import('openai');
        const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });
        const completion = await withRetry(() => openai.chat.completions.create({
            messages: [{ role: 'user', content: prompt }],
            model,
            response_format: { type: 'json_object' }
        }), { onRetry });
        responseText = completion.choices[0].message.content;
    } else if (provider === 'anthropic') {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        const anthropic = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
        const message = await withRetry(() => anthropic.messages.create({
            model, max_tokens: 4096,
            messages: [{ role: 'user', content: prompt }]
        }), { onRetry });
        responseText = message.content[0].text;
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return parseAiJson(responseText);
}
