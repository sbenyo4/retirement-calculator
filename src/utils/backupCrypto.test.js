import { describe, it, expect } from 'vitest';
import {
    encryptBackupPayload,
    decryptBackupPayload,
    isEncryptedBackupBytes,
} from './backupCrypto';

describe('backupCrypto', () => {
    const samplePayload = {
        version: 2,
        exportedAt: '2026-11-30T20:00:00.000Z',
        profiles: [
            {
                name: 'פרישה מוקדמת',
                data: {
                    currentAge: 42,
                    retirementStartAge: 55,
                    variableRates: { 2027: 6.5, 2028: 5.0 },
                    safeVariableRates: { 2040: 3.5 },
                    lifeEvents: [{ id: '1', name: 'דירה', amount: 250000 }],
                },
            },
        ],
        settings: { fourPercentMode: 'net', familyStatus: 'married' },
        budgetItems: { items: Array.from({ length: 40 }, (_, i) => ({ id: i, name: `סעיף ${i}`, amount: 500 })) },
    };

    it('encrypts, compresses, and decrypts a backup payload with the matching PIN', async () => {
        const rawLen = new TextEncoder().encode(JSON.stringify(samplePayload)).length;
        const encrypted = await encryptBackupPayload(samplePayload, '1234', { iterations: 10_000 });

        expect(isEncryptedBackupBytes(encrypted)).toBe(true);
        // Compressed + 38B header + 16B tag should be noticeably smaller than raw JSON
        expect(encrypted.length).toBeLessThan(rawLen);

        const decrypted = await decryptBackupPayload(encrypted, '1234');
        expect(decrypted).toEqual(samplePayload);
    });

    it('rejects decryption with WRONG_PIN when PIN does not match', async () => {
        const encrypted = await encryptBackupPayload(samplePayload, '4321', { iterations: 10_000 });
        await expect(decryptBackupPayload(encrypted, '9999')).rejects.toMatchObject({ code: 'WRONG_PIN' });
    });

    it('rejects tampered header bytes via AES-GCM AAD', async () => {
        const encrypted = await encryptBackupPayload(samplePayload, '1234', { iterations: 10_000 });
        const tampered = new Uint8Array(encrypted);
        tampered[5] ^= 1; // flip gzip flag in header
        await expect(decryptBackupPayload(tampered, '1234')).rejects.toMatchObject({ code: 'WRONG_PIN' });
    });

    it('returns false from isEncryptedBackupBytes for plain JSON files', () => {
        const plainJson = new TextEncoder().encode(JSON.stringify(samplePayload));
        expect(isEncryptedBackupBytes(plainJson)).toBe(false);
    });

    it('rejects corrupt header with out-of-bounds KDF iterations', async () => {
        const encrypted = await encryptBackupPayload(samplePayload, '1234', { iterations: 10_000 });
        const corrupt = new Uint8Array(encrypted);
        new DataView(corrupt.buffer).setUint32(6, 50_000_000, false);
        await expect(decryptBackupPayload(corrupt, '1234')).rejects.toThrow(/invalid KDF iterations/i);
    });
});
