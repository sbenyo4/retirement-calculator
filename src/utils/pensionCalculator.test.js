import { describe, it, expect } from 'vitest';
import { calculateCapitalDuration, calculateIncomeAtAge, calculateNationalInsurance, calculatePensionTax, calculateRetirementIncomeSummary, projectCurrentPensionSource, buildProjectedPensionSchedule, analyzeMaslekaFeeDrag, calculateForm161dOptimization } from './pensionCalculator';
import { calculateRetirementProjection } from './calculator';
import { findMonthlyWithdrawalForTargetEndBalance } from './calculators/goalSeek';

describe('calculateCapitalDuration', () => {
    it('returns Infinity when return rate sustains the withdrawal (capital never depletes)', () => {
        // $1,200,000 at 6% annual → monthly interest = 1,200,000 * 0.06/12 = 6,000
        // Monthly deficit = 5,000 → interest exceeds deficit → balance grows → never depletes
        const result = calculateCapitalDuration(1_200_000, 5_000, 6);
        expect(result.yearsUntilDepletion).toBe(Infinity);
    });

    it('returns Infinity when monthly deficit is zero', () => {
        const result = calculateCapitalDuration(500_000, 0, 5);
        expect(result.yearsUntilDepletion).toBe(Infinity);
    });

    it('returns Infinity when monthly deficit is negative (surplus income)', () => {
        const result = calculateCapitalDuration(500_000, -1000, 5);
        expect(result.yearsUntilDepletion).toBe(Infinity);
    });

    it('returns finite years when capital is depleted before 100-year cap', () => {
        // $120,000 at 0% with $1,000/month deficit → depletes in exactly 120 months = 10 years
        const result = calculateCapitalDuration(120_000, 1_000, 0);
        expect(result.yearsUntilDepletion).toBe(10);
        expect(result.yearsUntilDepletion).not.toBe(Infinity);
    });

    it('returns 0 years when capital is already zero', () => {
        const result = calculateCapitalDuration(0, 1_000, 5);
        expect(result.yearsUntilDepletion).toBe(0);
    });
});

describe('projectCurrentPensionSource', () => {
    it('projects an existing pension balance and uses a manual coefficient when present', () => {
        const result = projectCurrentPensionSource({
            id: 'pension-now',
            type: 'pension',
            amount: 0,
            startAge: 70,
            endAge: 90,
            currentAsset: { kind: 'pension', balance: 100_000, coefficient: 200 }
        }, 60, 67, 5);

        expect(result.projectedBalance).toBe(162_889);
        expect(result.appliedCoefficient).toBe(200);
        expect(result.amount).toBe(814);
        expect(result.coefficientCalculated).toBe(false);
        expect(result.isLumpSum).toBe(false);
    });

    it('calculates a pension coefficient from payout ages when no coefficient was entered', () => {
        const result = projectCurrentPensionSource({
            id: 'pension-auto',
            type: 'pension',
            amount: 0,
            startAge: 67,
            endAge: 87,
            currentAsset: { kind: 'pension', balance: 240_000, coefficient: '' }
        }, 67, 67, 0);

        expect(result.appliedCoefficient).toBe(240);
        expect(result.amount).toBe(1_000);
        expect(result.coefficientCalculated).toBe(true);
    });

    it('uses an age-based default coefficient when neither coefficient nor end age were entered', () => {
        const result = projectCurrentPensionSource({
            id: 'pension-age-default',
            type: 'pension',
            amount: 0,
            startAge: 70,
            endAge: null,
            currentAsset: { kind: 'pension', balance: 240_000, coefficient: '' }
        }, 70, 67, 0);

        expect(result.appliedCoefficient).toBe(240);
        expect(result.amount).toBe(1_000);
        expect(result.coefficientCalculated).toBe(true);
    });

    it('uses a source return rate before the pension window default return', () => {
        const result = projectCurrentPensionSource({
            id: 'pension-return',
            type: 'pension',
            amount: 0,
            startAge: 70,
            endAge: 90,
            currentAsset: { kind: 'pension', balance: 100_000, coefficient: 200, returnRate: 3 }
        }, 60, 67, 8);

        expect(result.projectedBalance).toBe(134_392);
        expect(result.appliedReturnRate).toBe(3);
    });

    it('uses the pension window default while a source return rate is blank', () => {
        const result = projectCurrentPensionSource({
            id: 'pension-default-return',
            type: 'pension',
            amount: 0,
            startAge: 70,
            endAge: 90,
            currentAsset: { kind: 'pension', balance: 100_000, coefficient: 200, returnRate: '' }
        }, 60, 67, 6);

        expect(result.projectedBalance).toBe(179_085);
        expect(result.appliedReturnRate).toBe(6);
    });

    it('keeps using the age saved with the current asset data date', () => {
        const result = projectCurrentPensionSource({
            id: 'pension-dated-balance',
            type: 'pension',
            amount: 0,
            startAge: 70,
            endAge: 90,
            currentAsset: {
                kind: 'pension',
                balance: 100_000,
                coefficient: 200,
                returnRate: 5,
                asOfDate: '2026-05-22',
                ageAtDate: 60
            }
        }, 61, 67, 5);

        expect(result.projectedBalance).toBe(162_889);
        expect(result.amount).toBe(814);
    });

    it('projects provident and severance balances as pension-window capital sources', () => {
        const result = projectCurrentPensionSource({
            id: 'provident-now',
            type: 'capital',
            amount: 0,
            startAge: 65,
            endAge: null,
            currentAsset: { kind: 'provident', balance: 50_000 }
        }, 60, 67, 4);

        expect(result.projectedBalance).toBe(60_833);
        expect(result.amount).toBe(60_833);
        expect(result.isLumpSum).toBe(true);
        expect(result.isTaxable).toBe(false);
        expect(result.appliedReturnRate).toBe(4);
    });

    it('splits a provident balance into a target annuity and retained capital', () => {
        const result = projectCurrentPensionSource({
            id: 'provident-split',
            type: 'capital',
            amount: 0,
            startAge: 67,
            endAge: null,
            currentAsset: {
                kind: 'provident',
                balance: 100_000,
                coefficient: 240,
                targetAnnuity: 250
            }
        }, 67, 67, 0);

        expect(result.projectedBalance).toBe(100_000);
        expect(result.providentAnnuityAmount).toBe(250);
        expect(result.providentAnnuityCapitalUsed).toBe(60_000);
        expect(result.providentAnnuityCoefficient).toBe(240);
        expect(result.amount).toBe(40_000);
        expect(result.isLumpSum).toBe(true);
    });

    it('caps a provident target annuity when it needs more than the projected balance', () => {
        const result = projectCurrentPensionSource({
            id: 'provident-capped',
            type: 'capital',
            amount: 0,
            startAge: 67,
            endAge: null,
            currentAsset: {
                kind: 'provident',
                balance: 30_000,
                coefficient: 240,
                targetAnnuity: 250
            }
        }, 67, 67, 0);

        expect(result.providentAnnuityAmount).toBe(125);
        expect(result.providentAnnuityCapitalUsed).toBe(30_000);
        expect(result.amount).toBe(0);
    });
});

describe('provident target annuity income', () => {
    const providentSource = {
        id: 'provident-split',
        type: 'capital',
        name: 'Provident',
        amount: 40_000,
        startAge: 67,
        endAge: null,
        isLumpSum: true,
        isTaxable: false,
        enabled: true,
        currentAsset: { kind: 'provident' },
        providentAnnuityAmount: 250
    };

    it('counts the planned annuity but not the retained lump sum as age income', () => {
        const income = calculateIncomeAtAge([providentSource], 67);

        expect(income.totalGross).toBe(250);
        expect(income.sources.map(source => source.id)).toContain('provident-split_provident_annuity');
        expect(income.sources.map(source => source.id)).not.toContain('provident-split');
    });

    it('keeps the retained provident capital in the pension summary', () => {
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [providentSource],
            retirementStartAge: 67,
            retirementEndAge: 67,
            capital: 0,
            monthlyExpenses: 0,
            capitalReturnRate: 0
        });

        expect(summary.milestones[0].income.totalGross).toBe(250);
        expect(summary.milestones[0].accumulatedCapital).toBe(40_000);
    });
});

describe('calculateRetirementIncomeSummary calculated sources', () => {
    it('includes a calculated pension source in income by age immediately', () => {
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [{
                id: 'calculated-pension',
                type: 'pension',
                name: 'Calculated Pension',
                amount: 1_500,
                startAge: '67',
                endAge: 87,
                isTaxable: true,
                enabled: true,
                calculated: true
            }],
            retirementStartAge: 50,
            retirementEndAge: 67,
            capital: 0,
            monthlyExpenses: 5_000,
            capitalReturnRate: 0
        });

        expect(summary.milestones[0].age).toBe(67);
        expect(summary.milestones[0].income.totalGross).toBe(1_500);
        expect(summary.milestones[0].income.sources.map(source => source.id)).toContain('calculated-pension');
        expect(summary.milestones.filter(milestone => milestone.age === 67)).toHaveLength(1);
    });

    it('respects national insurance source start and end ages', () => {
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [{
                id: 'ni-window',
                type: 'nationalInsurance',
                name: 'NI',
                amount: 2_000,
                startAge: 70,
                endAge: 72,
                isTaxable: false,
                enabled: true
            }],
            retirementStartAge: 67,
            retirementEndAge: 67,
            capital: 0,
            monthlyExpenses: 5_000,
            capitalReturnRate: 0,
            parameters: { familyStatus: 'single', ignoreIncomeTest: true }
        });

        expect(summary.milestones.find(milestone => milestone.age === 67).income.sources).toEqual([]);
        expect(summary.milestones.find(milestone => milestone.age === 70).income.sources.map(source => source.id)).toContain('ni-window');
        expect(summary.milestones.find(milestone => milestone.age === 72).income.sources).toEqual([]);
    });
});

describe('Israeli pension tax accuracy & Section B projection upgrades', () => {
    it('does not apply Pshur 57.5% exemption before official retirement age and applies credit points', () => {
        const early = calculatePensionTax(12_000, 0, null, 53, 67);
        const official = calculatePensionTax(12_000, 0, null, 67, 67);

        expect(early.isPensionAge).toBe(false);
        expect(early.exemptionAmount).toBe(0);
        expect(early.creditPointsDiscount).toBeGreaterThan(0);
        expect(early.taxMonthly).toBeLessThan(early.grossTaxMonthly);

        expect(official.isPensionAge).toBe(true);
        expect(official.exemptionAmount).toBeGreaterThan(0);
        expect(official.taxMonthly).toBeLessThan(early.taxMonthly);
    });

    it('reduces capital gains tax proportionally with taxExemptSavings (Keren Hishtalmut)', () => {
        const baseInputs = {
            currentAge: 45,
            retirementStartAge: 55,
            retirementEndAge: 75,
            currentSavings: 1_000_000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 10_000,
            annualReturnRate: 6,
            taxRate: 25,
            inflationRate: 0,
        };
        const fullyTaxable = calculateRetirementProjection({ ...baseInputs, taxExemptSavings: 0 });
        const halfExempt = calculateRetirementProjection({ ...baseInputs, taxExemptSavings: 500_000 });
        const fullyExempt = calculateRetirementProjection({ ...baseInputs, taxExemptSavings: 1_000_000 });

        expect(fullyExempt.totalTaxPaid).toBe(0);
        expect(halfExempt.totalTaxPaid).toBeLessThan(fullyTaxable.totalTaxPaid);
        expect(halfExempt.balanceAtEnd).toBeGreaterThan(fullyTaxable.balanceAtEnd);
    });

    it('integrates net pension & NI into main projection from their start age', () => {
        const baseInputs = {
            currentAge: 50,
            retirementStartAge: 60,
            retirementEndAge: 80,
            currentSavings: 2_000_000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 15_000,
            annualReturnRate: 5,
            taxRate: 25,
            inflationRate: 0,
            pensionOfficialRetirementAge: 67,
            pensionIncomeSources: [
                { id: 'p1', type: 'pension', name: 'פנסיה', amount: 8_000, startAge: 67, endAge: null, isTaxable: true, enabled: true },
                { id: 'ni', type: 'nationalInsurance', name: 'ביטוח לאומי', amount: 2_700, startAge: 67, endAge: null, isTaxable: false, enabled: true, autoCalculated: false },
            ],
        };
        const withoutPension = calculateRetirementProjection({ ...baseInputs, pensionIncomeSources: [] });
        const withPension = calculateRetirementProjection(baseInputs);

        expect(withPension.balanceAtEnd).toBeGreaterThan(withoutPension.balanceAtEnd);
        expect(withPension.requiredCapitalAtRetirement).toBeLessThan(withoutPension.requiredCapitalAtRetirement);
    });

    it('keeps NI deferral bonus fixed at claim startAge (no phantom aging bonus) and applies 60% income-test taper', () => {
        const at67 = calculateNationalInsurance(67, 35, { niStartAge: 67 }, 'single', 0);
        const at72Claimed67 = calculateNationalInsurance(72, 35, { niStartAge: 67 }, 'single', 0);
        const at72Claimed70 = calculateNationalInsurance(72, 35, { niStartAge: 70, niQualifiedDeferralYears: 3 }, 'single', 0);

        expect(at67.deferralBonusPercent).toBe(0);
        expect(at72Claimed67.deferralBonusPercent).toBe(0);
        expect(at72Claimed67.totalMonthly).toBe(at67.totalMonthly);
        expect(at72Claimed70.deferralBonusPercent).toBe(15);
        expect(at72Claimed70.totalMonthly).toBeGreaterThan(at67.totalMonthly);
        expect(calculateNationalInsurance(70, 35, { niStartAge: 70 }, 'single').deferralBonusPercent).toBe(0);
        expect(calculateNationalInsurance(70, 35, { niStartAge: 70, niQualifiedDeferralYears: 2 }, 'single').deferralBonusPercent).toBe(10);

        // Gradual 60% income test taper between workEarningsLimit (10,113) and single threshold (14,402)
        const tapered = calculateNationalInsurance(68, 35, { niStartAge: 67 }, 'single', 11_113);
        expect(tapered.incomeTest.applied).toBe(true);
        expect(tapered.incomeTest.reductionAmount).toBe(600);
        expect(tapered.totalMonthly).toBe(at67.totalMonthly - 600);
    });

    it('pays net NI from the exact eligible month and accepts an explicit zero health deduction', () => {
        const startAge = 62 + 4 / 12;
        const source = { type: 'nationalInsurance', startAge, autoCalculated: true };
        const inputs = {
            retirementStartAge: 62, pensionOfficialRetirementAge: startAge, contributionYears: 35,
            pensionIncomeSources: [source],
        };
        const estimate = buildProjectedPensionSchedule(inputs, 2026, 1, 0, 12);
        expect([...estimate.byMonth.slice(1, 5)]).toEqual([0, 0, 0, 0]);
        expect([...estimate.byMonth.slice(5)]).toEqual(Array(8).fill(2520));
        const exempt = buildProjectedPensionSchedule({
            ...inputs, pensionIncomeSources: [{ ...source, niHealthInsuranceDeduction: 0 }],
        }, 2026, 1, 0, 12);
        expect(exempt.byMonth[5]).toBe(2757);
    });

    it('pays the pension in account shekels in the nominal model and in today\'s money in the real model', () => {
        const common = {
            currentAge: 45,
            retirementStartAge: 60,
            retirementEndAge: 75,
            pensionOfficialRetirementAge: 67,
            pensionInterestRate: 6,
            pensionIncomeSources: [
                {
                    id: 'p-asset',
                    type: 'pension',
                    name: 'קרן פנסיה',
                    amount: 0,
                    startAge: 67,
                    endAge: null,
                    isTaxable: true,
                    enabled: true,
                    currentAsset: { kind: 'pension', balance: 1_000_000, coefficient: 200 }
                }
            ]
        };
        const noInf = buildProjectedPensionSchedule({ ...common, inflationRate: 0 }, 2026, 1, 180, 180);
        const nominal = buildProjectedPensionSchedule({ ...common, inflationRate: 3 }, 2026, 1, 180, 180);
        const real = buildProjectedPensionSchedule({ ...common, inflationRate: 3, inflationModel: 'real' }, 2026, 1, 180, 180);

        // First pension month (age 67): the same shekels with or without inflation; then it rises with the CPI
        expect(nominal.byMonth[85]).toBeCloseTo(noInf.byMonth[85], -1);
        expect(nominal.byMonth[97]).toBeGreaterThan(nominal.byMonth[85] * 1.015);
        // In today's money the same pension is substantially lower
        expect(real.byMonth[90]).toBeGreaterThan(0);
        expect(real.byMonth[90]).toBeLessThan(noInf.byMonth[90] * 0.7);
    });

    it('reduces taxExemptSavings proportionally on ONE_TIME_EXPENSE during accumulation', () => {
        const nowYear = new Date().getFullYear();
        const res = calculateRetirementProjection({
            currentAge: 45,
            retirementStartAge: 55,
            retirementEndAge: 70,
            currentSavings: 500_000,
            taxExemptSavings: 250_000, // 50%
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 5_000,
            annualReturnRate: 0,
            taxRate: 25,
            inflationRate: 0,
            lifeEvents: [{
                id: 'exp1',
                type: 'oneTimeExpense',
                amount: 250_000,
                startDate: { year: nowYear + 1, month: 6 },
                enabled: true,
            }],
        });
        expect(res.taxExemptRatio).toBeCloseTo(0.5, 2);
    });

    it('goalSeek can find a target even when yearlyIncomeOverrides covers all retirement years', () => {
        const nowYear = new Date().getFullYear();
        const overrides = {};
        for (let y = nowYear; y <= nowYear + 20; y++) overrides[y] = 5_000;
        const result = findMonthlyWithdrawalForTargetEndBalance({
            currentAge: 55,
            retirementStartAge: 60,
            retirementEndAge: 65,
            currentSavings: 5_000_000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 5_000,
            annualReturnRate: 5,
            taxRate: 25,
            inflationRate: 0,
            yearlyIncomeOverrides: overrides,
        }, 1_000_000);
        expect(result).toBeGreaterThan(5000);
    });

    it('VPW strategy depletes cleanly to end age without falsely tripping ranOutAtAge (non-bucket & bucket)', () => {
        const base = {
            currentAge: 50,
            retirementStartAge: 60,
            retirementEndAge: 70,
            currentSavings: 1_000_000,
            monthlyContribution: 5_000,
            monthlyNetIncomeDesired: 10_000,
            annualReturnRate: 6,
            taxRate: 25,
            inflationRate: 0,
            withdrawalStrategy: 'vpw',
        };
        const nonBucket = calculateRetirementProjection(base);
        expect(nonBucket.ranOutAtAge).toBeNull();
        expect(nonBucket.balanceAtEnd).toBeCloseTo(0, 0);

        const bucket = calculateRetirementProjection({
            ...base,
            enableBuckets: true,
            bucketSafeRate: 4,
            bucketSurplusRate: 6,
            bucketSafeAmount: 500_000,
        });
        expect(bucket.ranOutAtAge).toBeNull();
        expect(bucket.balanceAtEnd).toBeCloseTo(0, 0);
    });

    it('buildProjectedPensionSchedule applies NI work-income test at ages 67-69 unless ignoreIncomeTest is true', () => {
        const base = {
            currentAge: 65,
            retirementStartAge: 67,
            retirementEndAge: 72,
            pensionOfficialRetirementAge: 67,
            pensionInterestRate: 0,
            inflationRate: 0,
            contributionYears: 35,
            familyStatus: 'single',
            pensionIncomeSources: [
                {
                    id: 'ni-1',
                    type: 'nationalInsurance',
                    name: 'ביטוח לאומי',
                    amount: 0,
                    startAge: 67,
                    endAge: null,
                    isTaxable: false,
                    autoCalculated: true,
                    enabled: true,
                },
                {
                    id: 'work-1',
                    type: 'work',
                    name: 'עבודה חלקית',
                    amount: 18_000, // well above single NI work-income threshold
                    startAge: 67,
                    endAge: 70,
                    isTaxable: true,
                    enabled: true,
                },
            ],
        };
        // At age 68 (month 13 into retirement), NI should be reduced to 0 by income test by default
        const withIncomeTest = buildProjectedPensionSchedule(base, 2026, 1, 24, 60);
        const ignoringIncomeTest = buildProjectedPensionSchedule(
            { ...base, fiscalParameters: { ignoreIncomeTest: true } },
            2026, 1, 24, 60
        );
        expect(withIncomeTest.byMonth[13]).toBeLessThan(ignoringIncomeTest.byMonth[13] - 1_500);
    });

    it('bucket requiredCapitalAtRetirement includes post-retirement ONE_TIME_EXPENSE and clamps extreme negative rates', () => {
        const now = new Date();
        const retirementYear = now.getFullYear() + 5;
        const base = {
            currentAge: 55,
            retirementStartAge: 60,
            retirementEndAge: 70,
            currentSavings: 3_000_000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 10_000,
            annualReturnRate: 5,
            taxRate: 25,
            inflationRate: 0,
            enableBuckets: true,
            bucketSafeRate: 4,
            bucketSurplusRate: 6,
            bucketSafeAmount: 800_000,
        };
        const withoutExp = calculateRetirementProjection(base);
        const withExp = calculateRetirementProjection({
            ...base,
            lifeEvents: [{
                id: 'post-exp',
                type: 'oneTimeExpense',
                amount: 300_000,
                startDate: { year: retirementYear + 2, month: 6 },
                enabled: true,
            }],
        });
        expect(withExp.requiredCapitalAtRetirement).toBeGreaterThan(withoutExp.requiredCapitalAtRetirement + 200_000);

        const extremeRate = calculateRetirementProjection({
            ...base,
            bucketSafeRate: -100,
            bucketSurplusRate: -100,
        });
        expect(Number.isFinite(extremeRate.balanceAtEnd)).toBe(true);
        expect(Number.isFinite(extremeRate.requiredCapitalAtRetirement)).toBe(true);
    });

    it('analyzeMaslekaFeeDrag quantifies capital and annuity savings for high-fee products only', () => {
        const res = analyzeMaslekaFeeDrag([
            {
                id: 'p1',
                productName: 'ביטוח מנהלים יקר',
                company: 'כלל',
                categoryKey: 'insuranceCompanies',
                currentBalance: 500_000,
                monthlyDeposits: 2_000,
                feesFromBalance: 1.0,
                feesFromDeposits: 4.0,
                impliedNoDepositRate: 4.0,
                projectedNoContribBalance: 900_000,
                projectedNoContribAnnuity: 4_500,
            },
            {
                id: 'p2',
                productName: 'פנסיה זולה',
                company: 'מגדל',
                categoryKey: 'newPensionFunds',
                currentBalance: 500_000,
                monthlyDeposits: 2_000,
                feesFromBalance: 0.15,
                feesFromDeposits: 1.0,
                impliedNoDepositRate: 5.0,
            },
        ], { targetBalanceFee: 0.2, targetDepositFee: 1.0, yearsToRetirement: 15 });

        expect(res.highFeeCount).toBe(1);
        expect(res.totalCapitalSaved).toBeGreaterThan(100_000);
        expect(res.totalMonthlyAnnuityGain).toBeGreaterThan(500);
        // Cheap product (0.15% <= 0.2% target) must have 0 savings (never penalized)
        const cheap = res.products.find(p => p.id === 'p2');
        expect(cheap.capitalSaved).toBe(0);
    });

    it('calculateForm161dOptimization models 180-month basket, 1.35x severance offset, and commutation tradeoff', () => {
        const fullPension = calculateForm161dOptimization({
            monthlyGrossPension: 15_000,
            pastExemptSeverance: 0,
            commutationAmount: 0,
            yearsInRetirement: 23,
        });
        expect(fullPension.totalBasket).toBe(5422 * 180);
        expect(fullPension.chosenMonthlyExemption).toBe(5422);
        expect(fullPension.monthlyTaxSaving).toBeGreaterThan(1_000);

        const withSeveranceAndComm = calculateForm161dOptimization({
            monthlyGrossPension: 15_000,
            pastExemptSeverance: 100_000, // 135,000 basket reduction
            commutationAmount: 300_000,
            yearsInRetirement: 23,
        });
        expect(withSeveranceAndComm.severanceImpact).toBe(135_000);
        expect(withSeveranceAndComm.remainingBasket).toBe(fullPension.totalBasket - 135_000 - 300_000);
        expect(withSeveranceAndComm.chosenMonthlyExemption).toBeLessThan(fullPension.chosenMonthlyExemption);
        expect(withSeveranceAndComm.lumpSumTaxSavedToday).toBeGreaterThan(50_000);
        expect(withSeveranceAndComm.breakEvenYears).toBeGreaterThan(0);
    });

    it('Section 9A pension exemption applies full monthly cap up to qualifiedPension (H1)', () => {
        // Retiree age 67 with ₪6,000 pension + ₪6,000 other taxable income:
        // Exemption must be min(6000, 5422) = 5422 (NOT 6000 * 0.575 = 3450)
        const tax = calculatePensionTax(6000, 6000, null, 67, 67);
        expect(tax.exemptionAmount).toBe(5422);
        expect(tax.taxableMonthly).toBe(6000 - 5422 + 6000);
    });

    it('Bituach Leumi seniority uses post-2019 Amendment 200 (from year 1, max 50% at 25 yrs) and caps deferral at age 70 (H2, H3)', () => {
        const at25Years = calculateNationalInsurance(67, 25, { officialRetirementAge: 67 }, 'single');
        expect(at25Years.seniorityBonusPercent).toBe(50);

        const at10Years = calculateNationalInsurance(67, 10, { officialRetirementAge: 67 }, 'single');
        expect(at10Years.seniorityBonusPercent).toBe(20);

        // Male deferring to 72: deferral bonus legally caps at age 70 (3 years = 15%, NOT 5 years = 25%)
        const deferTo72 = calculateNationalInsurance(72, 35, { officialRetirementAge: 67, niStartAge: 72, niQualifiedDeferralYears: 5 }, 'single');
        expect(deferTo72.deferralBonusPercent).toBe(15);

        // Omitting niStartAge must default to eligibilityAge (0% deferral), NOT current age
        const omittedStart = calculateNationalInsurance(72, 35, { officialRetirementAge: 67 }, 'single');
        expect(omittedStart.deferralBonusPercent).toBe(0);
    });

    it('clamps Form 161d commutation to legal remaining basket after 1.35x past severance (H7)', () => {
        // Total basket = 5422 * 180 = 975,960. Past severance 500,000 * 1.35 = 675,000 -> max commutation = 300,960
        const params = {
            officialRetirementAge: 67,
            form161d: {
                pastExemptSeverance: 500_000,
                commutationAmount: 600_000, // exceeds legal cap
                commutationSource: 'pension',
            },
        };
        const sources = [{ id: 'p1', type: 'pension', amount: 10_000, startAge: 67, isTaxable: true, enabled: true }];
        const at67 = calculateIncomeAtAge(sources, 67, params);
        // Annuity reduction must be 300,960 / 200 = 1504.8 (NOT 600,000 / 200 = 3000)
        expect(at67.qualifiedPension).toBeCloseTo(10_000 - 300_960 / 200, 1);

        const summary = calculateRetirementIncomeSummary({
            incomeSources: sources,
            retirementStartAge: 67,
            retirementEndAge: 67,
            capital: 0,
            monthlyExpenses: 10_000,
            capitalReturnRate: 4,
            parameters: params,
        });
        const commLump = summary.milestones.find(m => m.age === 67)?.capitalBreakdown?.find(i => i.id === 'form161d_commutation');
        expect(commLump?.amount).toBe(300_960);
    });

    it('adds age 70 milestone when work income spans across age 70 so NI restores after income test expires', () => {
        const sources = [
            { id: 'ni', type: 'nationalInsurance', amount: 2757, startAge: 67, endAge: null, isTaxable: false, enabled: true, autoCalculated: true },
            { id: 'work', type: 'work', amount: 20000, startAge: 67, endAge: 75, isTaxable: true, enabled: true },
        ];
        const summary = calculateRetirementIncomeSummary({
            incomeSources: sources,
            retirementStartAge: 67,
            retirementEndAge: 67,
            capital: 0,
            monthlyExpenses: 10_000,
            capitalReturnRate: 4,
            parameters: { officialRetirementAge: 67, familyStatus: 'single' },
        });
        const m67 = summary.milestones.find(m => m.age === 67);
        const m70 = summary.milestones.find(m => m.age === 70);
        expect(m67).toBeDefined();
        expect(m70).toBeDefined();
        // At 67 work income 20k exceeds single NI threshold → NI is 0
        expect(m67.income.niDetails?.totalMonthly).toBe(0);
        // At 70 income test expires → full NI pension kicks in
        expect(m70.income.niDetails?.totalMonthly).toBeGreaterThan(2000);
    });

    it('calculateCapitalDuration accounts for deferred capital gains tax when capitalGainsTaxRate > 0', () => {
        const preTax = calculateCapitalDuration(1_000_000, 6_000, 5, 0);
        const withTax = calculateCapitalDuration(1_000_000, 6_000, 5, 25, 0.5);
        expect(withTax.yearsUntilDepletion).toBeLessThan(preTax.yearsUntilDepletion);
        expect(withTax.yearsUntilDepletion).toBeGreaterThan(10);
    });
});
