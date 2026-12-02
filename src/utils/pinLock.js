const PIN_PATTERN = /^\d{4,8}$/;
const PIN_HASH_ITERATIONS = 210_000;
const MIN_PIN_ITERATIONS = 100_000;
const MAX_PIN_ITERATIONS = 1_000_000;
const PIN_HASH_BYTES = 32;
const PIN_SALT_BYTES = 16;

function getCrypto() {
    if (!globalThis.crypto?.subtle) {
        throw new Error('Web Crypto is unavailable');
    }
    return globalThis.crypto;
}

function toBase64(bytes) {
    let binary = '';
    bytes.forEach(byte => {
        binary += String.fromCharCode(byte);
    });
    return btoa(binary);
}

function fromBase64(value) {
    const binary = atob(value);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function derivePinHash(pin, salt, iterations) {
    const cryptoApi = getCrypto();
    const keyMaterial = await cryptoApi.subtle.importKey(
        'raw',
        new TextEncoder().encode(pin),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const bits = await cryptoApi.subtle.deriveBits(
        {
            name: 'PBKDF2',
            salt,
            iterations,
            hash: 'SHA-256'
        },
        keyMaterial,
        PIN_HASH_BYTES * 8
    );
    return new Uint8Array(bits);
}

function equalBytes(left, right) {
    if (left.length !== right.length) return false;
    let diff = 0;
    for (let index = 0; index < left.length; index++) {
        diff |= left[index] ^ right[index];
    }
    return diff === 0;
}

export function isValidPin(pin) {
    return PIN_PATTERN.test(pin || '');
}

export async function createPinLock(pin) {
    if (!isValidPin(pin)) {
        throw new Error('PIN must contain 4 to 8 digits');
    }

    const cryptoApi = getCrypto();
    const salt = cryptoApi.getRandomValues(new Uint8Array(PIN_SALT_BYTES));
    const hash = await derivePinHash(pin, salt, PIN_HASH_ITERATIONS);

    return {
        version: 1,
        algorithm: 'PBKDF2-SHA-256',
        iterations: PIN_HASH_ITERATIONS,
        salt: toBase64(salt),
        hash: toBase64(hash)
    };
}

export async function verifyPinLock(pin, pinLock) {
    if (!isValidPin(pin) || !pinLock?.salt || !pinLock?.hash) return false;

    const iterations = pinLock.iterations === undefined ? PIN_HASH_ITERATIONS : Number(pinLock.iterations);
    if (!Number.isInteger(iterations) || iterations < MIN_PIN_ITERATIONS || iterations > MAX_PIN_ITERATIONS) {
        return false;
    }

    try {
        const salt = fromBase64(pinLock.salt);
        const expectedHash = fromBase64(pinLock.hash);
        if (salt.length === 0 || expectedHash.length !== PIN_HASH_BYTES) return false;
        const actualHash = await derivePinHash(pin, salt, iterations);
        return equalBytes(actualHash, expectedHash);
    } catch {
        return false;
    }
}
