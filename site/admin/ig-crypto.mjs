// Locks the owner's planned posts with the admin password (PBKDF2-SHA256 -> AES-256-GCM, the format of upcoming.json).
// Runs in the browser and in Node. No imports.
const ITER = 600000;
const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const keyFrom = async (password, salt, iterations) => {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};
export async function lockBytes(bytes, password, iter = ITER) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt, iter), bytes));
  return { v: 1, iter, salt: toB64(salt), iv: toB64(iv), data: toB64(data) };
}
export async function unlockBytes(file, password) {
  const key = await keyFrom(password, fromB64(file.salt), file.iter);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(file.iv) }, key, fromB64(file.data)));
}
export const lock = (value, password, iter) => lockBytes(new TextEncoder().encode(JSON.stringify(value)), password, iter);
export const unlock = async (file, password) => JSON.parse(new TextDecoder().decode(await unlockBytes(file, password)));
