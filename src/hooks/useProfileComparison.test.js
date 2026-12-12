import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useProfileComparison } from './useProfileComparison';
import { compareProjections } from '../utils/compareProjections';

const plans = [
    { id: 'a', name: 'First', data: { currentSavings: 700000 } },
    { id: 'b', name: 'Second', data: { currentSavings: 800000 } },
];
const context = { pensionIncomeSources: [], pensionMaslekaSummary: { large: true } };
afterEach(() => vi.unstubAllGlobals());

it('cancels obsolete comparisons, reuses results on rename and disposes the worker on exit', () => {
    const workers = [];
    vi.stubGlobal('Worker', class {
        constructor() { workers.push(this); }
        postMessage(message) { this.message = message; }
        terminate() { this.disposed = true; }
        respond(balanceAtEnd) {
            this.onmessage({ data: { requestId: this.message.requestId, result: [{ balanceAtEnd }] } });
        }
    });
    const { result, rerender } = renderHook(({ ids, profiles }) =>
        useProfileComparison(ids.length > 0, ids, profiles, context),
    { initialProps: { ids: ['a'], profiles: plans } });
    expect(workers[0].message.type).toBe('compare');
    expect(workers[0].message.payload[0]).not.toHaveProperty('pensionMaslekaSummary');
    rerender({ ids: ['b'], profiles: plans });
    expect(workers[0].disposed).toBe(true);
    act(() => workers[0].respond(100));
    expect(result.current[0]).toMatchObject({ id: 'b', pending: true, results: null });
    act(() => workers[1].respond(200));
    rerender({ ids: ['b'], profiles: [plans[0], { ...plans[1], name: 'Renamed' }] });
    expect(result.current[0]).toMatchObject({ name: 'Renamed', pending: false, results: { balanceAtEnd: 200 } });
    expect(workers).toHaveLength(2);
    rerender({ ids: [], profiles: plans });
    expect(workers[1].disposed).toBe(true);
    expect(result.current).toEqual([]);
});

it('falls back without workers and isolates invalid profiles', async () => {
    vi.stubGlobal('Worker', undefined);
    const profiles = [plans[0], { ...plans[1], data: { retirementStartAge: 90, retirementEndAge: 60 } }];
    const { result } = renderHook(() => useProfileComparison(true, ['a', 'b'], profiles, context));
    await waitFor(() => expect(result.current[0].pending).toBe(false));
    const [first, second] = result.current;
    expect(first.results.balanceAtEnd).toBe(compareProjections([first.inputs])[0].balanceAtEnd);
    expect(second.results).toBeNull();
});
