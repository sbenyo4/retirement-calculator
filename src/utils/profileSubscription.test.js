import { afterEach, expect, it, vi } from 'vitest';
import { onSnapshot } from 'firebase/firestore';
import { onProfilesSnapshot } from './db';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn() }));

afterEach(() => {
    vi.resetAllMocks();
    vi.useRealTimers();
});

it('waits for the server even if the first cache snapshot is empty and ignores metadata-only updates', () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    onSnapshot.mockReturnValue(stop);
    const ready = vi.fn();
    const fail = vi.fn();
    const unsubscribe = onProfilesSnapshot('user', ready, fail);
    const [, options, receive] = onSnapshot.mock.calls[0];
    expect(options.includeMetadataChanges).toBe(true);
    receive({ metadata: { fromCache: true }, docs: [] });
    expect(ready).not.toHaveBeenCalled();
    const server = { metadata: { fromCache: false }, docs: [], docChanges: () => [] };
    receive(server);
    receive(server);
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith([]);
    receive({ ...server, docs: [{ id: 'p1', data: () => ({ name: 'Plan' }) }], docChanges: () => [{}] });
    expect(ready).toHaveBeenLastCalledWith([{ id: 'p1', name: 'Plan' }]);
    vi.advanceTimersByTime(25000);
    expect(fail).not.toHaveBeenCalled();
    unsubscribe();
    expect(stop).toHaveBeenCalledOnce();
});

it('reports a stalled startup and cancels the timeout when leaving', () => {
    vi.useFakeTimers();
    onSnapshot.mockReturnValue(vi.fn());
    const fail = vi.fn();
    const stop = onProfilesSnapshot('user', vi.fn(), fail);
    vi.advanceTimersByTime(20000);
    expect(fail).toHaveBeenCalledOnce();
    stop();
    onProfilesSnapshot('user', vi.fn(), fail)();
    vi.advanceTimersByTime(20000);
    expect(fail).toHaveBeenCalledOnce();
});
