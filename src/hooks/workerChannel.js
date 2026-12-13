import { reportFailure } from '../utils/logger';

/**
 * A single-job channel over a dedicated Web Worker.
 *
 * - At most one job is in flight. When a new job arrives while another is still running,
 *   the stale job is cancelled by terminating the worker (a heavy Monte Carlo would otherwise
 *   keep the worker busy and delay the fresh request) and a new worker is spawned.
 * - `run` returns false when no worker is available (no Worker support, or the worker crashed
 *   twice) so the caller can fall back to synchronous execution.
 *
 * @param {() => Worker} createWorker - factory; must contain the literal
 *   `new Worker(new URL('...', import.meta.url), { type: 'module' })` so Vite bundles it.
 */
export function createWorkerChannel(createWorker) {
    let worker = null;
    let pending = null;
    let failures = 0;
    let seq = 0;

    const terminate = () => {
        if (worker) {
            try { worker.terminate(); } catch { /* ignore */ }
        }
        worker = null;
    };

    const spawn = () => {
        try {
            worker = createWorker();
        } catch (error) {
            reportFailure('worker', error);
            worker = null;
            return null;
        }
        if (!worker) return null;
        worker.onmessage = (e) => {
            const { requestId, result, error } = e.data || {};
            if (!pending || pending.id !== requestId) return; // stale / cancelled
            if (typeof e.data.progress === 'number') {
                pending.onProgress?.(e.data.progress);
                return;
            }
            const job = pending;
            pending = null;
            if (error) {
                reportFailure('worker', error);
                job.onError(error);
            } else job.onResult(result);
        };
        worker.onerror = (e) => {
            reportFailure('worker', e);
            failures += 1;
            const job = pending;
            pending = null;
            terminate();
            // Flush the in-flight job so callers don't hang forever
            if (job) job.onError(e?.message || 'Worker error');
        };
        return worker;
    };

    return {
        isAvailable() {
            return typeof Worker !== 'undefined' && failures < 2;
        },
        run(message, onResult, onError, onProgress) {
            if (typeof Worker === 'undefined' || failures >= 2) return false;
            if (pending) {
                // Cancel the stale job instead of queueing behind it
                pending = null;
                terminate();
            }
            if (!worker && !spawn()) return false;
            const id = ++seq;
            pending = { id, onResult, onError, onProgress };
            try {
                worker.postMessage({ ...message, requestId: id });
            } catch (err) {
                reportFailure('worker', err);
                pending = null;
                onError(err?.message || 'Failed to post to worker');
            }
            return true;
        },
        /** Abort the in-flight job (if any): drop its callbacks and stop the busy worker. */
        cancel() {
            if (!pending) return;
            pending = null;
            terminate();
        },
        dispose() {
            pending = null;
            terminate();
        },
    };
}

export const createSimulationWorker = () => new Worker(
    new URL('../workers/simulation.worker.js', import.meta.url),
    { type: 'module' }
);
