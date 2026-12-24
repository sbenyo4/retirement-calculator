import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from './calculator';
import { estimateInitialRealGainFromHistory } from './profileUtils';

describe('Tax Calculation Realism', () => {
    const baseInputs = {
        currentAge: 40,
        retirementStartAge: 60,
        retirementEndAge: 85,
        currentSavings: 500000,
        monthlyContribution: 5000,
        monthlyNetIncomeDesired: 10000,
        annualReturnRate: 6,
        taxRate: 25,
        withdrawalStrategy: 'fixed'
    };

    it('buckets with same rates as non-buckets should produce similar results', () => {
        // Without buckets
        const noBucketsResult = calculateRetirementProjection({
            ...baseInputs,
            enableBuckets: false
        });

        // With buckets - same rates everywhere
        const bucketsResult = calculateRetirementProjection({
            ...baseInputs,
            enableBuckets: true,
            bucketSafeRate: 6,
            bucketSurplusRate: 6
        });

        // Balance at retirement should be identical
        expect(bucketsResult.balanceAtRetirement).toBeCloseTo(noBucketsResult.balanceAtRetirement, 0);

        // Balance at end should be very similar (within 5%)
        const diff = Math.abs(bucketsResult.balanceAtEnd - noBucketsResult.balanceAtEnd);
        const diffPercent = noBucketsResult.balanceAtEnd > 0
            ? (diff / noBucketsResult.balanceAtEnd) * 100
            : 0;

        console.log('No buckets balance at end:', noBucketsResult.balanceAtEnd);
        console.log('Buckets balance at end:', bucketsResult.balanceAtEnd);
        console.log('Difference:', diffPercent.toFixed(2) + '%');

        expect(diffPercent).toBeLessThan(5);
    });

    it('tax is calculated only on profit portion of withdrawals', () => {
        // With 0% tax, results should be better than with tax
        const noTaxResult = calculateRetirementProjection({
            ...baseInputs,
            taxRate: 0
        });

        const withTaxResult = calculateRetirementProjection({
            ...baseInputs,
            taxRate: 25
        });

        // With tax, balance should be lower (tax reduces effective withdrawal power)
        expect(withTaxResult.balanceAtEnd).toBeLessThan(noTaxResult.balanceAtEnd);
    });

    describe('interest_only withdrawal strategy', () => {
        const interestOnlyInputs = {
            ...baseInputs,
            withdrawalStrategy: 'interestOnly',
            // One-year accumulation so principal ≈ currentSavings (known cost basis)
            currentAge: 59,
            retirementStartAge: 60,
            monthlyContribution: 0,
        };

        it('portfolio balance should remain flat (gross withdrawal = interest earned)', () => {
            // With all-principal portfolio (profit ratio ~0), tax is ~0, and gross ≈ net ≈ interest.
            // Balance should hold steady each year.
            const result = calculateRetirementProjection({
                ...interestOnlyInputs,
                currentSavings: 1000000,
                annualReturnRate: 6,
                taxRate: 0, // zero tax: gross=net=interest, balance strictly flat
            });

            const startBalance = result.balanceAtRetirement;
            const endBalance = result.balanceAtEnd;
            // Allow <1% drift from floating-point only
            const drift = Math.abs(endBalance - startBalance) / startBalance;
            expect(drift).toBeLessThan(0.01);
        });

        it('with tax > 0, balance still stays approximately flat (gross = interest, tax paid from withdrawal)', () => {
            // profit ratio will grow over time, but each month grossWithdrawal = effectiveInterest
            // so the principal portion is preserved; balance drifts only from the profit ratio changing
            const result = calculateRetirementProjection({
                ...interestOnlyInputs,
                currentSavings: 1000000,
                annualReturnRate: 6,
                taxRate: 25,
            });

            const startBalance = result.balanceAtRetirement;
            const endBalance = result.balanceAtEnd;
            // Balance should stay within 3% of start (slight drift as profit ratio changes)
            const drift = Math.abs(endBalance - startBalance) / startBalance;
            expect(drift).toBeLessThan(0.03);
        });

        it('net withdrawal should be less than gross interest when tax > 0', () => {
            const withTax = calculateRetirementProjection({
                ...interestOnlyInputs,
                currentSavings: 1000000,
                annualReturnRate: 6,
                taxRate: 25,
            });

            const noTax = calculateRetirementProjection({
                ...interestOnlyInputs,
                currentSavings: 1000000,
                annualReturnRate: 6,
                taxRate: 0,
            });

            // With tax, user receives less net per month (tax is deducted from interest income)
            expect(withTax.averageNetWithdrawal).toBeLessThan(noTax.averageNetWithdrawal);
        });
    });

    it('higher returns should result in higher ending balance when not running out', () => {
        const lowReturnResult = calculateRetirementProjection({
            ...baseInputs,
            annualReturnRate: 4
        });

        const highReturnResult = calculateRetirementProjection({
            ...baseInputs,
            annualReturnRate: 8
        });

        // Higher return should mean higher ending balance
        expect(highReturnResult.balanceAtEnd).toBeGreaterThan(lowReturnResult.balanceAtEnd);
    });

    it('accounts for unrealized gains at retirement in requiredCapitalAtRetirement and maxSustainableNetWithdrawal (C7)', () => {
        const res = calculateRetirementProjection({
            currentAge: 30,
            retirementStartAge: 60,
            retirementEndAge: 90,
            currentSavings: 247500,
            monthlyContribution: 0,
            annualReturnRate: 7,
            inflationRate: 0,
            taxRate: 25,
            monthlyNetIncomeDesired: 10000,
            enableBuckets: false,
        });
        // Portfolio with 86.86% unrealized gains runs out early -> must report deficit, NOT surplus
        expect(res.ranOutAtAge).not.toBeNull();
        expect(res.surplus).toBeLessThan(0);
        expect(res.maxSustainableNetWithdrawal).toBeLessThan(10000);
    });

    it('does not corrupt monthlyContribution when a recurring event ends in Month 0 (H5)', () => {
        const now = new Date();
        const startStr = `${now.getFullYear() - 1}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const endStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

        const withoutEvent = calculateRetirementProjection({
            ...baseInputs,
            currentAge: 40,
            retirementStartAge: 50,
            monthlyContribution: 5000,
            lifeEvents: [],
        });
        const withMonth0EndingEvent = calculateRetirementProjection({
            ...baseInputs,
            currentAge: 40,
            retirementStartAge: 50,
            monthlyContribution: 5000,
            lifeEvents: [{
                id: 'ending-now',
                type: 'incomeChange',
                monthlyChange: 3000,
                startDate: startStr,
                endDate: endStr,
                enabled: true,
            }],
        });

        expect(withMonth0EndingEvent.balanceAtRetirement).toBeCloseTo(withoutEvent.balanceAtRetirement, 2);
    });

    it('updates safeNominalPrincipal and avoids NaN on bucket ONE_TIME_EXPENSE (H6)', () => {
        const now = new Date();
        const futureYear = now.getFullYear() + 5;
        const res = calculateRetirementProjection({
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 85,
            currentSavings: 200000,
            monthlyContribution: 0,
            annualReturnRate: 5,
            inflationRate: 0,
            taxRate: 25,
            monthlyNetIncomeDesired: 10000,
            enableBuckets: true,
            bucketSafeRate: 3,
            bucketSurplusRate: 7,
            bucketSafeAmount: 50000,
            lifeEvents: [{
                id: 'late-expense',
                type: 'oneTimeExpense',
                amount: 50000,
                startDate: { year: futureYear, month: 6 },
                enabled: true,
            }],
        });
        expect(Number.isFinite(res.balanceAtEnd)).toBe(true);
        expect(Number.isNaN(res.totalTaxPaid)).toBe(false);
    });

    it('uses bucketSafeTaxRate (0%) instead of general taxRate for bucket perpetuity statistics (H11)', () => {
        const res = calculateRetirementProjection({
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 90,
            currentSavings: 5000000,
            monthlyContribution: 0,
            annualReturnRate: 7,
            inflationRate: 0,
            taxRate: 25,
            monthlyNetIncomeDesired: 10000,
            enableBuckets: true,
            bucketSafeRate: 4,
            bucketSafeTaxRate: 0,
            bucketSurplusRate: 7,
            bucketSafeAmount: 1000000,
        });
        // Weighted by bucket share (20% safe / 80% surplus); the safe share is untaxed (0%), surplus at 25%
        const netYield = 0.2 * (Math.pow(1.04, 1 / 12) - 1) * 1 + 0.8 * (Math.pow(1.07, 1 / 12) - 1) * 0.75;
        expect(res.requiredCapitalForPerpetuity).toBeCloseTo(10000 / netYield, 0);
    });

    it('accounts for pre-existing initialRealGain in proportional redemption gross-up', () => {
        // Exact savings-policy example: 1,000,000 balance, 300,000 real gain (30%), 25% tax -> 7.5% eff tax
        // For 15,000 net -> gross = 15,000 / (1 - 0.075) = 16,216.22
        const withGain = calculateRetirementProjection({
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 65,
            currentSavings: 1_000_000,
            initialRealGain: 300_000,
            monthlyContribution: 0,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 25,
            monthlyNetIncomeDesired: 15_000,
            withdrawalStrategy: 'fixed',
        });

        const withoutGain = calculateRetirementProjection({
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 65,
            currentSavings: 1_000_000,
            initialRealGain: 0,
            monthlyContribution: 0,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 25,
            monthlyNetIncomeDesired: 15_000,
            withdrawalStrategy: 'fixed',
        });

        expect(withGain.initialGrossWithdrawal).toBeCloseTo(15_000 / (1 - 0.30 * 0.25), 1);
        expect(withoutGain.initialGrossWithdrawal).toBeCloseTo(15_000, 1);
        expect(withGain.totalTaxPaid).toBeGreaterThan(0);
        expect(withoutGain.totalTaxPaid).toBeCloseTo(0, 1);
        expect(withGain.balanceAtEnd).toBeLessThan(withoutGain.balanceAtEnd);
    });

    it('estimates initialRealGain from profile history with contributions and CPI indexing', () => {
        const MS_PER_MONTH = 1000 * 60 * 60 * 24 * 30.4375;
        const t0 = Date.UTC(2024, 0, 1);
        const t1 = t0 + 12 * MS_PER_MONTH; // 12 months later
        const entries = [
            { createdAt: t0, data: { currentSavings: 1_000_000, monthlyContribution: 10_000 } },
            { createdAt: t1, data: { currentSavings: 1_320_000, monthlyContribution: 10_000 } },
        ];
        // Nominal growth = 1,320,000 - 1,000,000 - 120,000 = 200,000
        const zeroCpi = estimateInitialRealGainFromHistory(entries, 1_320_000, 0, t1);
        expect(zeroCpi.nominalGain).toBeCloseTo(200_000, -2);
        expect(zeroCpi.realGain).toBeCloseTo(200_000, -2);

        // With 3% CPI over 12 months, indexed principal is higher (~1,000,000*1.03 + 120,000*sqrt(1.03) ≈ 1,151,787)
        // so real gain is ~168,213 (strictly less than nominal gain)
        const withCpi = estimateInitialRealGainFromHistory(entries, 1_320_000, 3, t1);
        expect(withCpi.nominalGain).toBeCloseTo(200_000, -2);
        expect(withCpi.realGain).toBeLessThan(withCpi.nominalGain);
        expect(withCpi.realGain).toBeGreaterThan(165_000);
        expect(withCpi.realGain).toBeLessThan(172_000);
    });
});
