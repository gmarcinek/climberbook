/** Random hex id (32 chars for 16 bytes) from the Web Crypto API; works in the browser and in Node. */
export function randomHex(bytes = 16): string {
  const values = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('');
}
