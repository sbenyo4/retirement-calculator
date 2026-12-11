import { describe, it, expect, vi } from 'vitest';
import {
    HISTORICAL_ANNUAL_DATA,
    HISTORICAL_FIRST_YEAR,
    HISTORICAL_LAST_YEAR,
    computeAnnualReturnsFromYahooChart,
    computeHistoricalEquivalentRate,
    getHistoricalBacktestWindow,
    mergeHistoricalData,
    parseFredCpiCsv,
    runHistoricalBacktest,
} from '../historicalBacktest';

const BASE_INPUTS = {
    currentAge: 45,
    retirementStartAge: 55,
    retirementEndAge: 75,
    currentSavings: 2_500_000,
    monthlyContribution: 8_000,
    monthlyNetIncomeDesired: 15_000,
    annualReturnRate: 7,
    inflationRate: 2.5,
    taxRate: 25,
    withdrawalStrategy: 'fixed',
    enableBuckets: false,
    lifeEvents: [],
};

describe('historicalBacktest', () => {
    it('requires a complete consecutive historical window from the selected minimum year', () => {
        expect(runHistoricalBacktest(BASE_INPUTS, { minStartYear: 2020 })).toBeNull();
        expect(runHistoricalBacktest({
            ...BASE_INPUTS, currentAge: 18, retirementStartAge: 65, retirementEndAge: 120,
        }, { scope: 'full' })).toBeNull();
        expect(runHistoricalBacktest(BASE_INPUTS, {
            minStartYear: 2024, extraRows: [{ year: 2044, sp500: 4, bond: 2, cpi: 2 }],
        })).toBeNull();
    });

    it('counts only calendar years with simulated months when the first month is in January', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date(2026, 11, 1));
            const window = getHistoricalBacktestWindow({
                ...BASE_INPUTS, currentAge: 60, retirementStartAge: 60, retirementEndAge: 61,
            });
            expect(window.windowStartCalendarYear).toBe(2027);
            expect(window.windowLengthYears).toBe(1);
            expect(window.lastStartYear).toBe(2024);
        } finally {
            vi.useRealTimers();
        }
    });
    it('contains continuous annual data from 1928 through 2024', () => {
        expect(HISTORICAL_FIRST_YEAR).toBe(1928);
        expect(HISTORICAL_LAST_YEAR).toBe(2024);
        expect(HISTORICAL_ANNUAL_DATA).toHaveLength(97);
        for (let i = 1; i < HISTORICAL_ANNUAL_DATA.length; i++) {
            expect(HISTORICAL_ANNUAL_DATA[i].year).toBe(HISTORICAL_ANNUAL_DATA[i - 1].year + 1);
        }
    });

    it('preserves exact historical real return when converting to equivalent nominal rate', () => {
        // 1979 stagflation: S&P +18.52%, CPI +13.29% -> real return ≈ +4.616%
        const y1979 = HISTORICAL_ANNUAL_DATA.find((d) => d.year === 1979);
        const equiv = computeHistoricalEquivalentRate(y1979, 1.0, 2.5);
        const recoveredReal = ((1 + equiv / 100) / (1 + 2.5 / 100) - 1) * 100;
        const actualReal = ((1 + y1979.sp500 / 100) / (1 + y1979.cpi / 100) - 1) * 100;
        expect(recoveredReal).toBeCloseTo(actualReal, 1);
    });

    it('runs rolling historical cohorts and computes consistent stats and percentile fan', () => {
        const res = runHistoricalBacktest(BASE_INPUTS, { equityWeight: 0.8, scope: 'decumulation' });
        expect(res).not.toBeNull();
        expect(res.totalCohorts).toBeGreaterThan(50);
        expect(res.survivedCount + res.failedCount).toBe(res.totalCohorts);
        expect(res.successRate).toBeGreaterThanOrEqual(0);
        expect(res.successRate).toBeLessThanOrEqual(100);
        expect(res.p10EndBalance).toBeLessThanOrEqual(res.medianEndBalance);
        expect(res.medianEndBalance).toBeLessThanOrEqual(res.p90EndBalance);
        expect(res.worstCohort.endBalance).toBeLessThanOrEqual(res.bestCohort.endBalance);
        expect(res.series.ages.length).toBeGreaterThan(10);
        expect(res.series.p50.length).toBe(res.series.ages.length);
        expect(res.notableEras.some((e) => e.year === 1966)).toBe(true);
    });

    it('shows lower historical success rate under aggressive withdrawal stress', () => {
        const safe = runHistoricalBacktest({ ...BASE_INPUTS, monthlyNetIncomeDesired: 10_000 }, { equityWeight: 0.8 });
        const aggressive = runHistoricalBacktest({ ...BASE_INPUTS, monthlyNetIncomeDesired: 32_000 }, { equityWeight: 0.8 });
        expect(safe.successRate).toBeGreaterThan(aggressive.successRate);
        expect(aggressive.failedCount).toBeGreaterThan(0);
    });

    it('works with buckets enabled and full-timeline scope', () => {
        const bucketInputs = {
            ...BASE_INPUTS,
            enableBuckets: true,
            bucketSafeRate: 3.5,
            bucketSurplusRate: 7.5,
            bucketSafeAmount: 600_000,
        };
        const res = runHistoricalBacktest(bucketInputs, { equityWeight: 0.6, scope: 'full' });
        expect(res).not.toBeNull();
        expect(res.totalCohorts).toBeGreaterThan(40);
        expect(res.scope).toBe('full');
    });

    it('deflates balances consistently in purchasingPower mode without changing survival rate', () => {
        const account = runHistoricalBacktest(BASE_INPUTS, { equityWeight: 0.8, purchasingPower: false });
        const today = runHistoricalBacktest(BASE_INPUTS, { equityWeight: 0.8, purchasingPower: true });
        expect(today.valueView).toBe('today');
        expect(today.successRate).toBe(account.successRate);
        expect(today.medianEndBalance).toBeLessThan(account.medianEndBalance);
        expect(today.baseEndBalance).toBeLessThan(account.baseEndBalance);
    });

    it('merges extra completed years and extends cohort range', () => {
        const merged = mergeHistoricalData([
            { year: 2025, sp500: 12.5, bond: 4.1, cpi: 2.6 },
            { year: 2024, sp500: 99, bond: 99, cpi: 99 }, // existing year must not be overwritten
        ]);
        expect(merged).toHaveLength(HISTORICAL_ANNUAL_DATA.length + 1);
        expect(merged.at(-1)).toEqual({ year: 2025, sp500: 12.5, bond: 4.1, cpi: 2.6 });

        const baseRes = runHistoricalBacktest(BASE_INPUTS, { equityWeight: 0.8 });
        const extRes = runHistoricalBacktest(BASE_INPUTS, {
            equityWeight: 0.8,
            extraRows: [{ year: 2025, sp500: 12.5, bond: 4.1, cpi: 2.6 }],
        });
        expect(extRes.dataLastYear).toBe(2025);
        expect(extRes.totalCohorts).toBe(baseRes.totalCohorts + 1);
    });

    it('computes annual returns from Yahoo chart JSON and FRED CPI CSV', () => {
        const dec2024 = Date.UTC(2024, 11, 1) / 1000;
        const dec2025 = Date.UTC(2025, 11, 1) / 1000;
        const chartJson = {
            chart: {
                result: [{
                    timestamp: [dec2024, dec2025],
                    indicators: { adjclose: [{ adjclose: [100, 115] }] },
                }],
            },
        };
        const returns = computeAnnualReturnsFromYahooChart(chartJson);
        expect(returns.get(2025)).toBeCloseTo(15, 5);

        const cpi = parseFredCpiCsv('DATE,CPIAUCSL\n2024-12-01,310.0\n2025-12-01,319.3\n');
        expect(cpi.get(2025)).toBeCloseTo(3.0, 2);
    });

    it('filters cohorts starting from minStartYear', () => {
        const all = runHistoricalBacktest(BASE_INPUTS, { equityWeight: 0.8 });
        const from1980 = runHistoricalBacktest(BASE_INPUTS, { equityWeight: 0.8, minStartYear: 1980 });
        expect(from1980.firstStartYear).toBe(1980);
        expect(from1980.totalCohorts).toBeLessThan(all.totalCohorts);
        expect(from1980.cohorts.every((c) => c.startYear >= 1980)).toBe(true);
    });
});
