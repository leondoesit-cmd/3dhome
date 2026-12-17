// Capture the missing textures of a synchronous mesh build. A nested build
// owns its own dependencies, including a temporary mesh used for measurement.
let capturedMisses;
let misses = 0;

export function textureMisses() {
  return misses;
}

export function noteTextureMiss(key = null) {
  misses++;
  capturedMisses?.add(key);
}

export function captureTextureMisses(build) {
  const previous = capturedMisses, keys = new Set();
  capturedMisses = keys;
  try {
    return { result: build(), keys };
  } finally {
    capturedMisses = previous;
  }
}

export function matchesTextureRefresh(misses, completed) {
  if (!misses?.size || !completed.size) return false;
  if (misses.has(null) || completed.has(null)) return true;
  for (const key of completed) if (misses.has(key)) return true;
  return false;
}

export function announceTextureReady(textureKey) {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("customTextureLoaded", { detail: { textureKey } }));
}
