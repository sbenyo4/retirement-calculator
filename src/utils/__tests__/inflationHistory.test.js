import { describe, it, expect } from 'vitest';
import {
    ISRAEL_CPI_DATA,
    ISRAEL_CPI_FIRST_YEAR,
    ISRAEL_CPI_LAST_YEAR,
    DEFAULT_ISRAEL_START_YEAR,
    analyzeHistoricalInflation,
    simulateInflationWave,
    runInflationSensitivity,
    getCpiSeries,
} from '../inflationHistory';

const SAMPLE_INPUTS = {
    currentAge: 53,
    retirementStartAge: 55,
    retirementEndAge: 67,
    currentSavings: 4_500_000,
    monthlyContribution: 15_000,
    monthlyNetIncomeDesired: 15_000,
    annualReturnRate: 6,
    inflationRate: 2,
    taxRate: 25,
    enableBuckets: true,
    bucketSafeRate: 3,
    bucketSurplusRate: 6,
    safeBucketPct: 25,
    withdrawalStrategy: 'fixed',
    inflationModel: 'nominal',
};

describe('inflationHistory', () => {
    it('contains continuous Israel CPI data from 1970 to 2024', () => {
        expect(ISRAEL_CPI_FIRST_YEAR).toBe(1970);
        expect(ISRAEL_CPI_LAST_YEAR).toBe(2024);
        expect(ISRAEL_CPI_DATA.length).toBe(2024 - 1970 + 1);
        for (let i = 1; i < ISRAEL_CPI_DATA.length; i++) {
            expect(ISRAEL_CPI_DATA[i].year).toBe(ISRAEL_CPI_DATA[i - 1].year + 1);
            expect(Number.isFinite(ISRAEL_CPI_DATA[i].cpi)).toBe(true);
        }
    });

    it('analyzes Israel CPI from default 2000 start year with realistic modern statistics', () => {
        const res = analyzeHistoricalInflation({
            country: 'IL',
            minStartYear: DEFAULT_ISRAEL_START_YEAR,
            horizonYears: 12,
            planInflationPct: 2.0,
        });
        expect(res).not.toBeNull();
        expect(res.firstYear).toBe(2000);
        expect(res.lastYear).toBe(2024);
        expect(res.hasHyperinflationWarning).toBe(false);
        expect(res.rollingWindows.length).toBe(2024 - 2000 - 12 + 2);
        expect(res.rollingStats.median).toBeGreaterThan(0.5);
        expect(res.rollingStats.median).toBeLessThan(3.5);
        expect(res.rollingStats.p25).toBeLessThanOrEqual(res.rollingStats.median);
        expect(res.rollingStats.median).toBeLessThanOrEqual(res.rollingStats.p75);
        expect(res.rollingStats.p75).toBeLessThanOrEqual(res.rollingStats.p90);
        expect(res.decades.map((d) => d.decade)).toEqual([2000, 2010, 2020]);
        expect(res.presets.length).toBe(5);
    });

    it('flags hyperinflation warning when Israel start year is before 1986', () => {
        const pre = analyzeHistoricalInflation({ country: 'IL', minStartYear: 1970, horizonYears: 10 });
        const post = analyzeHistoricalInflation({ country: 'IL', minStartYear: 1986, horizonYears: 10 });
        expect(pre.hasHyperinflationWarning).toBe(true);
        expect(post.hasHyperinflationWarning).toBe(false);
        expect(pre.annualStats.maxRow.year).toBe(1984);
    });

    it('analyzes US CPI from 1928 and merges extra fetched rows cleanly', () => {
        const res = analyzeHistoricalInflation({
            country: 'US',
            minStartYear: 1928,
            horizonYears: 15,
            extraByCountry: { il: [], us: [{ year: 2025, cpi: 2.6 }] },
        });
        expect(res.firstYear).toBe(1928);
        expect(res.lastYear).toBe(2025);
        expect(res.hasHyperinflationWarning).toBe(false);
        expect(res.decades.length).toBeGreaterThanOrEqual(10);

        const ilMerged = getCpiSeries('IL', { il: [{ year: 2025, cpi: 2.9 }], us: [] });
        expect(ilMerged[ilMerged.length - 1]).toEqual({ year: 2025, cpi: 2.9 });
    });

    it('simulates a temporary inflation wave and computes exact equivalent flat rate', () => {
        const wave = simulateInflationWave({
            baseRatePct: 2.0,
            waveRatePct: 6.0,
            waveYears: 3,
            horizonYears: 12,
        });
        // (1.06^3 * 1.02^9)^(1/12) - 1 ≈ 2.985% -> 3.0%
        expect(wave.equivalentFlatRatePct).toBeCloseTo(3.0, 1);
        expect(wave.deltaVsBasePct).toBeCloseTo(1.0, 1);
        expect(wave.purchasingPower100Wave).toBeLessThan(wave.purchasingPower100Base);
        expect(wave.extraErosionPct).toBeLessThan(0);
    });

    it('runs plan inflation sensitivity across deduplicated sorted rates', () => {
        const rows = runInflationSensitivity(SAMPLE_INPUTS, [0, 1.5, 2.0, 3.0]);
        expect(rows.length).toBe(4);
        expect(rows.map((r) => r.rate)).toEqual([0, 1.5, 2, 3]);
        expect(rows.find((r) => r.rate === 2)?.isCurrent).toBe(true);
        // Real purchasing power of end balance must decrease as inflation rises
        expect(rows[3].purchasingPower100).toBeLessThan(rows[0].purchasingPower100);
    });

    it('computes multi-horizon comparison and trailing periods accurately', () => {
        const res = analyzeHistoricalInflation({
            country: 'IL',
            minStartYear: 2000,
            horizonYears: 13,
            planHorizonYears: 13,
        });
        expect(res.horizonComparison.map((h) => h.horizon)).toEqual([5, 10, 13, 15, 20, 25]);
        expect(res.horizonComparison.find((h) => h.horizon === 13)?.isPlanHorizon).toBe(true);
        expect(res.trailingPeriods.map((t) => t.years)).toEqual([5, 10, 15, 25, 35]);
        expect(res.trailingPeriods[0].lastYear).toBe(2024);
        expect(res.trailingPeriods[0].firstYear).toBe(2020);
    });
});
