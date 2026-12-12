import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
});

it('reports only fixed categories and counters in production', async () => {
    vi.stubEnv('PROD', true);
    const output = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { reportFailure } = await import('./logger');
    reportFailure('database', new Error('private financial data'));
    reportFailure('database', { private: 'profile' });
    reportFailure('not a safe category', 'private');
    expect(output.mock.calls).toEqual([
        ['[calculator] database #1'], ['[calculator] database #2'], ['[calculator] runtime #1'],
    ]);
});
