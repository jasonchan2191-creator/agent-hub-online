export const VAULT_VERSION = 1;
export const DEFAULT_ITERATIONS = 600_000;
const MIN_ITERATIONS = 10_000;
const MAX_ITERATIONS = 2_000_000;

const SECRET_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function redactSecrets(text) {
  let out = String(text || "");
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, "[REDACTED]");
  }
  return out;
}

async function deriveAesKey(passphrase, saltBytes, iterations, usage) {
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(String(passphrase || "").trim()),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    [usage]
  );
}

export async function encryptVault(dataObj, passphrase, { iterations = DEFAULT_ITERATIONS } = {}) {
  const cleaned = String(passphrase || "").trim();
  if (!cleaned) throw new Error("加密密碼不能為空。");
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error("PBKDF2 iterations 超出安全範圍。");
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(cleaned, salt, iterations, "encrypt");
  const plaintext = encoder.encode(JSON.stringify(dataObj));
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext
  );
  return {
    v: VAULT_VERSION,
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: new Date().toISOString(),
    count: Array.isArray(dataObj?.messages) ? dataObj.messages.length : 0,
  };
}

export async function decryptVault(envelope, passphrase) {
  const cleaned = String(passphrase || "").trim();
  if (!cleaned) throw new Error("請輸入存取密碼。");
  if (
    !envelope ||
    envelope.v !== VAULT_VERSION ||
    envelope.alg !== "AES-256-GCM" ||
    envelope.kdf !== "PBKDF2-SHA256" ||
    !Number.isInteger(envelope.iterations) ||
    envelope.iterations < MIN_ITERATIONS ||
    envelope.iterations > MAX_ITERATIONS ||
    typeof envelope.salt !== "string" ||
    typeof envelope.iv !== "string" ||
    typeof envelope.ct !== "string"
  ) {
    throw new Error("加密檔案格式無效或已損毀。");
  }
  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    if (salt.length < 16 || iv.length !== 12 || ct.length < 16) {
      throw new Error("Invalid envelope lengths");
    }
    const key = await deriveAesKey(cleaned, salt, envelope.iterations, "decrypt");
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ct
    );
    return JSON.parse(decoder.decode(plainBuf));
  } catch {
    throw new Error("密碼錯誤或檔案已損毀，請重新輸入。");
  }
}

export async function fetchAndDecryptVault(url, passphrase, fetchImpl = fetch, signal = undefined) {
  const sep = url.includes("?") ? "&" : "?";
  const res = await fetchImpl(`${url}${sep}t=${Date.now()}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });
  if (!res.ok) {
    throw new Error(`無法載入加密對話檔（HTTP ${res.status}）。`);
  }
  const envelope = await res.json();
  const data = await decryptVault(envelope, passphrase);
  return { envelope, data };
}
