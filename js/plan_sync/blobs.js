import { sha256 } from "../core/sha256.js";

// Connection-scoped content cache. References are admitted only after their
// bytes have been verified. A fresh handshake starts with an empty cache.
async function identify(text) {
  const digest = crypto.subtle
    ? await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))
    : sha256(text);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}

function transform(value, convert) {
  if (typeof value === "string" && value.length >= 16384) return convert(value);
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    if (value.length >= 4096 && value.every(Number.isFinite)) {
      const text = JSON.stringify(value);
      if (text.length >= 16384) return convert(text,true);
    }
    return value.map(v=>transform(v,convert));
  }
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,transform(v,convert)]));
}

export function createBlobChannel() {
  const sent = new Map(), received = new Map();
  const maxChars = 2 * 1024 * 1024;
  let sentChars = 0, receivedChars = 0;
  let resetNext = false;
  return {
    async encode(data) {
      // Rotate at a packet boundary so every reference in one packet is
      // resolvable, even when a single scene is larger than the cache.
      const reset = resetNext;
      const blobs = {}, jobs = [];
      const payload = transform(data,(text,numeric)=>{
        const ref = numeric ? {$numbers:true} : {};
        if (!sent.has(text)) {
          sentChars += text.length;
          const job = identify(text).then(id=>{
            blobs[id] = text;
            return id;
          });
          sent.set(text,job);
        }
        jobs.push(sent.get(text).then(id=>{ref.$blob = id;}));
        return ref;
      });
      await Promise.all(jobs);
      resetNext = sentChars >= maxChars;
      if (resetNext) {
        sent.clear();
        sentChars = 0;
      }
      return {payload,blobs,reset};
    },
    async decode({payload,blobs,reset}) {
      if (reset) {
        received.clear();
        receivedChars = 0;
      }
      for (const [id,value] of Object.entries(blobs)) {
        if (typeof value !== "string" || await identify(value) !== id) throw Error("Invalid plan content");
        if (!received.has(id)) receivedChars += value.length;
        received.set(id,value);
      }
      function expand(value) {
        if (!value || typeof value !== "object") return value;
        if (Object.hasOwn(value,"$blob") && Object.keys(value).length === (value.$numbers ? 2 : 1)) {
          if (!received.has(value.$blob)) throw Error("Missing plan content");
          const text = received.get(value.$blob);
          if (!value.$numbers) return text;
          const numbers = JSON.parse(text);
          if (!Array.isArray(numbers) || !numbers.every(Number.isFinite)) throw Error("Invalid geometry");
          return numbers;
        }
        for (const key of Object.keys(value)) value[key] = expand(value[key]);
        return value;
      }
      try {
        return expand(structuredClone(payload));
      } finally {
        if (receivedChars >= maxChars) {
          received.clear();
          receivedChars = 0;
        }
      }
    }
  };
}
