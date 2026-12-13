import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
});

it('restores only allowed counters after reload and clears only its own record', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sessionStorage.setItem('other', 'unchanged');
    const logger = await import('./logger');
    logger.reportFailure('worker', new Error('private 12345'));
    const key = 'calculator:diagnostics:v1';
    const data = JSON.parse(sessionStorage.getItem(key));
    expect(data).toEqual({ worker: { count: 1, last: expect.any(Number) } });
    data.worker.message = 'private';
    data.unknown = data.worker;
    data.database = { count: 'private', last: 1 };
    sessionStorage.setItem(key, JSON.stringify(data));
    vi.resetModules();
    const restored = await import('./logger');
    expect(restored.getFailures()).toEqual([{ key: 'worker', count: 1, last: data.worker.last }]);
    restored.clearFailures();
    expect(restored.getFailures()).toEqual([]);
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(sessionStorage.getItem('other')).toBe('unchanged');
});

it('keeps counting when session storage is blocked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('sessionStorage', null);
    const logger = await import('./logger');
    logger.reportFailure('render', 'private');
    expect(logger.getFailures()).toMatchObject([{ key: 'render', count: 1 }]);
    logger.clearFailures();
    expect(logger.getFailures()).toEqual([]);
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
