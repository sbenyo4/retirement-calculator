import { calculateRetirementProjection } from './calculator';
import { getProjectedYear } from './dateUtils';
import { isPlanFunded } from './calculators/helpers';
import { mergeHistoricalData, parseWorldBankCpiJson } from './historicalBacktest';

/**
 * Historical Israel annual CPI inflation (%) from 1970 to 2024.
 * Sources: Israel Central Bureau of Statistics (CBS) & World Bank (FP.CPI.TOTL.ZG).
 * Note: 1979-1985 reflects Israel's hyperinflation period prior to the 1985 Economic Stabilization Plan.
 */
const RAW_ISRAEL_CPI_ROWS = [
    [1970, 6.1], [1971, 12.0], [1972, 12.9], [1973, 20.0], [1974, 39.7],
    [1975, 39.3], [1976, 31.3], [1977, 34.6], [1978, 50.6], [1979, 78.3],
    [1980, 131.0], [1981, 116.8], [1982, 120.4], [1983, 145.6], [1984, 373.8],
    [1985, 304.6], [1986, 48.1], [1987, 19.9], [1988, 16.3], [1989, 20.2],
    [1990, 17.2], [1991, 19.0], [1992, 11.9], [1993, 10.9], [1994, 12.3],
    [1995, 10.0], [1996, 11.3], [1997, 9.0], [1998, 5.4], [1999, 5.2],
    [2000, 1.1], [2001, 1.1], [2002, 5.6], [2003, 0.7], [2004, -0.4],
    [2005, 1.3], [2006, 2.1], [2007, 0.5], [2008, 4.6], [2009, 3.3],
    [2010, 2.7], [2011, 3.5], [2012, 1.7], [2013, 1.5], [2014, 0.5],
    [2015, -0.6], [2016, -0.5], [2017, 0.2], [2018, 0.8], [2019, 0.8],
    [2020, -0.6], [2021, 1.5], [2022, 4.4], [2023, 4.2], [2024, 3.1],
];

export const ISRAEL_CPI_DATA = RAW_ISRAEL_CPI_ROWS.map(([year, cpi]) => ({ year, cpi }));
export const ISRAEL_CPI_FIRST_YEAR = ISRAEL_CPI_DATA[0].year;
export const ISRAEL_CPI_LAST_YEAR = ISRAEL_CPI_DATA[ISRAEL_CPI_DATA.length - 1].year;
export const DEFAULT_ISRAEL_START_YEAR = 2000;

export const BOI_TARGET_MIN = 1.0;
export const BOI_TARGET_MAX = 3.0;
export const BOI_TARGET_MID = 2.0;
export const HORIZON_PRESETS = [5, 10, 15, 20, 25, 30];
export const TRAILING_PERIOD_YEARS = [5, 10, 15, 25, 35];

export const INFLATION_START_YEAR_PRESETS = {
    IL: [
        { year: 2000, labelHe: '2000 (יעד בנק ישראל)', labelEn: '2000 (BOI Target Era)' },
        { year: 1995, labelHe: '1995', labelEn: '1995' },
        { year: 1990, labelHe: '1990', labelEn: '1990' },
        { year: 1986, labelHe: '1986 (אחרי הייצוב)', labelEn: '1986 (Post-Stabilization)' },
        { year: 1970, labelHe: '1970 (הכל, כולל היפר־אינפלציה)', labelEn: '1970 (All, incl. Hyperinflation)' },
    ],
    US: [
        { year: 2000, labelHe: '2000', labelEn: '2000' },
        { year: 1990, labelHe: '1990', labelEn: '1990' },
        { year: 1980, labelHe: '1980', labelEn: '1980' },
        { year: 1970, labelHe: '1970', labelEn: '1970' },
        { year: 1950, labelHe: '1950', labelEn: '1950' },
        { year: 1928, labelHe: '1928 (הכל)', labelEn: '1928 (All)' },
    ],
    COMPARE: [
        { year: 2000, labelHe: '2000 (יעד אינפלציה)', labelEn: '2000 (Target Era)' },
        { year: 1995, labelHe: '1995', labelEn: '1995' },
        { year: 1990, labelHe: '1990', labelEn: '1990' },
        { year: 1986, labelHe: '1986 (אחרי הייצוב)', labelEn: '1986 (Post-Stabilization)' },
        { year: 1970, labelHe: '1970 (הכל)', labelEn: '1970 (All)' },
    ],
};

const INFLATION_CACHE_KEY = 'rc_inflation_history_extra_v1';
const FETCH_TIMEOUT_MS = 10000;

function isValidCpiRow(row) {
    return (
        row &&
        Number.isInteger(row.year) &&
        row.year > ISRAEL_CPI_LAST_YEAR &&
        row.year <= new Date().getFullYear() &&
        Number.isFinite(row.cpi) &&
        row.cpi > -50 &&
        row.cpi < 1000
    );
}

export function loadCachedInflationState() {
    try {
        if (typeof localStorage === 'undefined') {
            return { il: [], us: [], lastCheckedAt: null };
        }
        const raw = localStorage.getItem(INFLATION_CACHE_KEY);
        if (!raw) return { il: [], us: [], lastCheckedAt: null };
        const parsed = JSON.parse(raw);
        return {
            il: Array.isArray(parsed?.il) ? parsed.il.filter(isValidCpiRow) : [],
            us: Array.isArray(parsed?.us) ? parsed.us.filter(isValidCpiRow) : [],
            lastCheckedAt: Number.isFinite(parsed?.lastCheckedAt) ? parsed.lastCheckedAt : null,
        };
    } catch {
        return { il: [], us: [], lastCheckedAt: null };
    }
}

function saveCachedInflationState(il, us, lastCheckedAt) {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(INFLATION_CACHE_KEY, JSON.stringify({
            il: (il || []).filter(isValidCpiRow),
            us: (us || []).filter(isValidCpiRow),
            lastCheckedAt: Number.isFinite(lastCheckedAt) ? lastCheckedAt : Date.now(),
        }));
    } catch { /* ignore storage quota errors */ }
}

async function fetchWorldBankCpi(countryCode, { signal }) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) throw new Error('aborted');
        signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const url = `https://api.worldbank.org/v2/country/${countryCode}/indicator/FP.CPI.TOTL.ZG?format=json&per_page=15`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        return parseWorldBankCpiJson(json);
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
    }
}

/**
 * Fetches newly completed annual CPI years for Israel (ISR) and US (USA)
 * directly from the World Bank open API (native CORS, no proxy needed).
 */
export async function fetchMissingInflationYears({ signal, nowYear = new Date().getFullYear(), force = false } = {}) {
    const cached = loadCachedInflationState();
    const lastCompletedYear = nowYear - 1;
    const ilMax = cached.il.reduce((m, r) => Math.max(m, r.year), ISRAEL_CPI_LAST_YEAR);
    const usMax = cached.us.reduce((m, r) => Math.max(m, r.year), ISRAEL_CPI_LAST_YEAR);

    if (!force && ilMax >= lastCompletedYear && usMax >= lastCompletedYear) {
        return { ...cached, updated: false, status: 'up-to-date' };
    }

    try {
        const [ilMap, usMap] = await Promise.all([
            fetchWorldBankCpi('ISR', { signal }).catch(() => new Map()),
            fetchWorldBankCpi('USA', { signal }).catch(() => new Map()),
        ]);

        const mergeCountry = (existing, fetchedMap) => {
            const byYear = new Map(existing.map((r) => [r.year, r]));
            let added = false;
            for (let y = ISRAEL_CPI_LAST_YEAR + 1; y <= lastCompletedYear; y++) {
                if (!force && byYear.has(y)) continue;
                const val = fetchedMap.get(y);
                if (val == null) continue;
                const candidate = { year: y, cpi: Math.round(val * 10) / 10 };
                if (isValidCpiRow(candidate)) {
                    byYear.set(y, candidate);
                    added = true;
                }
            }
            return {
                rows: Array.from(byYear.values()).sort((a, b) => a.year - b.year),
                added,
            };
        };

        const ilMerged = mergeCountry(cached.il, ilMap);
        const usMerged = mergeCountry(cached.us, usMap);
        const anySuccess = ilMap.size > 0 || usMap.size > 0;
        const updated = ilMerged.added || usMerged.added;
        const fetchedAt = Date.now();

        if (anySuccess) {
            saveCachedInflationState(ilMerged.rows, usMerged.rows, fetchedAt);
            return {
                il: ilMerged.rows,
                us: usMerged.rows,
                lastCheckedAt: fetchedAt,
                updated,
                status: updated ? 'updated' : 'checked',
            };
        }
        return { ...cached, updated: false, status: 'failed' };
    } catch {
        return { ...cached, updated: false, status: 'failed' };
    }
}

export function getCpiSeries(country = 'IL', extraByCountry = null) {
    const base = country === 'US'
        ? mergeHistoricalData([]).map((r) => ({ year: r.year, cpi: r.cpi }))
        : ISRAEL_CPI_DATA;
    const extras = country === 'US' ? (extraByCountry?.us || []) : (extraByCountry?.il || []);
    if (!extras.length) return base;
    const byYear = new Map(base.map((r) => [r.year, r]));
    for (const row of extras) {
        if (isValidCpiRow(row)) byYear.set(row.year, { year: row.year, cpi: row.cpi });
    }
    return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
}

function percentile(sortedAsc, p) {
    if (!sortedAsc.length) return 0;
    if (sortedAsc.length === 1) return sortedAsc[0];
    const idx = (p / 100) * (sortedAsc.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sortedAsc[lo];
    return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

function round1(n) {
    return Math.round((Number(n) || 0) * 10) / 10;
}

/**
 * Resolves the user's retirement horizon in years (clamped 1..50).
 */
export function resolvePlanHorizonYears(inputs) {
    if (!inputs) return 15;
    const currentAge = parseFloat(inputs.currentAge) || 30;
    const retStartAge = parseFloat(inputs.retirementStartAge) || 60;
    const retEndAge = parseFloat(inputs.retirementEndAge) || 85;
    const retStartYear = getProjectedYear(retStartAge, currentAge, inputs.birthdate, inputs.manualAge);
    const retEndYear = getProjectedYear(retEndAge, currentAge, inputs.birthdate, inputs.manualAge);
    if (Number.isFinite(retStartYear) && Number.isFinite(retEndYear) && retEndYear >= retStartYear) {
        return Math.max(1, Math.min(50, retEndYear - retStartYear + 1));
    }
    return Math.max(1, Math.min(50, Math.round(Math.max(1, retEndAge - retStartAge))));
}

/**
 * Compares rolling inflation distributions across multiple horizon lengths
 * (e.g. 5, 10, planHorizon, 15, 20, 25, 30 years) on the filtered series.
 */
export function computeHorizonComparison(series, planHorizonYears = 12) {
    if (!Array.isArray(series) || series.length === 0) return [];
    const planH = Math.max(1, Math.round(Number(planHorizonYears) || 12));
    const candidates = Array.from(new Set([...HORIZON_PRESETS, planH]))
        .filter((h) => h >= 1 && h <= series.length)
        .sort((a, b) => a - b);

    return candidates.map((h) => {
        const cagrs = [];
        for (let i = 0; i <= series.length - h; i++) {
            let mult = 1;
            for (let j = 0; j < h; j++) {
                mult *= Math.max(0.01, 1 + series[i + j].cpi / 100);
            }
            cagrs.push(round1((Math.pow(mult, 1 / h) - 1) * 100));
        }
        cagrs.sort((a, b) => a - b);
        return {
            horizon: h,
            isPlanHorizon: h === planH,
            count: cagrs.length,
            p25: round1(percentile(cagrs, 25)),
            median: round1(percentile(cagrs, 50)),
            p75: round1(percentile(cagrs, 75)),
            p90: round1(percentile(cagrs, 90)),
            min: cagrs[0],
            max: cagrs[cagrs.length - 1],
        };
    });
}

/**
 * Computes trailing-period inflation summaries (last 5, 10, 15, 25, 35 years)
 * ending at the latest available year in the full country series.
 */
export function computeTrailingPeriods(fullSeries) {
    if (!Array.isArray(fullSeries) || fullSeries.length === 0) return [];
    return TRAILING_PERIOD_YEARS
        .filter((years) => fullSeries.length >= years)
        .map((years) => {
            const slice = fullSeries.slice(fullSeries.length - years);
            const vals = slice.map((r) => r.cpi);
            const sorted = [...vals].sort((a, b) => a - b);
            const mult = vals.reduce((m, v) => m * Math.max(0.01, 1 + v / 100), 1);
            const maxRow = slice.reduce((acc, r) => (r.cpi > acc.cpi ? r : acc), slice[0]);
            return {
                years,
                firstYear: slice[0].year,
                lastYear: slice[slice.length - 1].year,
                cagr: round1((Math.pow(mult, 1 / years) - 1) * 100),
                median: round1(percentile(sorted, 50)),
                maxRow,
            };
        });
}

/**
 * Computes comprehensive historical inflation analytics for a given country & start year,
 * tailored to the user's retirement horizon.
 */
export function analyzeHistoricalInflation({
    country = 'IL',
    minStartYear = DEFAULT_ISRAEL_START_YEAR,
    horizonYears = 12,
    planHorizonYears = null,
    planInflationPct = 0,
    extraByCountry = null,
} = {}) {
    const fullSeries = getCpiSeries(country, extraByCountry);
    const effectiveStart = Number.isFinite(Number(minStartYear)) ? Math.round(Number(minStartYear)) : DEFAULT_ISRAEL_START_YEAR;
    const series = fullSeries.filter((r) => r.year >= effectiveStart);
    if (series.length === 0) return null;

    const cpis = series.map((r) => r.cpi);
    const sortedCpis = [...cpis].sort((a, b) => a - b);
    const sum = cpis.reduce((acc, v) => acc + v, 0);
    const meanAnnual = round1(sum / cpis.length);
    const medianAnnual = round1(percentile(sortedCpis, 50));
    const p10Annual = round1(percentile(sortedCpis, 10));
    const p25Annual = round1(percentile(sortedCpis, 25));
    const p75Annual = round1(percentile(sortedCpis, 75));
    const p90Annual = round1(percentile(sortedCpis, 90));

    let minRow = series[0];
    let maxRow = series[0];
    let withinTargetCount = 0;
    let above3Count = 0;
    let deflationCount = 0;
    let totalCompound = 1;

    for (const row of series) {
        if (row.cpi < minRow.cpi) minRow = row;
        if (row.cpi > maxRow.cpi) maxRow = row;
        if (row.cpi >= BOI_TARGET_MIN && row.cpi <= BOI_TARGET_MAX) withinTargetCount++;
        if (row.cpi > BOI_TARGET_MAX) above3Count++;
        if (row.cpi < 0) deflationCount++;
        totalCompound *= Math.max(0.01, 1 + row.cpi / 100);
    }

    const fullPeriodCagr = round1((Math.pow(totalCompound, 1 / series.length) - 1) * 100);

    // Rolling windows of length = min(horizonYears, series.length)
    const targetHorizon = Math.max(1, Math.round(Number(horizonYears) || 12));
    const windowLength = Math.max(1, Math.min(targetHorizon, series.length));
    const rollingWindows = [];
    for (let i = 0; i <= series.length - windowLength; i++) {
        let mult = 1;
        let peakRow = series[i];
        let minWinRow = series[i];
        const winVals = [];
        for (let j = 0; j < windowLength; j++) {
            const r = series[i + j];
            mult *= Math.max(0.01, 1 + r.cpi / 100);
            winVals.push(r.cpi);
            if (r.cpi > peakRow.cpi) peakRow = r;
            if (r.cpi < minWinRow.cpi) minWinRow = r;
        }
        winVals.sort((a, b) => a - b);
        const cagr = round1((Math.pow(mult, 1 / windowLength) - 1) * 100);
        rollingWindows.push({
            startYear: series[i].year,
            endYear: series[i + windowLength - 1].year,
            windowLength,
            cagr,
            median: round1(percentile(winVals, 50)),
            minCpi: minWinRow.cpi,
            maxCpi: peakRow.cpi,
            cumulativePct: round1((mult - 1) * 100),
            purchasingPower100: round1(100 / mult),
            peakYear: peakRow.year,
            peakCpi: peakRow.cpi,
        });
    }

    const sortedRollingCagrs = rollingWindows.map((w) => w.cagr).sort((a, b) => a - b);
    const rollingMedian = round1(percentile(sortedRollingCagrs, 50));
    const rollingP10 = round1(percentile(sortedRollingCagrs, 10));
    const rollingP25 = round1(percentile(sortedRollingCagrs, 25));
    const rollingP75 = round1(percentile(sortedRollingCagrs, 75));
    const rollingP90 = round1(percentile(sortedRollingCagrs, 90));

    const worstWindow = rollingWindows.reduce((acc, w) => (w.cagr > acc.cagr ? w : acc), rollingWindows[0]);
    const bestWindow = rollingWindows.reduce((acc, w) => (w.cagr < acc.cagr ? w : acc), rollingWindows[0]);

    // Decade breakdown
    const decadeMap = new Map();
    for (const row of series) {
        const decStart = Math.floor(row.year / 10) * 10;
        if (!decadeMap.has(decStart)) decadeMap.set(decStart, []);
        decadeMap.get(decStart).push(row);
    }
    const decades = Array.from(decadeMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([decStart, rows]) => {
            const vals = rows.map((r) => r.cpi);
            const sorted = [...vals].sort((a, b) => a - b);
            const avg = round1(vals.reduce((s, v) => s + v, 0) / vals.length);
            const mult = vals.reduce((m, v) => m * Math.max(0.01, 1 + v / 100), 1);
            const cagr = round1((Math.pow(mult, 1 / vals.length) - 1) * 100);
            return {
                decade: decStart,
                label: `${decStart}s`,
                firstYear: rows[0].year,
                lastYear: rows[rows.length - 1].year,
                count: rows.length,
                avg,
                cagr,
                median: round1(percentile(sorted, 50)),
                min: sorted[0],
                max: sorted[sorted.length - 1],
            };
        });

    const ppAt = (ratePct) => round1(100 / Math.pow(1 + Math.max(-50, Number(ratePct) || 0) / 100, targetHorizon));
    const planRate = Number.isFinite(Number(planInflationPct)) ? Number(planInflationPct) : 0;

    // Quick-select presets tailored to the filtered range
    const presets = [
        { id: 'p25', rate: Math.max(0, rollingP25), labelHe: 'נמוך (P25)', labelEn: 'Low (P25)' },
        {
            id: 'target',
            rate: BOI_TARGET_MID,
            labelHe: country === 'US' ? 'יעד הפד (2%)' : 'יעד בנק ישראל (2%)',
            labelEn: country === 'US' ? 'Fed Target (2%)' : 'BOI Target (2%)',
        },
        { id: 'median', rate: Math.max(0, rollingMedian), labelHe: 'חציון היסטורי', labelEn: 'Historical Median' },
        { id: 'p75', rate: Math.max(0, rollingP75), labelHe: 'שמרני (P75)', labelEn: 'Conservative (P75)' },
        { id: 'p90', rate: Math.max(0, rollingP90), labelHe: 'גבוה (P90)', labelEn: 'High (P90)' },
    ];

    const horizonComparison = computeHorizonComparison(series, planHorizonYears ?? targetHorizon);
    const trailingPeriods = computeTrailingPeriods(fullSeries);

    return {
        country,
        firstYear: series[0].year,
        lastYear: series[series.length - 1].year,
        totalYears: series.length,
        horizonYears: targetHorizon,
        windowLength,
        hasHyperinflationWarning: country === 'IL' && series[0].year < 1986,
        series,
        annualStats: {
            mean: meanAnnual,
            cagr: fullPeriodCagr,
            median: medianAnnual,
            p10: p10Annual,
            p25: p25Annual,
            p75: p75Annual,
            p90: p90Annual,
            minRow,
            maxRow,
            withinTargetPct: round1((withinTargetCount / series.length) * 100),
            above3Pct: round1((above3Count / series.length) * 100),
            deflationPct: round1((deflationCount / series.length) * 100),
        },
        rollingWindows,
        rollingStats: {
            totalWindows: rollingWindows.length,
            median: rollingMedian,
            p10: rollingP10,
            p25: rollingP25,
            p75: rollingP75,
            p90: rollingP90,
            worstWindow,
            bestWindow,
        },
        purchasingPower100: {
            atPlan: ppAt(planRate),
            atMedian: ppAt(rollingMedian),
            atP75: ppAt(rollingP75),
            atP90: ppAt(rollingP90),
        },
        decades,
        horizonComparison,
        trailingPeriods,
        presets,
    };
}

/**
 * Simulates a temporary inflation wave at the start of retirement (e.g. 5.5% for 3 years)
 * followed by a baseline rate for the rest of the horizon, and computes the equivalent flat
 * annual inflation rate and extra purchasing-power erosion.
 */
export function simulateInflationWave({
    baseRatePct = 2.0,
    waveRatePct = 5.5,
    waveYears = 3,
    horizonYears = 12,
} = {}) {
    const horizon = Math.max(1, Math.round(Number(horizonYears) || 12));
    const base = Math.max(0, Number(baseRatePct) || 0);
    const wave = Math.max(0, Number(waveRatePct) || 0);
    const effectiveWaveYears = Math.max(0, Math.min(horizon, Math.round(Number(waveYears) || 0)));
    const remainingYears = Math.max(0, horizon - effectiveWaveYears);

    const baseMult = Math.pow(1 + base / 100, horizon);
    const waveMult = Math.pow(1 + wave / 100, effectiveWaveYears) * Math.pow(1 + base / 100, remainingYears);
    const equivalentFlatRatePct = round1((Math.pow(waveMult, 1 / horizon) - 1) * 100);
    const deltaVsBasePct = round1(equivalentFlatRatePct - base);
    const purchasingPower100Base = round1(100 / baseMult);
    const purchasingPower100Wave = round1(100 / waveMult);
    const extraErosionPct = round1(((purchasingPower100Wave - purchasingPower100Base) / Math.max(0.01, purchasingPower100Base)) * 100);

    return {
        horizonYears: horizon,
        baseRatePct: round1(base),
        waveRatePct: round1(wave),
        waveYears: effectiveWaveYears,
        remainingYears,
        equivalentFlatRatePct,
        deltaVsBasePct,
        cumulativeInflationPct: round1((waveMult - 1) * 100),
        purchasingPower100Base,
        purchasingPower100Wave,
        extraErosionPct,
    };
}

/**
 * Runs the real retirement projection engine across a curated list of inflation rates
 * so the user can see the concrete impact of each inflation assumption on their plan.
 */
export function runInflationSensitivity(inputs, candidateRates = [0, 1.5, 2.0, 2.5, 3.5]) {
    if (!inputs) return [];
    const horizonYears = resolvePlanHorizonYears(inputs);
    const currentRate = round1(parseFloat(inputs.inflationRate) || 0);

    // Deduplicate and sort rates ascending
    const uniqueRates = Array.from(
        new Set(
            [...candidateRates, currentRate]
                .map((r) => round1(Math.max(0, Math.min(20, Number(r) || 0))))
        )
    ).sort((a, b) => a - b);

    const rows = [];
    for (const rate of uniqueRates) {
        try {
            const proj = calculateRetirementProjection({
                ...inputs,
                inflationRate: rate,
            });
            const hist = proj?.history || [];
            const endMonth = hist.length ? hist[hist.length - 1].month : horizonYears * 12;
            const isLegacyReal = inputs.inflationModel === 'real';
            const rawEnd = Math.round(proj?.balanceAtEnd ?? 0);
            const inflFactor = Math.pow(1 + rate / 100, Math.max(0, endMonth) / 12);
            const endBalanceNominal = isLegacyReal ? Math.round(rawEnd * inflFactor) : rawEnd;
            const endBalanceReal = isLegacyReal ? rawEnd : Math.round(rawEnd / inflFactor);
            const totalTaxPaid = Math.round(proj?.totalTaxPaid ?? 0);
            rows.push({
                rate,
                isCurrent: Math.abs(rate - currentRate) < 0.05,
                survived: isPlanFunded(proj),
                ranOutAtAge: proj?.ranOutAtAge ?? null,
                endBalanceNominal,
                endBalanceReal,
                totalTaxPaid,
                purchasingPower100: round1(100 / Math.pow(1 + rate / 100, horizonYears)),
            });
        } catch {
            // skip invalid probe
        }
    }
    return rows;
}
