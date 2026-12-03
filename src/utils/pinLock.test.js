import { describe, expect, it, beforeEach } from 'vitest';
import {
    PIN_LOCKOUT_MS,
    PIN_MAX_ATTEMPTS,
    clearPinLockoutState,
    createPinLock,
    getPinLockoutState,
    isValidPin,
    recordFailedPinAttempt,
    verifyPinLock
} from './pinLock';

describe('PIN lock', () => {
    beforeEach(() => {
        const store = new Map();
        localStorage.getItem.mockImplementation((key) => (store.has(key) ? store.get(key) : null));
        localStorage.setItem.mockImplementation((key, value) => { store.set(key, String(value)); });
        localStorage.removeItem.mockImplementation((key) => { store.delete(key); });
        localStorage.clear.mockImplementation(() => { store.clear(); });
    });

    it('accepts only 4 to 8 digit PINs', () => {
        expect(isValidPin('1234')).toBe(true);
        expect(isValidPin('12345678')).toBe(true);
        expect(isValidPin('123')).toBe(false);
        expect(isValidPin('123456789')).toBe(false);
        expect(isValidPin('12a4')).toBe(false);
    });

    it('stores a salted verifier and validates the correct PIN', async () => {
        const lock = await createPinLock('4826');

        expect(lock.hash).not.toContain('4826');
        expect(lock.salt).toBeTruthy();
        await expect(verifyPinLock('4826', lock)).resolves.toBe(true);
        await expect(verifyPinLock('4827', lock)).resolves.toBe(false);
    });

    it('rejects corrupt base64 or out-of-bounds iterations without throwing', async () => {
        await expect(verifyPinLock('1234', { salt: '!!!not-base64!!!', hash: '@@@', iterations: 210_000 })).resolves.toBe(false);
        await expect(verifyPinLock('1234', { salt: 'AAAA', hash: 'AAAA', iterations: 10 })).resolves.toBe(false);
        await expect(verifyPinLock('1234', { salt: 'AAAA', hash: 'AAAA', iterations: 50_000_000 })).resolves.toBe(false);
    });

    it('persists failed attempts per user, enforces lockout after max attempts, and resets on expiry or clear', () => {
        const uid = 'user-1';
        const t0 = 1_000_000;

        for (let i = 1; i < PIN_MAX_ATTEMPTS; i++) {
            const state = recordFailedPinAttempt(uid, t0 + i * 100);
            expect(state.failedAttempts).toBe(i);
            expect(state.isLockedOut).toBe(false);
            expect(state.lockoutUntil).toBeNull();
        }

        // 5th failed attempt triggers lockout
        const locked = recordFailedPinAttempt(uid, t0 + 1000);
        expect(locked.failedAttempts).toBe(PIN_MAX_ATTEMPTS);
        expect(locked.isLockedOut).toBe(true);
        expect(locked.lockoutUntil).toBe(t0 + 1000 + PIN_LOCKOUT_MS);

        // Persisted state survives reload before expiry
        const persisted = getPinLockoutState(uid, t0 + 5000);
        expect(persisted.failedAttempts).toBe(PIN_MAX_ATTEMPTS);
        expect(persisted.lockoutUntil).toBe(locked.lockoutUntil);

        // Other users are isolated
        expect(getPinLockoutState('user-2', t0 + 5000)).toEqual({ failedAttempts: 0, lockoutUntil: null });

        // Resets after lockout window expires
        const expired = getPinLockoutState(uid, locked.lockoutUntil + 1);
        expect(expired).toEqual({ failedAttempts: 0, lockoutUntil: null });

        // Manual clear removes state
        recordFailedPinAttempt(uid, t0 + 50_000);
        clearPinLockoutState(uid);
        expect(getPinLockoutState(uid, t0 + 50_100)).toEqual({ failedAttempts: 0, lockoutUntil: null });
    });
});
