/**
 * Application constants for the retirement calculator
 */

export const SIMULATION_TYPES = {
    MONTE_CARLO: 'monte_carlo',
    CONSERVATIVE: 'conservative',
    OPTIMISTIC: 'optimistic'
};

/**
 * Default input values for new profiles/users
 */
export const DEFAULT_INPUTS = {
    currentAge: 30,
    retirementStartAge: 50,
    retirementEndAge: 67,
    currentSavings: 0,
    taxExemptSavings: 0,
    initialRealGain: 0,
    initialRealGainFromHistory: true,
    monthlyContribution: 0,
    monthlyNetIncomeDesired: 4000,
    annualReturnRate: 5,
    taxRate: 25,
    birthdate: '',
    manualAge: false,
    lifeEvents: [],
    variableRatesEnabled: false,
    variableRates: {},
    safeVariableRates: {},
    surplusVariableRates: {},
    enableBuckets: false,
    pensionIncomeSources: [],
    includePensionInProjection: false,
    contributionYears: 35,
    bucketSafeRate: 0,
    bucketSurplusRate: 0,
    bucketSafeTaxRate: null,       // null = inherit general taxRate; number (e.g. 15, 0) = override for Safe Bucket
    bucketSafeTaxMode: 'real',     // 'real' (CPI-indexed 25%) | 'nominal' (unindexed shekel 15%)
    bucketSafeAmount: null,
    bucketSafeDrawMode: 'weak',
    bucketSafeWeakOrder: 'chronological',
    bucketSafeRefill: false,
    bucketSafeRefillTaxable: true,
    inflationRate: 0,
    targetEndBalance: '',
    withdrawalStrategy: 'fixed',
    withdrawalPercentage: 4,
    additionalYearlyIncome: [],
    yearlyIncomeOverrides: {},
    // Per-year income switched off with the × in the income field (kept so it can be switched back on)
    yearlyIncomeOverridesParked: {},
    scenarioEnabled: false,
    scenario: {
        type: 'crash',
        startYear: null,         // null → modal will default to retirementStartYear
        crashDepth: -40,
        recoveryYears: 5,
        recoveryShape: 'linear', // 'linear' | 'v' | 'u'  (only used in rate mode)
        recoveryMode: 'rate',    // 'rate' = rate recovers to base | 'value' = geo mean = targetAvgRate
        targetAvgRate: null,     // null → falls back to annualReturnRate in value mode
        affectsSafeBucket: false // when true, safe bucket rate also crashes
    }
};

/**
 * Age validation limits
 */
export const AGE_LIMITS = {
    MIN: 0,
    MAX: 120
};

/**
 * Local storage keys
 */
export const STORAGE_KEYS = {
    CALCULATION_MODE: 'calculationMode',
    AI_PROVIDER: 'aiProvider',
    AI_MODEL: 'aiModel',
    SIMULATION_TYPE: 'simulationType',
    getApiKeyOverride: (provider) => `apiKeyOverride_${provider}`,
    getProfiles: (userId) => userId ? `retirementProfiles_${userId}` : 'retirementProfiles_guest'
};

/**
 * Calculation modes
 */
export const CALCULATION_MODES = {
    MATHEMATICAL: 'mathematical',
    AI: 'ai',
    SIMULATIONS: 'simulations',
    COMPARE: 'compare'
};

/**
 * Withdrawal strategies for retirement decumulation
 */
export const WITHDRAWAL_STRATEGIES = {
    FIXED: 'fixed',           // Fixed monthly amount (current behavior)
    FOUR_PERCENT: 'fourPercent', // 4% rule - withdraw 4% of initial balance yearly
    PERCENTAGE: 'percentage', // Fixed percentage of current balance
    DYNAMIC: 'dynamic',       // Adjust based on market conditions
    INTEREST_ONLY: 'interestOnly', // Withdraw only the monthly interest
    GUARDRAILS: 'guardrails', // Guyton-Klinger guardrails — adjust based on portfolio withdrawal rate
    VPW: 'vpw',              // Variable Percentage Withdrawal — balance / months remaining
    CAPE: 'cape'             // CAPE-based — withdrawal rate tied to Shiller P/E (market valuation)
};

// Life Events Types
export const EVENT_TYPES = {
    ONE_TIME_INCOME: 'oneTimeIncome',
    ONE_TIME_EXPENSE: 'oneTimeExpense',
    INCOME_CHANGE: 'incomeChange',
    EXPENSE_CHANGE: 'expenseChange'
};

/**
 * Default withdrawal strategy settings
 */
export const DEFAULT_WITHDRAWAL_SETTINGS = {
    strategy: WITHDRAWAL_STRATEGIES.FIXED,
    percentageRate: 4,        // For percentage strategy
    dynamicFloor: 0.8,        // Minimum 80% of base in bad years
    dynamicCeiling: 1.2       // Maximum 120% of base in good years
};
