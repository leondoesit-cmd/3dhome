export function fixtureForLightDrag(light, selection) {
  const group = light.parent;
  const item = group?.userData.item;
  return light.isSpotLight && group?.fixture && item &&
    (selection?.ref === item || selection?.refs?.includes(item)) ? group : null;
}

// Spread pending updates over drag frames. A null box requests the whole map
// and subsumes any nearby parts added before the redraw.
export function dragShadowQueue() {
  let pending = new Map();
  const fixtures = new WeakMap();
  return {
    add(shadow, box, fixture) {
      if (!box) pending.set(shadow, null);
      else if (!pending.has(shadow)) pending.set(shadow, box.clone());
      else pending.get(shadow)?.union(box);
      if (fixture) fixtures.set(shadow, fixture);
      else fixtures.delete(shadow);
    },
    take(paced, startFullBatch) {
      if (!pending.size) return pending;
      if (!paced) {
        const batch = pending;
        pending = new Map();
        return batch;
      }
      let first = pending.keys().next().value;
      // A new whole-scene refresh can reach distant windows. Start with the
      // fixture the pointer is moving, then keep the queue in arrival order.
      if (startFullBatch) for (const shadow of pending.keys()) {
        if (!fixtures.has(shadow)) continue;
        first = shadow;
        break;
      }
      const batch = new Map([[first, pending.get(first)]]);
      pending.delete(first);
      // Keep both beams of a dragged fixture in step. Leave unrelated maps
      // paced separately and cap each frame at two maps for multi-head lights.
      const fixture = fixtures.get(first);
      if (fixture) for (const [shadow, box] of pending) {
        if (fixtures.get(shadow) !== fixture) continue;
        batch.set(shadow, box);
        pending.delete(shadow);
        break;
      }
      return batch;
    },
    get size() { return pending.size; },
  };
}
