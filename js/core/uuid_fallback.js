/* crypto.randomUUID exists only on secure pages (https, localhost). A phone that
   opens the app from the computer's address on the home network has just
   getRandomValues, so the ids are made from that there. */
export function randomUUID(source = globalThis.crypto) {
  const b = source.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const hex = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

if (globalThis.crypto && !globalThis.crypto.randomUUID) globalThis.crypto.randomUUID = () => randomUUID();
