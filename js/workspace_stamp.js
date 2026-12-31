/* What a preview compares to tell whether the plan changed meanwhile. The open
   floor also keeps a stored copy of itself, which every automatic save
   rewrites: that is no change. The live walls and pieces are compared by the
   caller. */
export function workspaceStamp(workspace) {
  if (!workspace?.floors) return workspace;
  const { activeFloor, floors } = workspace;
  return { ...workspace, floors: floors.map(f => f.id === activeFloor ? { ...f, scene: null } : f) };
}
