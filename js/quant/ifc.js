/* IFC4 (ISO 10303-21) writer. Input is a plain model in planner centimetres
   (plan x right, z down); output is metres with Y = -z and Z up, so the IFC
   seen from above reads like the plan. A body is a vertical extrusion of a plan
   polygon, or, for a sloped wall, its elevation extruded across its thickness;
   both are stated in the storey's own coordinates. */

const GUID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/* A stable 22-character IfcGloballyUniqueId for a key (128 bits, so the first
   character is 0-3). */
export function ifcGuid(key) {
  let value = 0n;
  for (let part = 0; part < 4; part++) {
    let h = (2166136261 ^ Math.imul(part + 1, 0x9e3779b1)) >>> 0;
    for (const char of String(key)) h = Math.imul(h ^ char.codePointAt(0), 16777619) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    value = (value << 32n) | BigInt((h ^ (h >>> 13)) >>> 0);
  }
  let out = "";
  for (let i = 0; i < 22; i++) { out = GUID_ALPHABET[Number(value & 63n)] + out; value >>= 6n; }
  return out;
}

export function stepString(value) {
  let out = "", wide = "";
  const flush = () => { if (wide) out += "\\X2\\" + wide + "\\X0\\"; wide = ""; };
  for (const unit of String(value ?? "")) {
    const code = unit.codePointAt(0);
    if (code >= 32 && code < 127) { flush(); out += unit === "'" ? "''" : unit === "\\" ? "\\\\" : unit; }
    else if (code < 32) { flush(); out += " "; }
    else for (let i = 0; i < unit.length; i++) wide += unit.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  flush();
  return "'" + out + "'";
}

function real(n) {
  const v = Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : 0;
  const text = String(v === 0 ? 0 : v);
  if (/e/.test(text)) return v.toFixed(6).replace(/0+$/, "");
  return text.includes(".") ? text : text + ".";
}

/* model: { name, key, timestamp, storeys: [{ id, name, elevation, walls, slabs, spaces, items }] }
   walls: [{ id, name, footprint, height, railing, openings: [{ id, kind, name, footprint, leaf, sill, height, width }],
             outline: null | { origin, tangent, lo, hi, points: [{ s, y }] } }]
   slabs: [{ id, name, footprint, thickness, voids: [{ id, footprint }] }]
   spaces: [{ id, name, longName, footprint, height, estimated, areaM2, perimeterM, volumeM3, finishes }]
   Slabs and spaces may also have holes (interior loops) or cells (disjoint polygons replacing the footprint).
   items: [{ id, name, type, footprint, bottom, height }] */
export function writeIFC(model) {
  const rows = [];
  const add = (type, args) => { rows.push(`#${rows.length + 1}=${type}(${args.join(",")});`); return "#" + rows.length; };
  const list = (refs) => "(" + refs.join(",") + ")";
  const str = stepString;
  const guid = (key) => "'" + ifcGuid(model.key + "/" + key) + "'";
  const point = (...xyz) => add("IFCCARTESIANPOINT", ["(" + xyz.map(real).join(",") + ")"]);
  const direction = (...xyz) => add("IFCDIRECTION", ["(" + xyz.map(real).join(",") + ")"]);
  const up = direction(0, 0, 1);
  const axis = (z) => add("IFCAXIS2PLACEMENT3D", [point(0, 0, z), "$", "$"]);
  const origin = axis(0);
  const person = add("IFCPERSON", ["$", "''", "$", "$", "$", "$", "$", "$"]);
  const organisation = add("IFCORGANIZATION", ["$", str("Home Planner"), "$", "$", "$"]);
  const actor = add("IFCPERSONANDORGANIZATION", [person, organisation, "$"]);
  const application = add("IFCAPPLICATION", [organisation, str("1"), str("Home Planner"), str("HomePlanner")]);
  const stamp = Math.floor((model.timestamp || 0) / 1000);
  const owner = add("IFCOWNERHISTORY", [actor, application, "$", ".ADDED.", "$", "$", "$", String(stamp)]);
  const units = add("IFCUNITASSIGNMENT", [list([["LENGTHUNIT", "METRE"], ["AREAUNIT", "SQUARE_METRE"], ["VOLUMEUNIT", "CUBIC_METRE"], ["PLANEANGLEUNIT", "RADIAN"]]
    .map(([kind, name]) => add("IFCSIUNIT", ["*", "." + kind + ".", "$", "." + name + "."])))]);
  const context = add("IFCGEOMETRICREPRESENTATIONCONTEXT", ["$", str("Model"), "3", "1.E-05", origin, "$"]);
  const body = add("IFCGEOMETRICREPRESENTATIONSUBCONTEXT", [str("Body"), str("Model"), "*", "*", "*", "*", context, "$", ".MODEL_VIEW.", "$"]);
  const place = (relative, z) => add("IFCLOCALPLACEMENT", [relative || "$", z ? axis(z) : origin]);

  const polyline = (polygon, inner = false) => {
    const pts = polygon.filter((p, i) => { const q = polygon[(i + 1) % polygon.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-5; });
    if (pts.length < 3) return null;
    const area = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    if (Math.abs(area) < 1e-8) return null;
    if ((area < 0) !== inner) pts.reverse();
    const refs = pts.map((p) => point(p[0], p[1]));
    return add("IFCPOLYLINE", [list(refs.concat(refs[0]))]);
  };
  /* Polygons in metres, in the plane of `position`, extruded `depth` m along it. */
  const extrude = (polygons, position, depth, holes = []) => {
    if (!(depth > 0)) return null;
    const solids = [];
    for (const polygon of polygons) {
      const curve = polyline(polygon);
      if (!curve) continue;
      const inner = holes.map(hole => polyline(hole, true)).filter(Boolean);
      const profile = inner.length
        ? add("IFCARBITRARYPROFILEDEFWITHVOIDS", [".AREA.", "$", curve, list(inner)])
        : add("IFCARBITRARYCLOSEDPROFILEDEF", [".AREA.", "$", curve]);
      solids.push(add("IFCEXTRUDEDAREASOLID", [profile, position(), up, real(depth)]));
    }
    if (!solids.length) return null;
    const representation = add("IFCSHAPEREPRESENTATION", [body, str("Body"), str("SweptSolid"), list(solids)]);
    return add("IFCPRODUCTDEFINITIONSHAPE", ["$", "$", list([representation])]);
  };
  /* A plan polygon (cm) extruded from z0 (cm) up by `height` cm. */
  const planLoop = points => points.map(p => [p.x / 100, -p.z / 100]);
  const solidShape = (footprint, z0, height, { holes = [], cells } = {}) =>
    extrude((cells || [footprint]).map(planLoop), () => axis(z0 / 100), height / 100, holes.map(planLoop));
  /* A wall's elevation outline (cm) on the face at `lo`, extruded to `hi`. */
  const outlineShape = ({ origin: from, tangent: t, lo, hi, points }) =>
    extrude([points.map((p) => [p.s / 100, p.y / 100])],
      () => add("IFCAXIS2PLACEMENT3D", [point((from.x - t.z * lo) / 100, -(from.z + t.x * lo) / 100, 0), direction(-t.z, -t.x, 0), direction(t.x, -t.z, 0)]),
      (hi - lo) / 100);
  const element = (type, key, name, placement, shape, tail = []) =>
    add(type, [guid(key), owner, str(name), "$", "$", placement, shape, str(key), ...tail]);
  const relate = (type, key, a, b) => add(type, [guid(key), owner, "$", "$", a, b]);
  const properties = (key, name, object, values) => {
    const refs = values.filter(([, v]) => v != null && v !== "").map(([n, v]) => {
      const value = typeof v === "boolean" ? (v ? "IFCBOOLEAN(.T.)" : "IFCBOOLEAN(.F.)") : "IFCLABEL(" + str(v) + ")";
      return add("IFCPROPERTYSINGLEVALUE", [str(n), "$", value, "$"]);
    });
    if (!refs.length) return;
    relate("IFCRELDEFINESBYPROPERTIES", key + "/rel", list([object]), add("IFCPROPERTYSET", [guid(key), owner, str(name), "$", list(refs)]));
  };

  const project = add("IFCPROJECT", [guid("project"), owner, str(model.name), "$", "$", "$", "$", list([context]), units]);
  const sitePlace = place(null, 0);
  const site = add("IFCSITE", [guid("site"), owner, str("Site"), "$", "$", sitePlace, "$", "$", ".ELEMENT.", "$", "$", "$", "$", "$"]);
  const buildingPlace = place(sitePlace, 0);
  const building = add("IFCBUILDING", [guid("building"), owner, str(model.name), "$", "$", buildingPlace, "$", "$", ".ELEMENT.", "$", "$", "$"]);
  relate("IFCRELAGGREGATES", "agg/project", project, list([site]));
  relate("IFCRELAGGREGATES", "agg/site", site, list([building]));
  const storeys = [];
  for (const level of model.storeys) {
    const key = (name) => level.id + "/" + name;
    const levelPlace = place(buildingPlace, level.elevation / 100);
    const storey = add("IFCBUILDINGSTOREY", [guid(key("storey")), owner, str(level.name), "$", "$", levelPlace, "$", "$", ".ELEMENT.", real(level.elevation / 100)]);
    storeys.push(storey);
    const contained = [], spaces = [];
    const local = () => place(levelPlace, 0);
    for (const wall of level.walls) {
      const shape = wall.outline ? outlineShape(wall.outline) : solidShape(wall.footprint, 0, wall.height);
      if (!shape) continue;
      const placement = local();
      const host = element(wall.railing ? "IFCRAILING" : "IFCWALL", key("wall/" + wall.id), wall.name, placement, shape, ["$"]);
      contained.push(host);
      for (const opening of wall.openings || []) {
        const cut = solidShape(opening.footprint, opening.sill, opening.height);
        if (!cut) continue;
        const k = key("opening/" + opening.id);
        const hole = element("IFCOPENINGELEMENT", k, "Opening " + opening.name, place(placement, 0), cut, [".OPENING."]);
        relate("IFCRELVOIDSELEMENT", k + "/voids", host, hole);
        if (opening.kind !== "door" && opening.kind !== "window") continue;
        const leaf = solidShape(opening.leaf, opening.sill, opening.height);
        if (!leaf) continue;
        const filling = element(opening.kind === "door" ? "IFCDOOR" : "IFCWINDOW", k + "/fill", opening.name, local(), leaf,
          [real(opening.height / 100), real(opening.width / 100), "$", "$", "$"]);
        relate("IFCRELFILLSELEMENT", k + "/fills", hole, filling);
        contained.push(filling);
      }
    }
    for (const slab of level.slabs) {
      const shape = solidShape(slab.footprint, -slab.thickness, slab.thickness, slab);
      if (!shape) continue;
      const placement = local();
      const floor = element("IFCSLAB", key("slab/" + slab.id), slab.name, placement, shape, [".FLOOR."]);
      contained.push(floor);
      for (const hole of slab.voids || []) {
        const cut = solidShape(hole.footprint, -slab.thickness - 1, slab.thickness + 2);
        if (!cut) continue;
        const k = key("void/" + slab.id + "/" + hole.id);
        relate("IFCRELVOIDSELEMENT", k + "/voids", floor, element("IFCOPENINGELEMENT", k, "Slab opening", place(placement, 0), cut, [".OPENING."]));
      }
    }
    for (const room of level.spaces) {
      const shape = solidShape(room.footprint, 0, room.height, room);
      if (!shape) continue;
      const k = key("space/" + room.id);
      const space = add("IFCSPACE", [guid(k), owner, str(room.name), "$", "$", local(), shape, str(room.longName), ".ELEMENT.", ".INTERNAL.", "0."]);
      spaces.push(space);
      const quantity = (type, name, value) => value == null ? null : add(type, [str(name), "$", "$", real(value), "$"]);
      const quantities = [quantity("IFCQUANTITYAREA", "NetFloorArea", room.estimated ? null : room.areaM2),
        quantity("IFCQUANTITYLENGTH", "NetPerimeter", room.perimeterM), quantity("IFCQUANTITYLENGTH", "Height", room.height / 100),
        quantity("IFCQUANTITYVOLUME", "NetVolume", room.estimated ? null : room.volumeM3)].filter(Boolean);
      relate("IFCRELDEFINESBYPROPERTIES", k + "/qto/rel", list([space]),
        add("IFCELEMENTQUANTITY", [guid(k + "/qto"), owner, str("Qto_SpaceBaseQuantities"), "$", "$", list(quantities)]));
      if (room.estimated) properties(k + "/estimate", "ModelForge_SpaceMeasurements", space, [["FloorAreaAndVolumeEstimated", true]]);
      properties(k + "/finish", "Pset_SpaceCoveringRequirements", space,
        [["FloorCovering", room.finishes?.floor], ["WallCovering", room.finishes?.wall]]);
    }
    for (const item of level.items) {
      const shape = solidShape(item.footprint, item.bottom, item.height);
      if (!shape) continue;
      contained.push(add("IFCFURNISHINGELEMENT", [guid(key("item/" + item.id)), owner, str(item.name), "$", str(item.type), local(), shape, str(item.id)]));
    }
    if (spaces.length) relate("IFCRELAGGREGATES", key("agg/spaces"), storey, list(spaces));
    if (contained.length) relate("IFCRELCONTAINEDINSPATIALSTRUCTURE", key("contains"), list(contained), storey);
  }
  if (storeys.length) relate("IFCRELAGGREGATES", "agg/building", building, list(storeys));
  const when = new Date(model.timestamp || 0).toISOString().slice(0, 19);
  return ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    `FILE_NAME('home3d.ifc','${when}',(''),(''),'Home Planner','Home Planner','');`, "FILE_SCHEMA(('IFC4'));", "ENDSEC;", "DATA;",
    ...rows, "ENDSEC;", "END-ISO-10303-21;", ""].join("\n");
}
