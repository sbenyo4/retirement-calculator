/**
 * Formatting utilities for the retirement calculator
 */

const CURRENCY_FORMATTERS = {
    he: new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }),
    en: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }),
};

const NUMBER_FORMATTERS = {
    he: new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 }),
    en: new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }),
};

const PERCENT_FORMATTERS = {
    he: new Intl.NumberFormat('he-IL', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    en: new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
};

const getLangKey = (language) => (language === 'he' ? 'he' : 'en');

/**
 * Returns a cached currency formatter for the given language
 * @param {string} language - 'he' for Hebrew/ILS or 'en' for English/USD
 * @returns {Intl.NumberFormat} Formatter instance
 */
export const createCurrencyFormatter = (language) => CURRENCY_FORMATTERS[getLangKey(language)];

/**
 * Formats a numeric value as currency
 * @param {number} value - The value to format
 * @param {string} language - 'he' for Hebrew/ILS or 'en' for English/USD
 * @returns {string} Formatted currency string
 */
export const formatCurrency = (value, language) => CURRENCY_FORMATTERS[getLangKey(language)].format(value);

/**
 * Formats a number with thousands separators
 * @param {number} value - The value to format
 * @param {string} language - 'he' for Hebrew or 'en' for English
 * @returns {string} Formatted number string
 */
export const formatNumber = (value, language) => NUMBER_FORMATTERS[getLangKey(language)].format(value);

/**
 * Formats a percentage value
 * @param {number} value - The percentage value (e.g., 5 for 5%)
 * @param {string} language - 'he' for Hebrew or 'en' for English
 * @returns {string} Formatted percentage string
 */
export const formatPercentage = (value, language) => PERCENT_FORMATTERS[getLangKey(language)].format(value / 100);
