/* A spatial document replaces the whole flat geometry. Empty lists are
   authored deletions. MEP belongs to the enclosing scene. */
export function floorList(scene, key) {
  if (key === "mep") return scene?.mep;
  const spatial = scene?.spatial ?? scene;
  if (key === "instances") return spatial?.instances ?? spatial?.items;
  if (key === "rooms") return spatial?.rooms ?? spatial?.roomMeta;
  return spatial?.[key];
}

export function sceneLists(scene) {
  return {
    nodes: floorList(scene, "nodes") ?? [],
    walls: floorList(scene, "walls") ?? [],
    wallTypes: floorList(scene, "wallTypes") ?? [],
    wallDefaults: floorList(scene, "wallDefaults") ?? {},
    acceptedAngles: floorList(scene, "acceptedAngles") ?? {},
    openings: floorList(scene, "openings") ?? [],
    items: floorList(scene, "instances") ?? [],
    rooms: floorList(scene, "rooms") ?? {},
    markers: floorList(scene, "markers") ?? [],
    slabOpenings: floorList(scene, "slabOpenings") ?? [],
    annotations: floorList(scene, "annotations") ?? [],
    surveyFeatures: floorList(scene, "surveyFeatures") ?? [],
    wallCons: floorList(scene, "wallCons") ?? [],
    roomCons: floorList(scene, "roomCons") ?? [],
    planVars: floorList(scene, "planVars") ?? [],
    cabinetPresets: floorList(scene, "cabinetPresets") ?? [],
    mep: floorList(scene, "mep") ?? {},
  };
}

/* Undo pools closed floors by identity. Copy just the affected branches and
   keep existing aliases in sync so clearing a list cannot revive stale pieces. */
export function replaceFloorItems(scene, items) {
  if (items === floorList(scene, "instances")) return scene;
  const next = { ...scene };
  if (scene.spatial) {
    next.spatial = { ...scene.spatial };
    if ("instances" in scene.spatial || !("items" in scene.spatial)) next.spatial.instances = items;
    if ("items" in scene.spatial) next.spatial.items = items;
  }
  if ("instances" in scene) next.instances = items;
  if ("items" in scene || (!scene.spatial && !("instances" in scene))) next.items = items;
  return next;
}

/* The design-option array belongs to undo snapshots too. Replace only the
   options and floors whose pieces changed, including their saved active floor. */
export function updateStoredFloorItems(workspace, update) {
  function updatedScene(scene) {
    if (!scene) return scene;
    const items = floorList(scene, "instances");
    return replaceFloorItems(scene, update(items));
  }
  for (const floor of workspace?.floors || []) {
    if (!floor?.scene || floor.id === workspace.activeFloor) continue;
    const scene = updatedScene(floor.scene);
    if (scene !== floor.scene) floor.scene = scene;
  }
  let changed = false;
  const options = workspace?.designOptions?.map(option => {
    if (!option?.floors) return option;
    const floors = option.floors.map(floor => {
      const scene = updatedScene(floor?.scene);
      return scene === floor?.scene ? floor : { ...floor, scene };
    });
    if (floors.every((floor, index) => floor === option.floors[index])) return option;
    changed = true;
    return { ...option, floors };
  });
  if (changed) workspace.designOptions = Object.freeze(options);
}
