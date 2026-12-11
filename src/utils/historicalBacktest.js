import { calculateRetirementProjection } from './calculator';
import { getMonthsBetweenAges } from './dateUtils';
import { getCalendarYearForMonth, isPlanFunded } from './calculators/helpers';
import { canShowPurchasingPower } from './valueView';

/**
 * Historical US market annual total returns (%) and US CPI inflation (%) from 1928 to 2024.
 * Sources: NYU Stern (Aswath Damodaran) S&P 500 total return (incl. dividends),
 * 10-Year US Treasury Bond total return, and BLS CPI-U annual inflation.
 * Format: [year, sp500Pct, bond10yPct, cpiPct]
 */
const RAW_HISTORICAL_ROWS = [
    [1928, 43.81, 0.84, -1.16], [1929, -8.30, 4.20, 0.58], [1930, -25.12, 4.54, -6.40],
    [1931, -43.84, -2.56, -9.32], [1932, -8.64, 8.79, -10.27], [1933, 49.98, 1.86, 0.76],
    [1934, -1.19, 7.96, 1.52], [1935, 46.74, 4.47, 2.99], [1936, 31.94, 5.02, 1.45],
    [1937, -35.34, 1.38, 2.86], [1938, 29.28, 4.21, -2.78], [1939, -1.10, 4.41, 0.00],
    [1940, -10.67, 5.40, 0.71], [1941, -12.77, -2.02, 9.93], [1942, 19.17, 2.29, 9.03],
    [1943, 25.06, 2.49, 2.96], [1944, 19.03, 2.58, 2.30], [1945, 35.82, 3.80, 2.25],
    [1946, -8.43, 3.13, 18.13], [1947, 5.20, 0.92, 8.84], [1948, 5.70, 1.95, 2.99],
    [1949, 18.30, 4.66, -2.07], [1950, 30.81, 0.43, 5.93], [1951, 23.68, -0.30, 6.00],
    [1952, 18.15, 2.27, 0.75], [1953, -1.21, 4.14, 0.75], [1954, 52.56, 3.29, -0.74],
    [1955, 32.60, -1.34, 0.37], [1956, 7.44, -2.26, 2.99], [1957, -10.46, 6.80, 2.90],
    [1958, 43.72, -2.10, 1.76], [1959, 12.06, -2.65, 1.73], [1960, 0.34, 11.64, 1.36],
    [1961, 26.64, 2.06, 0.67], [1962, -8.81, 5.69, 1.33], [1963, 22.61, 1.68, 1.64],
    [1964, 16.42, 3.73, 0.97], [1965, 12.40, 0.72, 1.92], [1966, -9.97, 2.91, 3.46],
    [1967, 23.80, -1.58, 3.04], [1968, 10.81, 3.27, 4.72], [1969, -8.24, -5.01, 6.20],
    [1970, 3.56, 16.75, 5.57], [1971, 14.22, 9.79, 3.27], [1972, 18.76, 2.82, 3.41],
    [1973, -14.31, 3.66, 8.71], [1974, -25.90, 1.99, 12.34], [1975, 37.00, 3.61, 6.94],
    [1976, 23.83, 15.98, 4.86], [1977, -6.98, 1.29, 6.70], [1978, 6.51, -0.78, 9.02],
    [1979, 18.52, 0.67, 13.29], [1980, 31.74, -2.99, 12.52], [1981, -4.70, 8.20, 8.92],
    [1982, 20.42, 32.81, 3.83], [1983, 22.34, 3.20, 3.79], [1984, 6.15, 13.73, 3.95],
    [1985, 31.24, 25.71, 3.80], [1986, 18.49, 24.28, 1.10], [1987, 5.81, -4.96, 4.43],
    [1988, 16.54, 8.22, 4.42], [1989, 31.48, 17.69, 4.65], [1990, -3.06, 6.24, 6.11],
    [1991, 30.23, 15.00, 3.06], [1992, 7.49, 9.36, 2.90], [1993, 9.97, 14.21, 2.75],
    [1994, 1.33, -8.04, 2.67], [1995, 37.20, 23.48, 2.54], [1996, 22.68, 1.43, 3.32],
    [1997, 33.10, 9.94, 1.70], [1998, 28.34, 14.92, 1.61], [1999, 20.89, -8.25, 2.68],
    [2000, -9.03, 16.66, 3.39], [2001, -11.85, 5.57, 1.55], [2002, -21.97, 15.12, 2.38],
    [2003, 28.36, 0.38, 1.88], [2004, 10.74, 4.49, 3.26], [2005, 4.83, 2.87, 3.42],
    [2006, 15.61, 1.96, 2.54], [2007, 5.48, 10.21, 4.08], [2008, -36.55, 20.10, 0.09],
    [2009, 25.94, -11.12, 2.72], [2010, 14.82, 8.46, 1.50], [2011, 2.10, 16.04, 2.96],
    [2012, 15.89, 2.97, 1.74], [2013, 32.15, -9.10, 1.50], [2014, 13.52, 10.75, 0.76],
    [2015, 1.38, 1.28, 0.73], [2016, 11.77, 0.69, 2.07], [2017, 21.61, 2.80, 2.11],
    [2018, -4.23, -0.02, 1.91], [2019, 31.21, 9.64, 2.29], [2020, 18.02, 11.33, 1.36],
    [2021, 28.47, -4.42, 7.04], [2022, -18.04, -17.83, 6.45], [2023, 26.06, 3.88, 3.35],
    [2024, 24.88, -1.64, 2.89],
];

export const HISTORICAL_ANNUAL_DATA = RAW_HISTORICAL_ROWS.map(([year, sp500, bond, cpi]) => ({
    year,
    sp500,
    bond,
    cpi,
}));

export const HISTORICAL_FIRST_YEAR = HISTORICAL_ANNUAL_DATA[0].year;
export const HISTORICAL_LAST_YEAR = HISTORICAL_ANNUAL_DATA[HISTORICAL_ANNUAL_DATA.length - 1].year;

const HISTORICAL_CACHE_KEY = 'rc.historicalYears.v1';
export const DEFAULT_NEAR_PLAN_BAND_PCT = 10;
export const NEAR_PLAN_BAND_STORAGE_KEY = 'rc.historicalNearPlanBandPct';
const FETCH_TIMEOUT_MS = 10_000;

export function readNearPlanBandPct() {
    try {
        if (typeof localStorage === 'undefined') return DEFAULT_NEAR_PLAN_BAND_PCT;
        const raw = parseFloat(localStorage.getItem(NEAR_PLAN_BAND_STORAGE_KEY));
        return Number.isFinite(raw) && raw >= 1 && raw <= 50 ? Math.round(raw) : DEFAULT_NEAR_PLAN_BAND_PCT;
    } catch {
        return DEFAULT_NEAR_PLAN_BAND_PCT;
    }
}

export function saveNearPlanBandPct(pct) {
    const clamped = Math.max(1, Math.min(50, Math.round(Number(pct) || DEFAULT_NEAR_PLAN_BAND_PCT)));
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(NEAR_PLAN_BAND_STORAGE_KEY, String(clamped));
        }
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('rc-historical-band-changed', { detail: clamped }));
        }
    } catch { /* ignore */ }
    return clamped;
}
const PROXIES = [
    (url) => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
    (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
];

export function isValidHistoricalRow(row) {
    return Boolean(
        row &&
        Number.isInteger(row.year) &&
        row.year > HISTORICAL_LAST_YEAR &&
        row.year <= 2100 &&
        Number.isFinite(row.sp500) && row.sp500 > -80 && row.sp500 < 150 &&
        Number.isFinite(row.bond) && row.bond > -50 && row.bond < 80 &&
        Number.isFinite(row.cpi) && row.cpi > -20 && row.cpi < 40
    );
}

export function loadCachedHistoricalState() {
    try {
        if (typeof localStorage === 'undefined') return { extraRows: [], lastCheckedAt: null };
        const raw = localStorage.getItem(HISTORICAL_CACHE_KEY);
        if (!raw) return { extraRows: [], lastCheckedAt: null };
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return { extraRows: parsed.filter(isValidHistoricalRow), lastCheckedAt: null };
        }
        const rows = Array.isArray(parsed?.rows) ? parsed.rows.filter(isValidHistoricalRow) : [];
        const lastCheckedAt = Number.isFinite(parsed?.lastCheckedAt) ? parsed.lastCheckedAt : null;
        return { extraRows: rows, lastCheckedAt };
    } catch {
        return { extraRows: [], lastCheckedAt: null };
    }
}

export function loadCachedExtraHistoricalRows() {
    return loadCachedHistoricalState().extraRows;
}

function saveCachedHistoricalState(rows, lastCheckedAt) {
    try {
        if (typeof localStorage === 'undefined') return;
        const valid = (rows || []).filter(isValidHistoricalRow);
        localStorage.setItem(HISTORICAL_CACHE_KEY, JSON.stringify({
            rows: valid,
            lastCheckedAt: Number.isFinite(lastCheckedAt) ? lastCheckedAt : Date.now(),
        }));
    } catch { /* ignore storage quota errors */ }
}

export function mergeHistoricalData(extraRows = []) {
    const byYear = new Map(HISTORICAL_ANNUAL_DATA.map((r) => [r.year, r]));
    for (const row of extraRows || []) {
        if (isValidHistoricalRow(row) && !byYear.has(row.year)) {
            byYear.set(row.year, {
                year: row.year,
                sp500: Math.round(row.sp500 * 100) / 100,
                bond: Math.round(row.bond * 100) / 100,
                cpi: Math.round(row.cpi * 100) / 100,
            });
        }
    }
    return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
}

/**
 * Computes Dec-to-Dec annual total return (%) by calendar year from a Yahoo Finance
 * monthly chart JSON response (using adjclose when available, fallback to close).
 */
export function computeAnnualReturnsFromYahooChart(chartJson) {
    const result = chartJson?.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const adjCloses = result?.indicators?.adjclose?.[0]?.adjclose
        || result?.indicators?.quote?.[0]?.close;
    if (!Array.isArray(timestamps) || !Array.isArray(adjCloses)) return new Map();

    // Pick the last valid observation of each calendar year (December close)
    const yearEnd = new Map();
    for (let i = 0; i < timestamps.length; i++) {
        const val = parseFloat(adjCloses[i]);
        if (!Number.isFinite(val) || val <= 0) continue;
        const d = new Date(timestamps[i] * 1000);
        const y = d.getUTCFullYear();
        const m = d.getUTCMonth(); // 0..11
        const prev = yearEnd.get(y);
        if (!prev || m >= prev.month) {
            yearEnd.set(y, { month: m, value: val });
        }
    }

    const returns = new Map();
    for (const [y, cur] of yearEnd.entries()) {
        const prev = yearEnd.get(y - 1);
        // Require December (month === 11) for both years so we only emit completed calendar years
        if (prev && prev.month === 11 && cur.month === 11 && prev.value > 0) {
            returns.set(y, ((cur.value / prev.value) - 1) * 100);
        }
    }
    return returns;
}

/**
 * Parses FRED CPIAUCSL CSV (`DATE,CPIAUCSL`) into Dec-to-Dec annual CPI inflation (%).
 */
export function parseFredCpiCsv(csvText) {
    if (typeof csvText !== 'string' || !csvText.trim()) return new Map();
    const decValues = new Map();
    const lines = csvText.split(/\r?\n/);
    for (const line of lines) {
        const match = line.match(/^(\d{4})-12-\d{2},([0-9.]+)/);
        if (!match) continue;
        const year = parseInt(match[1], 10);
        const val = parseFloat(match[2]);
        if (Number.isFinite(year) && Number.isFinite(val) && val > 0) {
            decValues.set(year, val);
        }
    }
    const cpiByYear = new Map();
    for (const [y, cur] of decValues.entries()) {
        const prev = decValues.get(y - 1);
        if (prev && prev > 0) {
            cpiByYear.set(y, ((cur / prev) - 1) * 100);
        }
    }
    return cpiByYear;
}

/**
 * Parses World Bank JSON response for FP.CPI.TOTL.ZG (annual US CPI %) — native CORS, no proxy needed.
 */
export function parseWorldBankCpiJson(json) {
    const rows = Array.isArray(json?.[1]) ? json[1] : [];
    const cpiByYear = new Map();
    for (const row of rows) {
        const y = parseInt(row?.date, 10);
        const val = parseFloat(row?.value);
        if (Number.isInteger(y) && Number.isFinite(val)) {
            cpiByYear.set(y, val);
        }
    }
    return cpiByYear;
}

async function fetchSingle(url, { signal, asText = false }) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) throw new Error('aborted');
        signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return asText ? await res.text() : await res.json();
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
    }
}

async function fetchWithProxies(url, { signal, asText = false, tryDirect = false }) {
    const urls = tryDirect ? [url, ...PROXIES.map((p) => p(url))] : PROXIES.map((p) => p(url));
    try {
        return await Promise.any(urls.map((u) => fetchSingle(u, { signal, asText })));
    } catch {
        return null;
    }
}

/**
 * Automatically fetches any newly completed calendar years beyond HISTORICAL_LAST_YEAR
 * (e.g. 2025, 2026...) from public Yahoo Finance (^SP500TR / SPY, IEF) and World Bank / FRED (CPI),
 * caches them in localStorage, and returns the extra rows.
 * Never throws; returns cached rows on network/CORS failure.
 */
export async function fetchMissingHistoricalYears({ signal, nowYear = new Date().getFullYear(), force = false } = {}) {
    const { extraRows: cached, lastCheckedAt: prevCheckedAt } = loadCachedHistoricalState();
    const lastCompletedYear = nowYear - 1;
    const currentMaxYear = cached.reduce((m, r) => Math.max(m, r.year), HISTORICAL_LAST_YEAR);
    if (!force && currentMaxYear >= lastCompletedYear) {
        return { extraRows: cached, updated: false, lastCheckedAt: prevCheckedAt, status: 'up-to-date' };
    }

    try {
        const [spJsonPrimary, bondJson, wbCpiJson, fredCpiCsv] = await Promise.all([
            fetchWithProxies('https://query2.finance.yahoo.com/v8/finance/chart/%5ESP500TR?interval=1mo&range=10y', { signal })
                .then((r) => r || fetchWithProxies('https://query1.finance.yahoo.com/v8/finance/chart/SPY?interval=1mo&range=10y', { signal })),
            fetchWithProxies('https://query2.finance.yahoo.com/v8/finance/chart/IEF?interval=1mo&range=10y', { signal }),
            fetchSingle('https://api.worldbank.org/v2/country/US/indicator/FP.CPI.TOTL.ZG?format=json&per_page=15', { signal }).catch(() => null),
            fetchWithProxies('https://fred.stlouisfed.org/graph/fredgraph.csv?id=CPIAUCSL&cosd=2023-01-01', { signal, asText: true }),
        ]);

        const spMap = computeAnnualReturnsFromYahooChart(spJsonPrimary);
        const bondMap = computeAnnualReturnsFromYahooChart(bondJson);
        const fredCpiMap = parseFredCpiCsv(fredCpiCsv);
        const wbCpiMap = parseWorldBankCpiJson(wbCpiJson);

        const byYear = new Map(cached.map((r) => [r.year, r]));
        let added = false;
        for (let y = HISTORICAL_LAST_YEAR + 1; y <= lastCompletedYear; y++) {
            if (!force && byYear.has(y)) continue;
            const sp500 = spMap.get(y);
            const bond = bondMap.get(y);
            const cpi = fredCpiMap.get(y) ?? wbCpiMap.get(y);
            const candidate = {
                year: y,
                sp500: sp500 != null ? Math.round(sp500 * 100) / 100 : NaN,
                bond: bond != null ? Math.round(bond * 100) / 100 : NaN,
                cpi: cpi != null ? Math.round(cpi * 100) / 100 : NaN,
            };
            if (isValidHistoricalRow(candidate)) {
                byYear.set(y, candidate);
                added = true;
            }
        }

        const mergedExtra = Array.from(byYear.values()).sort((a, b) => a.year - b.year);
        const fetchedAt = Date.now();
        if (added || spMap.size > 0 || bondMap.size > 0 || fredCpiMap.size > 0 || wbCpiMap.size > 0) {
            saveCachedHistoricalState(mergedExtra, fetchedAt);
            return { extraRows: mergedExtra, updated: added, lastCheckedAt: fetchedAt, status: added ? 'updated' : 'checked' };
        }
        return { extraRows: mergedExtra, updated: false, lastCheckedAt: prevCheckedAt, status: 'failed' };
    } catch {
        return { extraRows: cached, updated: false, lastCheckedAt: prevCheckedAt, status: 'failed' };
    }
}

export const ALLOCATION_PRESETS = [
    { id: '100/0', equityWeight: 1.0, labelHe: '100% מניות', labelEn: '100% Stocks' },
    { id: '80/20', equityWeight: 0.8, labelHe: '80/20', labelEn: '80/20' },
    { id: '60/40', equityWeight: 0.6, labelHe: '60/40', labelEn: '60/40' },
];

export const START_YEAR_PRESETS = [
    { year: 1928, labelHe: '1928 (הכל)', labelEn: '1928 (All)' },
    { year: 1950, labelHe: '1950', labelEn: '1950' },
    { year: 1965, labelHe: '1965', labelEn: '1965' },
    { year: 1970, labelHe: '1970', labelEn: '1970' },
    { year: 1980, labelHe: '1980', labelEn: '1980' },
    { year: 1990, labelHe: '1990', labelEn: '1990' },
    { year: 2000, labelHe: '2000', labelEn: '2000' },
];

export const NOTABLE_HISTORICAL_ERAS = [
    { year: 1929, labelHe: 'השפל הגדול (1929)', labelEn: 'Great Depression (1929)' },
    { year: 1966, labelHe: 'סטגפלציה (1966)', labelEn: 'Stagflation (1966)' },
    { year: 1973, labelHe: 'משבר הנפט (1973)', labelEn: 'Oil Shock (1973)' },
    { year: 2000, labelHe: 'בועת הדוטקום (2000)', labelEn: 'Dot-Com Bust (2000)' },
    { year: 2008, labelHe: 'המשבר הפיננסי (2008)', labelEn: '2008 Financial Crisis' },
];

function percentile(sortedAsc, p) {
    if (!sortedAsc.length) return 0;
    if (sortedAsc.length === 1) return sortedAsc[0];
    const idx = (p / 100) * (sortedAsc.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sortedAsc[lo];
    return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

/**
 * Converts a historical year's nominal stock/bond return & historical CPI into an
 * equivalent nominal return for the engine's `planInflationPct`, preserving the exact
 * historical REAL return: (1 + r_nom) / (1 + cpi) - 1.
 */
export function computeHistoricalEquivalentRate(entry, equityWeight, planInflationPct) {
    const w = Math.max(0, Math.min(1, Number(equityWeight) || 0));
    const nominalHist = w * entry.sp500 + (1 - w) * entry.bond;
    const realFactor = (1 + nominalHist / 100) / Math.max(0.01, 1 + entry.cpi / 100);
    const equivNominal = (realFactor * (1 + (planInflationPct || 0) / 100) - 1) * 100;
    return Math.round(equivNominal * 100) / 100;
}

export function getHistoricalBacktestWindow(inputs, { scope, extraRows } = {}) {
    if (!inputs) return null;
    const accumulationMonths = getMonthsBetweenAges(inputs.currentAge, inputs.retirementStartAge);
    const retirementMonths = getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge);
    if (accumulationMonths == null || accumulationMonths < 0 || retirementMonths <= 0) return null;

    const now = new Date();
    const calendarYear = (month) => getCalendarYearForMonth(month, now.getFullYear(), now.getMonth() + 1);
    const windowStartCalendarYear = calendarYear(scope === 'full' ? 1 : accumulationMonths + 1);
    const lastCalendarYear = calendarYear(accumulationMonths + retirementMonths);
    const windowLengthYears = lastCalendarYear - windowStartCalendarYear + 1;
    const historicalData = mergeHistoricalData(extraRows);
    const startIndices = [];
    for (let start = 0; start + windowLengthYears <= historicalData.length; start++) {
        const end = start + windowLengthYears - 1;
        // Sorted, unique years fill the window only when the endpoints have this exact distance.
        if (historicalData[end].year - historicalData[start].year === windowLengthYears - 1) {
            startIndices.push(start);
        }
    }
    const lastStartIndex = startIndices.at(-1);
    return {
        historicalData,
        startIndices,
        windowStartCalendarYear,
        windowLengthYears,
        lastStartYear: lastStartIndex == null ? null : historicalData[lastStartIndex].year,
        dataLastYear: historicalData.at(-1).year,
    };
}

/**
 * Runs a rolling historical backtest across all complete historical windows
 * using the app's actual `calculateRetirementProjection` engine (preserving buckets,
 * taxes, life events, pensions, and withdrawal strategies).
 *
 * @param {Object} inputs - User retirement inputs (already resolved with goal-seek if applicable)
 * @param {Object} [options]
 * @param {number} [options.equityWeight=0.8] - Equity weight (0..1)
 * @param {'decumulation'|'full'} [options.scope='decumulation'] - Apply history to retirement years only or full timeline
 * @param {Object|null} [options.baseProjection] - Optional precomputed baseline projection
 * @returns {Object|null}
 */
export function runHistoricalBacktest(inputs, options = {}) {
    if (!inputs) return null;

    const equityWeight = options.equityWeight ?? 0.8;
    const scope = options.scope === 'full' ? 'full' : 'decumulation';
    const window = getHistoricalBacktestWindow(inputs, { scope, extraRows: options.extraRows });
    if (!window?.startIndices.length) return null;
    const { historicalData, windowStartCalendarYear, windowLengthYears } = window;
    const requestedMinStartYear = Number.isFinite(Number(options.minStartYear))
        ? Math.round(Number(options.minStartYear))
        : HISTORICAL_FIRST_YEAR;
    const startIndices = window.startIndices.filter((idx) => historicalData[idx].year >= requestedMinStartYear);
    if (!startIndices.length) return null;
    const planInflationPct = parseFloat(inputs.inflationRate) || 0;
    const usePurchasingPower = Boolean(options.purchasingPower) && canShowPurchasingPower(inputs);
    const cpiDecimal = planInflationPct / 100;
    const deflatorAtMonth = (month) => (
        usePurchasingPower ? Math.pow(1 + cpiDecimal, -Math.max(0, month || 0) / 12) : 1
    );

    let baseProjection = options.baseProjection || null;
    if (!baseProjection) {
        try {
            baseProjection = calculateRetirementProjection(inputs);
        } catch {
            return null;
        }
    }
    if (!baseProjection || !Array.isArray(baseProjection.history) || baseProjection.history.length === 0) {
        return null;
    }

    const equivRates = historicalData.map((row) =>
        computeHistoricalEquivalentRate(row, equityWeight, planInflationPct)
    );
    const realRates = historicalData.map((row) => {
        const w = Math.max(0, Math.min(1, Number(equityWeight) || 0));
        const nominalHist = w * row.sp500 + (1 - w) * row.bond;
        return ((1 + nominalHist / 100) / Math.max(0.01, 1 + row.cpi / 100) - 1) * 100;
    });

    // Strip scenario/variable overrides from the tested horizon so each historical cohort is clean
    const cleanBaseInputs = {
        ...inputs,
        scenarioEnabled: false,
        scenario: null,
        variableRatesEnabled: true,
    };

    const cohorts = [];
    for (const startIdx of startIndices) {
        const startHistYear = historicalData[startIdx].year;
        const endHistYear = historicalData[startIdx + windowLengthYears - 1].year;

        const yearRateMap = {};
        let realCompound = 1;
        let nomCompound = 1;
        for (let offset = 0; offset < windowLengthYears; offset++) {
            const histIdx = startIdx + offset;
            yearRateMap[windowStartCalendarYear + offset] = equivRates[histIdx];
            realCompound *= Math.max(0.01, 1 + realRates[histIdx] / 100);
            nomCompound *= Math.max(0.01, 1 + equivRates[histIdx] / 100);
        }
        const realCagr = Math.round((Math.pow(realCompound, 1 / windowLengthYears) - 1) * 1000) / 10;
        const nominalCagr = Math.round((Math.pow(nomCompound, 1 / windowLengthYears) - 1) * 1000) / 10;

        const cohortInputs = inputs.enableBuckets
            ? {
                ...cleanBaseInputs,
                variableRates: scope === 'full'
                    ? { ...(inputs.variableRates || {}), ...yearRateMap }
                    : { ...(inputs.variableRates || {}) },
                surplusVariableRates: { ...(inputs.surplusVariableRates || {}), ...yearRateMap },
            }
            : {
                ...cleanBaseInputs,
                variableRates: { ...(inputs.variableRates || {}), ...yearRateMap },
            };

        let proj;
        try {
            proj = calculateRetirementProjection(cohortInputs);
        } catch {
            continue;
        }

        const projHist = proj?.history || [];
        const endMonth = projHist.length ? projHist[projHist.length - 1].month : 0;
        const endBalance = Math.round((proj?.balanceAtEnd ?? 0) * deflatorAtMonth(endMonth));
        const survived = isPlanFunded(proj);
        const ranOutAtAge = proj?.ranOutAtAge ?? null;
        const balances = projHist.map((h) => Math.max(0, Math.round((h.balance || 0) * deflatorAtMonth(h.month))));

        cohorts.push({
            startYear: startHistYear,
            endHistYear,
            survived,
            ranOutAtAge,
            endBalance,
            realCagr,
            nominalCagr,
            balances,
        });
    }

    if (cohorts.length === 0) return null;

    const totalCohorts = cohorts.length;
    const survivedCount = cohorts.filter((c) => c.survived).length;
    const successRate = Math.round((survivedCount / totalCohorts) * 1000) / 10;

    // Rank worst -> best: depleted earliest first, then lowest end balance
    const ranked = [...cohorts].sort((a, b) => {
        if (a.survived !== b.survived) return a.survived ? 1 : -1;
        if (!a.survived && !b.survived) {
            const ageDiff = (a.ranOutAtAge ?? Infinity) - (b.ranOutAtAge ?? Infinity);
            if (ageDiff !== 0) return ageDiff;
        }
        return a.endBalance - b.endBalance;
    });

    const worstCohort = ranked[0];
    const bestCohort = ranked[ranked.length - 1];
    const medianCohort = ranked[Math.floor(ranked.length / 2)];

    const sortedEnds = cohorts.map((c) => c.endBalance).sort((a, b) => a - b);
    const medianEndBalance = Math.round(percentile(sortedEnds, 50));
    const p10EndBalance = Math.round(percentile(sortedEnds, 10));
    const p90EndBalance = Math.round(percentile(sortedEnds, 90));

    const sortedRealCagrs = cohorts.map((c) => c.realCagr).sort((a, b) => a - b);
    const sortedNomCagrs = cohorts.map((c) => c.nominalCagr).sort((a, b) => a - b);
    const medianRealCagr = Math.round(percentile(sortedRealCagrs, 50) * 10) / 10;
    const medianNominalCagr = Math.round(percentile(sortedNomCagrs, 50) * 10) / 10;
    const planNominalRate = parseFloat(inputs.enableBuckets ? (inputs.bucketSurplusRate ?? inputs.annualReturnRate) : inputs.annualReturnRate) || 0;
    const planRealRate = Math.round((((1 + planNominalRate / 100) / Math.max(0.01, 1 + planInflationPct / 100)) - 1) * 1000) / 10;

    // Build age-aligned percentile fan series
    const baseHist = baseProjection.history;
    const baseEndMonth = baseHist.length ? baseHist[baseHist.length - 1].month : 0;
    const baseAlreadyDeflated = baseProjection.valueView === 'today';
    const baseDeflator = (month) => (baseAlreadyDeflated ? 1 : deflatorAtMonth(month));
    const ages = baseHist.map((h) => Math.round(h.age));
    const baseBalances = baseHist.map((h) => Math.max(0, Math.round((h.balance || 0) * baseDeflator(h.month))));
    const p10Series = [];
    const p50Series = [];
    const p90Series = [];

    for (let i = 0; i < baseHist.length; i++) {
        const vals = cohorts
            .map((c) => (i < c.balances.length ? c.balances[i] : c.balances[c.balances.length - 1] ?? 0))
            .sort((a, b) => a - b);
        p10Series.push(Math.round(percentile(vals, 10)));
        p50Series.push(Math.round(percentile(vals, 50)));
        p90Series.push(Math.round(percentile(vals, 90)));
    }

    const byStartYear = new Map(cohorts.map((c) => [c.startYear, c]));
    const notableEras = NOTABLE_HISTORICAL_ERAS
        .map((era) => {
            const cohort = byStartYear.get(era.year);
            if (!cohort) return null;
            return { ...era, ...cohort };
        })
        .filter(Boolean);

    const rawBand = Number(options.nearPlanBandPct);
    const NEAR_PLAN_BAND_PCT = Number.isFinite(rawBand) && rawBand >= 1 && rawBand <= 50
        ? Math.round(rawBand)
        : readNearPlanBandPct(); // ±X% around baseEndBalance counts as "near plan"

    const baseEndBalance = Math.round((baseProjection.balanceAtEnd ?? 0) * baseDeflator(baseEndMonth));
    const nearLo = baseEndBalance * (1 - NEAR_PLAN_BAND_PCT / 100);
    const nearHi = baseEndBalance * (1 + NEAR_PLAN_BAND_PCT / 100);
    const abovePlanCount = cohorts.filter((c) => c.survived && c.endBalance > nearHi).length;
    const nearPlanCount = cohorts.filter((c) => c.survived && c.endBalance >= nearLo && c.endBalance <= nearHi).length;
    const belowPlanSurvivedCount = survivedCount - abovePlanCount - nearPlanCount;
    const abovePlanPct = Math.round((abovePlanCount / totalCohorts) * 1000) / 10;
    const nearPlanPct = Math.round((nearPlanCount / totalCohorts) * 1000) / 10;
    const belowPlanSurvivedPct = Math.round((belowPlanSurvivedCount / totalCohorts) * 1000) / 10;
    const medianDiffFromPlan = medianEndBalance - baseEndBalance;
    const medianDiffFromPlanPct = baseEndBalance > 0
        ? Math.round((medianDiffFromPlan / baseEndBalance) * 100)
        : null;

    return {
        scope,
        equityWeight,
        windowLengthYears,
        firstStartYear: cohorts[0].startYear,
        lastStartYear: cohorts[cohorts.length - 1].startYear,
        dataLastYear: window.dataLastYear,
        totalCohorts,
        survivedCount,
        failedCount: totalCohorts - survivedCount,
        successRate,
        nearPlanBandPct: NEAR_PLAN_BAND_PCT,
        abovePlanCount,
        abovePlanPct,
        nearPlanCount,
        nearPlanPct,
        belowPlanSurvivedCount,
        belowPlanSurvivedPct,
        medianDiffFromPlan,
        medianDiffFromPlanPct,
        medianEndBalance,
        p10EndBalance,
        p90EndBalance,
        medianRealCagr,
        medianNominalCagr,
        planNominalRate: Math.round(planNominalRate * 10) / 10,
        planRealRate,
        baseEndBalance,
        valueView: usePurchasingPower ? 'today' : 'account',
        worstCohort,
        bestCohort,
        medianCohort,
        cohorts,
        notableEras,
        series: {
            ages,
            base: baseBalances,
            p10: p10Series,
            p50: p50Series,
            p90: p90Series,
            worst: worstCohort.balances,
            best: bestCohort.balances,
        },
    };
}
