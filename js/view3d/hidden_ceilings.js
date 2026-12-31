// A hidden ceiling still needs its geometry for daylight, physics and picking.
// During the Planner render it belongs to the shadow cameras only.
const ceilingChildren = new WeakMap();

export function renderWithHiddenCeilingShadows(root, shadowLayer, render) {
  if (!root?.visible) return render();
  let cached = ceilingChildren.get(root);
  if (!cached || cached.count !== root.children.length) {
    cached = {
      count: root.children.length,
      meshes: root.children.filter(object => object.userData.role === "ceilingHidden"),
    };
    ceilingChildren.set(root, cached);
  }
  const mask = 1 << shadowLayer;
  const changed = [];
  try {
    for (const ceiling of cached.meshes) {
      if (ceiling.parent !== root || !ceiling.visible ||
          ceiling.material.opacity !== 0 || ceiling.material.depthWrite) continue;
      changed.push(ceiling, ceiling.layers.mask);
      ceiling.layers.mask = mask;
    }
    return render();
  } finally {
    for (let index = 0; index < changed.length; index += 2) {
      changed[index].layers.mask = changed[index + 1];
    }
  }
}

/* Are the ceilings drawn, or only casting shadows? Seen from outside they are
   off unless the switch is on, so the rooms stay open to the camera. Somebody
   walking stands under them: without one the room ended in open sky. Invisible
   roof is the explicit way to look up at the sky from inside. */
export function ceilingDrawn(state, walking) {
  return !!state.showCeiling || (!!walking && !state.invisibleRoof);
}
