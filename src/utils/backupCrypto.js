/**
 * Encrypted & compressed binary backup container (.rcbak)
 *
 * Binary layout (38-byte header, authenticated as AES-GCM AAD):
 *   [0..3]   Magic bytes: "RCBK" (0x52, 0x43, 0x42, 0x4B)
 *   [4]      Format version: 1
 *   [5]      Flags: bit 0 = gzip compressed (1 = gzip, 0 = raw UTF-8)
 *   [6..9]   PBKDF2 iterations (uint32 big-endian)
 *   [10..25] Random salt (16 bytes)
 *   [26..37] Random AES-GCM IV (12 bytes)
 *   [38..]   AES-256-GCM ciphertext + 16-byte auth tag
 */

const MAGIC = new Uint8Array([0x52, 0x43, 0x42, 0x4b]); // "RCBK"
const FORMAT_VERSION = 1;
const FLAG_GZIP = 1;
const HEADER_LEN = 38;
const SALT_LEN = 16;
const IV_LEN = 12;
const DEFAULT_ITERATIONS = 210_000;

function getCrypto() {
    if (!globalThis.crypto?.subtle) {
        throw new Error('Web Crypto is unavailable');
    }
    return globalThis.crypto;
}

function bytesToReadableStream(bytes) {
    return new ReadableStream({
        start(controller) {
            controller.enqueue(bytes);
            controller.close();
        }
    });
}

async function compressBytes(bytes) {
    if (typeof CompressionStream === 'undefined') {
        return { bytes, compressed: false };
    }
    const stream = bytesToReadableStream(bytes).pipeThrough(new CompressionStream('gzip'));
    const out = await new Response(stream).arrayBuffer();
    return { bytes: new Uint8Array(out), compressed: true };
}

async function decompressBytes(bytes) {
    if (typeof DecompressionStream === 'undefined') {
        throw new Error('DecompressionStream is unavailable in this browser');
    }
    const stream = bytesToReadableStream(bytes).pipeThrough(new DecompressionStream('gzip'));
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
}

async function deriveAesKey(pin, salt, iterations, usages) {
    const cryptoApi = getCrypto();
    const keyMaterial = await cryptoApi.subtle.importKey(
        'raw',
        new TextEncoder().encode(String(pin)),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    return cryptoApi.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt,
            iterations,
            hash: 'SHA-256',
        },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        usages
    );
}

export function isEncryptedBackupBytes(bufferOrBytes) {
    const bytes = bufferOrBytes instanceof Uint8Array
        ? bufferOrBytes
        : new Uint8Array(bufferOrBytes);
    if (bytes.length < HEADER_LEN + 16) return false;
    return (
        bytes[0] === MAGIC[0] &&
        bytes[1] === MAGIC[1] &&
        bytes[2] === MAGIC[2] &&
        bytes[3] === MAGIC[3]
    );
}

export async function encryptBackupPayload(payload, pin, { iterations = DEFAULT_ITERATIONS } = {}) {
    if (!pin || typeof pin !== 'string') {
        throw new Error('PIN is required');
    }
    const cryptoApi = getCrypto();
    const rawBytes = new TextEncoder().encode(JSON.stringify(payload));
    const { bytes: bodyBytes, compressed } = await compressBytes(rawBytes);

    const salt = cryptoApi.getRandomValues(new Uint8Array(SALT_LEN));
    const iv = cryptoApi.getRandomValues(new Uint8Array(IV_LEN));

    const header = new Uint8Array(HEADER_LEN);
    header.set(MAGIC, 0);
    header[4] = FORMAT_VERSION;
    header[5] = compressed ? FLAG_GZIP : 0;
    const view = new DataView(header.buffer);
    view.setUint32(6, iterations, false);
    header.set(salt, 10);
    header.set(iv, 26);

    const key = await deriveAesKey(pin, salt, iterations, ['encrypt']);
    const cipherBuf = await cryptoApi.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: header },
        key,
        bodyBytes
    );
    const cipherBytes = new Uint8Array(cipherBuf);

    const out = new Uint8Array(HEADER_LEN + cipherBytes.length);
    out.set(header, 0);
    out.set(cipherBytes, HEADER_LEN);
    return out;
}

export async function decryptBackupPayload(bufferOrBytes, pin) {
    if (!pin || typeof pin !== 'string') {
        throw new Error('PIN is required');
    }
    const bytes = bufferOrBytes instanceof Uint8Array
        ? bufferOrBytes
        : new Uint8Array(bufferOrBytes);

    if (!isEncryptedBackupBytes(bytes)) {
        throw new Error('Not a valid encrypted backup file');
    }

    const version = bytes[4];
    if (version !== FORMAT_VERSION) {
        throw new Error(`Unsupported backup format version: ${version}`);
    }

    const flags = bytes[5];
    const isGzip = (flags & FLAG_GZIP) !== 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, HEADER_LEN);
    const iterations = view.getUint32(6, false);
    if (iterations < 10_000 || iterations > 2_000_000) {
        throw new Error('Corrupt backup header: invalid KDF iterations');
    }
    const header = bytes.slice(0, HEADER_LEN);
    const salt = bytes.slice(10, 26);
    const iv = bytes.slice(26, 38);
    const ciphertext = bytes.slice(HEADER_LEN);

    const cryptoApi = getCrypto();
    const key = await deriveAesKey(pin, salt, iterations, ['decrypt']);

    let plainBuf;
    try {
        plainBuf = await cryptoApi.subtle.decrypt(
            { name: 'AES-GCM', iv, additionalData: header },
            key,
            ciphertext
        );
    } catch {
        const err = new Error('WRONG_PIN');
        err.code = 'WRONG_PIN';
        throw err;
    }

    const plainBytes = isGzip
        ? await decompressBytes(new Uint8Array(plainBuf))
        : new Uint8Array(plainBuf);

    const jsonText = new TextDecoder().decode(plainBytes);
    return JSON.parse(jsonText);
}
