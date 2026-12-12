import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createWorkerChannel } from './workerChannel';

// Minimal fake Worker: records posted messages; the test replies manually.
class FakeWorker {
    constructor() {
        this.posted = [];
        this.terminated = false;
        FakeWorker.instances.push(this);
    }
    postMessage(msg) { this.posted.push(msg); }
    terminate() { this.terminated = true; }
    reply(data) { this.onmessage?.({ data }); }
    crash(message = 'boom') { this.onerror?.({ message }); }
}
FakeWorker.instances = [];

beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

const make = () => createWorkerChannel(() => new FakeWorker());

describe('createWorkerChannel', () => {
    it('keeps a job pending across progress events and ignores progress after cancellation', () => {
        const channel = make();
        const done = vi.fn();
        const progress = vi.fn();
        channel.run({ type: 'simulation' }, done, vi.fn(), progress);
        const worker = FakeWorker.instances[0];
        const { requestId } = worker.posted[0];
        worker.reply({ requestId, progress: 10 });
        expect(progress).toHaveBeenCalledWith(10);
        expect(done).not.toHaveBeenCalled();
        channel.cancel();
        worker.reply({ requestId, progress: 50 });
        expect(progress).toHaveBeenCalledOnce();
        expect(worker.terminated).toBe(true);
    });

    it('delivers the result of the job it posted', () => {
        const channel = make();
        const onResult = vi.fn();
        expect(channel.run({ type: 'x' }, onResult, vi.fn())).toBe(true);
        const w = FakeWorker.instances[0];
        w.reply({ requestId: w.posted[0].requestId, result: 42 });
        expect(onResult).toHaveBeenCalledWith(42);
    });

    it('cancels a stale in-flight job instead of queueing behind it', () => {
        const channel = make();
        const first = vi.fn();
        const second = vi.fn();
        channel.run({ type: 'slow' }, first, vi.fn());
        const w1 = FakeWorker.instances[0];
        channel.run({ type: 'fresh' }, second, vi.fn());

        expect(w1.terminated).toBe(true);           // stale job stopped
        const w2 = FakeWorker.instances[1];          // fresh worker spawned
        expect(w2.posted[0].type).toBe('fresh');
        w1.reply({ requestId: w1.posted[0].requestId, result: 'stale' });
        w2.reply({ requestId: w2.posted[0].requestId, result: 'fresh' });
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledWith('fresh');
    });

    it('reuses the same worker when the previous job already finished', () => {
        const channel = make();
        channel.run({ type: 'a' }, vi.fn(), vi.fn());
        const w = FakeWorker.instances[0];
        w.reply({ requestId: w.posted[0].requestId, result: 1 });
        channel.run({ type: 'b' }, vi.fn(), vi.fn());
        expect(FakeWorker.instances).toHaveLength(1);
        expect(w.terminated).toBe(false);
    });

    it('cancel() stops a busy worker and ignores its late result', () => {
        const channel = make();
        const onResult = vi.fn();
        channel.run({ type: 'a' }, onResult, vi.fn());
        const w = FakeWorker.instances[0];
        channel.cancel();
        expect(w.terminated).toBe(true);
        w.reply({ requestId: w.posted[0].requestId, result: 1 });
        expect(onResult).not.toHaveBeenCalled();
    });

    it('reports worker crashes to the in-flight job and gives up after two', () => {
        const channel = make();
        const onError = vi.fn();
        channel.run({ type: 'a' }, vi.fn(), onError);
        FakeWorker.instances[0].crash('first');
        expect(onError).toHaveBeenCalledWith('first');
        channel.run({ type: 'b' }, vi.fn(), vi.fn());
        FakeWorker.instances[1].crash('second');
        // Caller must fall back to synchronous execution
        expect(channel.run({ type: 'c' }, vi.fn(), vi.fn())).toBe(false);
    });

    it('returns false when Worker is unavailable', () => {
        vi.stubGlobal('Worker', undefined);
        expect(make().run({ type: 'a' }, vi.fn(), vi.fn())).toBe(false);
    });
});
