import { afterEach, describe, expect, it, vi } from 'vitest';
import { runRetirementAgeSearch } from './readinessWorker';

describe('retirement age worker', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('passes budget display preferences to the worker and disposes it when aborted', async () => {
        let message;
        const terminate = vi.fn();
        vi.stubGlobal('Worker', class {
            postMessage(data) { message = data; }
            terminate = terminate;
        });
        const controller = new AbortController();
        const pending = runRetirementAgeSearch({ currentAge: 50, pensionMaslekaSummary: { unused: true } },
            {}, null, { signal: controller.signal });
        expect(message).toMatchObject({
            inputs: { currentAge: 50 },
            budgetPreferences: { targetRatio: 0.75, inflateBudget: false },
        });
        expect(message.inputs).not.toHaveProperty('pensionMaslekaSummary');
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(terminate).toHaveBeenCalledOnce();
    });
});
