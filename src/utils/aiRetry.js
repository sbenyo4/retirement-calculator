import { logger } from './logger';

/**
 * Retry configuration
 */
export const RETRY_CONFIG = {
    maxRetries: 3,
    initialDelayMs: 1000,
    maxDelayMs: 10000,
    backoffMultiplier: 2,
    timeoutMs: 60000, // Increased to 60 seconds timeout per request
};

/**
 * Determines if an error is retryable
 * @param {Error} error - The error to check
 * @returns {boolean} - True if the error is retryable
 */
export function isRetryableError(error) {
    const message = error.message?.toLowerCase() || '';
    const status = error.status || error.statusCode;

    // Network errors are retryable
    if (message.includes('network') || message.includes('fetch') ||
        message.includes('econnrefused') || message.includes('enotfound') ||
        message.includes('timeout') || message.includes('econnreset') ||
        message.includes('socket')) {
        return true;
    }

    // Server errors (5xx) are retryable
    if (status >= 500 && status < 600) {
        return true;
    }

    // Rate limit (429) is retryable with backoff
    if (status === 429 || message.includes('429') || message.includes('rate limit')) {
        return true;
    }

    // Specific transient errors
    if (message.includes('temporarily') || message.includes('overloaded') ||
        message.includes('capacity') || message.includes('try again')) {
        return true;
    }

    return false;
}

/**
 * Wraps a promise with a timeout
 * @param {Promise} promise - The promise to wrap
 * @param {number} timeoutMs - Timeout in milliseconds
 * @returns {Promise} - The wrapped promise
 */
function withTimeout(promise, timeoutMs) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error(`Request timeout after ${timeoutMs}ms`));
        }, timeoutMs);

        promise
            .then(value => {
                clearTimeout(timer);
                resolve(value);
            })
            .catch(err => {
                clearTimeout(timer);
                reject(err);
            });
    });
}

/**
 * Executes a function with retry logic and exponential backoff
 * @param {Function} fn - Async function to execute
 * @param {Object} options - Retry options
 * @returns {Promise} - Result of the function
 */
export async function withRetry(fn, options = {}) {
    const {
        maxRetries = RETRY_CONFIG.maxRetries,
        initialDelayMs = RETRY_CONFIG.initialDelayMs,
        maxDelayMs = RETRY_CONFIG.maxDelayMs,
        backoffMultiplier = RETRY_CONFIG.backoffMultiplier,
        timeoutMs = RETRY_CONFIG.timeoutMs,
        onRetry = null,
        shouldRetry = null, // optional override: (error) => boolean
    } = options;

    let lastError;
    let delay = initialDelayMs;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            // Wrap the function call with timeout
            return await withTimeout(fn(), timeoutMs);
        } catch (error) {
            lastError = error;

            // Don't retry if it's the last attempt or error is not retryable
            const retryable = shouldRetry ? shouldRetry(error) : isRetryableError(error);
            if (attempt === maxRetries || !retryable) {
                throw error;
            }

            // Calculate delay with jitter (0-10% random addition to prevent thundering herd)
            const jitter = delay * (Math.random() * 0.1);
            const actualDelay = Math.min(delay + jitter, maxDelayMs);

            logger.warn(`Retry attempt ${attempt + 1}/${maxRetries} after ${actualDelay}ms. Error: ${error.message}`);

            // Call onRetry callback if provided
            if (onRetry) {
                onRetry(attempt + 1, error, actualDelay);
            }

            // Wait before retrying
            await new Promise(resolve => setTimeout(resolve, actualDelay));

            // Increase delay for next attempt
            delay = Math.min(delay * backoffMultiplier, maxDelayMs);
        }
    }

    throw lastError;
}
