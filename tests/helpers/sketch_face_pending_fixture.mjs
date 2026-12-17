function frontRectangle(id, corners, firstPoint, firstEdge, offset) {
  return {
    id, plane: "front", offset,
    points: corners.map(([x, y], i) => ({ id: firstPoint + i, x, y })),
    entities: corners.map((_, i) => ({
      id: firstEdge + i, type: "line", a: firstPoint + i, b: firstPoint + (i + 1) % corners.length,
    })),
    constraints: [],
  };
}

export const sketchFacePendingFixture = {
  bossSketch: frontRectangle("profile", [[0, 0], [4, 0], [4, 3], [0, 3]], 1, 10, 0),
  bossDepth: 2,
  pocketSketch: frontRectangle("pocket-sketch", [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]], 21, 30, 2),
  pocketParams: { sketchId: "pocket-sketch", profileEntityIds: [30, 31, 32, 33], endCondition: "blind", direction: "reverse", depth: 1 },
};
