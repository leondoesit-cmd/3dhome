import assert from "node:assert/strict";
import test from "node:test";
import { openPage } from "../tools/browser_harness.mjs";

async function holdMaterialColors(page, ids) {
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${((ids) => {
    localStorage.setItem("home3d_start_done", "1");
    localStorage.setItem("home3d_viewmode", "plan");
    const fetchMap = window.fetch.bind(window);
    const gates = new Map(), seen = new Set(), release = new Map();
    for (const id of ids) gates.set(id, new Promise(resolve => release.set(id, resolve)));
    window.finishProbe = { seen, release };
    window.fetch = async (url, ...args) => {
      const match = typeof url === "string" && /\/([^/]+)\/color_[12]k\.webp$/.exec(url);
      if (match && gates.has(match[1])) {
        seen.add(match[1]);
        await gates.get(match[1]);
      }
      return fetchMap(url, ...args);
    };
  }).toString()})(${JSON.stringify(ids)})` });
}

test("late furniture and wall textures refresh their own meshes and materials",
  process.env.MF_BROWSER_GPU === "1" ? { timeout: 90000 } : { skip: "Requires hardware Chrome with MF_BROWSER_GPU=1" },
  async () => {
    const page = await openPage({ width: 1200, height: 850, lang: "en" });
    try {
      await page.goto("/");
      await page.evalWithTimeout(60000, async () => {
        const { S } = await import("/js/state.js");
        const ui = await import("/js/ui.js"), view = await import("/js/view3d.js");
        const { THREE } = await import("/js/three_lazy.js");
        const { pbrLoadsPending } = await import("/js/pbr_material.js");
        const { structureTexturePending } = await import("/js/view3d/items_layers.js");
        document.querySelector("#start-screen").hidden = true;
        window.__setViewMode("3d");
        await view.init3D();
        await (await import("/js/gpu.js")).ready(view.getRenderer());

        const pixels = color => {
          const image = Object.assign(document.createElement("canvas"), { width: 4, height: 4 });
          const context = image.getContext("2d");
          context.fillStyle = color;
          context.fillRect(0, 0, 4, 4);
          return image;
        };
        const urls = new Map([["a", "#a43a48"], ["b", "#377162"], ["wall", "#536ead"]]
          .map(([id, color]) => [id, pixels(color).toDataURL()]));
        const url = id => urls.get(id);
        const pending = new Map(), load = THREE.TextureLoader.prototype.load;
        const testSources = new Set(urls.values());
        THREE.TextureLoader.prototype.load = function (source, complete, ...args) {
          if (!testSources.has(source)) return load.call(this, source, complete, ...args);
          if (pending.has(source)) return pending.get(source).texture;
          const texture = new THREE.Texture();
          pending.set(source, { texture, complete });
          return texture;
        };
        const nodes = [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 600 }, { x: 0, z: 600 }];
        const walls = nodes.map((_, a) => ({ id: a + 1, a, b: (a + 1) % 4, height: 270, thickness: 12 }));
        walls[0].tex = url("wall");
        const chair = (id, x) => ({ id, type: "chair", x, z: 240, w: 48, d: 48, h: 85 });
        await ui.applyData({ idc: 100, nodes, walls, items: [chair(30, 150), chair(31, 300), chair(32, 450)] });
        S.items.find(it => it.id === 30).tex = url("a");
        S.items.find(it => it.id === 31).tex = url("b");
        S.dirty3D = true;
        view.ensureBuilt();
        const probe = window.textureProbe = {
          flush: view.ensureBuilt,
          structure: () => view.getDynGroup().children.find(g => g.userData.layerRoot === "structure"),
          structureNeeds: id => structureTexturePending(new Set([pending.get(url(id)).texture])),
          wall: () => probe.structure().children.find(g => g.userData.wall === S.walls[0])?.children
            .find(o => o.userData.wallLayer && !o.userData.wallLayer.capOnly),
          item: id => view.itemCache.get(id)?.g,
          settled: id => view.itemCache.get(id)?.missingTextures.size === 0,
          status: () => ({
            pending: [...urls].filter(([, source]) => pending.has(source)).map(([id]) => id),
            dirty: S.dirty3D, queued: S.items3D.size, pbr: pbrLoadsPending(), cached: [...view.itemCache.keys()],
          }),
          ready: () => !S.dirty3D && !S.items3D.size && !pbrLoadsPending() && probe.item(32) &&
            ["a", "b", "wall"].every(id => pending.has(url(id))),
          finish(id, color) {
            const { texture, complete } = pending.get(url(id));
            texture.image = pixels(color);
            texture.needsUpdate = true;
            complete(texture);
          },
        };
      });
      try {
        await page.waitUntil(() => window.textureProbe.ready(), { ms: 30000, what: "the fixture's three deferred bitmap loads" });
      } catch (error) {
        throw new Error(JSON.stringify(await page.eval(() => window.textureProbe.status())), { cause: error });
      }
      assert.deepEqual(await page.eval(() => {
        const p = window.textureProbe;
        p.flush();
        return [p.structureNeeds("a"), p.structureNeeds("wall")];
      }), [false, false]);
      assert.deepEqual(await page.eval(() => {
        const p = window.textureProbe;
        p.flush();
        p.before = { a: p.item(30), b: p.item(31), clean: p.item(32), structure: p.structure() };
        p.finish("a", "#a43a48");
        p.flush();
        return [p.item(30) !== p.before.a, p.structure() === p.before.structure, p.item(31) === p.before.b, p.item(32) === p.before.clean,
          p.item(30).children.some(mesh => mesh.material?.map)];
      }), [true, true, true, true, true]);
      await page.waitUntil(() => window.textureProbe.settled(30), { what: "the first chair's generated bump map" });
      await page.eval(() => {
        const p = window.textureProbe;
        p.flush();
        p.updatedA = p.item(30);
        p.beforeB = { item: p.item(31), structure: p.structure() };
        p.finish("b", "#377162");
      });
      await page.waitUntil(() => {
        const p = window.textureProbe;
        return p.item(31) !== p.beforeB.item && p.settled(31);
      }, { what: "the second chair's color and bump maps" });
      assert.deepEqual(await page.eval(() => {
        const p = window.textureProbe;
        return [p.structure() === p.beforeB.structure, p.item(30) === p.updatedA, p.item(32) === p.before.clean,
          p.item(31).children.some(mesh => mesh.material?.bumpMap)];
      }), [true, true, true, true]);
      await page.eval(() => {
        const p = window.textureProbe;
        p.updatedB = p.item(31);
        p.wallBefore = p.wall();
        p.wallGeometry = p.wall()?.geometry;
        p.finish("wall", "#536ead");
      });
      await page.waitUntil(() => !!window.textureProbe.wall()?.material.map);
      assert.deepEqual(await page.eval(() => {
        const p = window.textureProbe;
        return [p.structure() === p.beforeB.structure, p.wall() === p.wallBefore, p.wall().geometry === p.wallGeometry,
          p.item(30) === p.updatedA, p.item(31) === p.updatedB, p.item(32) === p.before.clean];
      }), [true, true, true, true, true, true]);
      assert.deepEqual(page.consoleErrors, []);
    } finally {
      await page.close();
    }
  });

test("late surface finishes retain the scene and geometry in 3D",
  process.env.MF_BROWSER_GPU === "1" ? { timeout: 90000 } : { skip: "Requires hardware Chrome with MF_BROWSER_GPU=1" },
  async () => {
    const page = await openPage({ width: 1200, height: 850, lang: "en" });
    try {
      const finishes = ["floor_wood", "ceiling_paint", "ground_lawn", "roof_clay_tile"];
      await holdMaterialColors(page, finishes);
      await page.goto(process.env.MF_GL ? "/?forceWebGL" : "/");
      await page.evalWithTimeout(60000, async () => {
        const { S } = await import("/js/state.js");
        const ui = await import("/js/ui.js"), view = await import("/js/view3d.js");
        const { roofFromWalls } = await import("/js/roof.js");
        const nodes = [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 600 }, { x: 0, z: 600 }];
        const walls = nodes.map((_, a) => ({ id: a + 1, a, b: (a + 1) % 4, height: 270, thickness: 12 }));
        await ui.applyData({ idc: 10, nodes, walls, items: [] });
        Object.assign(S, { floorTex: "wood", showCeiling: true, invisibleRoof: false, roof: roofFromWalls(walls, nodes), dirty3D: true });
        window.__setViewMode("3d");
        await view.init3D();
        await (await import("/js/gpu.js")).ready(view.getRenderer());
        view.ensureBuilt();
        const dyn = view.getDynGroup(), probe = window.finishProbe;
        const mesh = role => dyn.children.find(g => g.userData.layerRoot === "structure")?.children
          .find(o => o.userData.role === role) || dyn.children.find(o => o.userData.role === role);
        const roles = ["floor", "ceiling", "ground", "roof"];
        probe.before = roles.map(role => ({ role, object: mesh(role), geometry: mesh(role)?.geometry, material: mesh(role)?.material }));
        probe.updated = i => mesh(roles[i])?.material.userData.pbrMaterial;
        probe.same = i => {
          const { role, object, geometry, material } = probe.before[i];
          return [mesh(role) === object, mesh(role).geometry === geometry, mesh(role).material !== material];
        };
        probe.rebuild = () => { S.dirty3D = true; view.ensureBuilt(); };
      });
      await page.waitUntil(() => window.finishProbe.seen.size === 4, { what: "the four PBR color requests" });
      assert.deepEqual(await page.eval(() => window.finishProbe.before.map(({ material }) =>
        !!material && !material.userData.pbrMaterial)), [true, true, true, true]);
      for (const [index, id] of finishes.entries()) {
        await page.eval((i, name) => {
          const probe = window.finishProbe;
          probe.index = i;
          probe.expected = name;
          probe.release.get(name)();
        }, index, id);
        await page.waitUntil(() => window.finishProbe.updated(window.finishProbe.index) === window.finishProbe.expected, {
          what: `the ${id} replacement`, ms: 20000,
        });
        assert.deepEqual(await page.eval(i => window.finishProbe.same(i), index), [true, true, true]);
      }
      await page.eval(() => window.finishProbe.rebuild());
      assert.deepEqual(await page.eval(() => window.finishProbe.before.map((_, i) => window.finishProbe.updated(i))), finishes);
      assert.deepEqual(page.consoleErrors, []);
    } finally {
      await page.close();
    }
  });

test("late PBR wall finishes update short walls, shadow copies, and faded walls",
  process.env.MF_BROWSER_GPU === "1" ? { timeout: 90000 } : { skip: "Requires hardware Chrome with MF_BROWSER_GPU=1" },
  async () => {
    const page = await openPage({ width: 1280, height: 900, lang: "en" });
    try {
      await holdMaterialColors(page, ["lime_wash", "red_heritage_brick"]);
      await page.goto(process.env.MF_GL ? "/?forceWebGL" : "/");
      await page.evalWithTimeout(60000, async () => {
        const { S } = await import("/js/state.js");
        const ui = await import("/js/ui.js"), view = await import("/js/view3d.js");
        const { setCutStyle, setNearCut } = await import("/js/wall_view.js");
        const { pbrLoadsPending } = await import("/js/pbr_material.js");
        const nodes = [], walls = [];
        for (let z = 0; z < 5; z++) for (let x = 0; x < 5; x++) {
          const a = nodes.length;
          nodes.push({ x: x * 350, z: z * 350 });
          if (x) walls.push({ id: walls.length + 1, a: a - 1, b: a, height: 270, thickness: 12 });
          if (z) walls.push({ id: walls.length + 1, a: a - 5, b: a, height: 270, thickness: 12 });
        }
        await ui.applyData({ idc: 100, nodes, walls, cutaway: { on: false } });
        window.__setViewMode("3d");
        await view.init3D();
        const renderer = view.getRenderer();
        await (await import("/js/gpu.js")).ready(renderer);
        const probe = window.finishProbe;
        const draw = renderer._renderObjectDirect;
        renderer._renderObjectDirect = function (object, material, scene, ...args) {
          if (scene === view.getMainScene() && !scene.overrideMaterial) {
            if (object.name === "Cutaway display batch") probe.sawBatch = true;
            if (probe.stubFaces?.includes(object) && material.userData.pbrMaterial === "lime_wash") probe.sawUpdatedStub = true;
          }
          return draw.call(this, object, material, scene, ...args);
        };
        setNearCut(true);
        view.toggleEdit3D(true);
        view.setOrbitCamera({ theta: 0.35, phi: 0.85, radius: 2300, target: { x: 600, y: 70, z: 680 } });
        probe.build = (style, finish) => {
          setCutStyle(style);
          for (const wall of S.walls) wall.tex = "mat:" + finish;
          S.dirty3D = true;
          view.ensureBuilt();
          const groups = view.structureRoot.children.filter(g => g.userData.wall);
          probe.root = view.structureRoot;
          probe.faces = groups.map(wall => wall.children.find(m => m.userData.wallLayer));
          probe.fades = probe.faces.filter(mesh => mesh.userData.seeBase);
          probe.stubFaces = view.stubRoot.children.filter(g => g.visible).flatMap(g => g.children.map(wall => wall.children[0]));
          probe.shadows = groups.map(wall => view.shadowStandIns.get(wall)?.children[0]).filter(Boolean);
        };
        probe.ready = () => !pbrLoadsPending();
        probe.matches = (list, id) => !!list.length && list.every(m => m.material.userData.pbrMaterial === id);
        probe.retained = () => probe.root === view.structureRoot;
        probe.showWalls = () => { setNearCut(false); view.toggleEdit3D(false); };
        probe.build("stub", "lime_wash");
      });
      await page.waitUntil(() => window.finishProbe.sawBatch && window.finishProbe.seen.has("lime_wash"),
        { what: "short walls using their fallback batches", ms: 20000 });
      await page.eval(() => window.finishProbe.release.get("lime_wash")());
      await page.waitUntil(() => {
        const p = window.finishProbe;
        return p.sawUpdatedStub && p.matches(p.faces, "lime_wash");
      }, { what: "PBR wall finishes on the original live short-wall meshes", ms: 20000 });
      assert.deepEqual(await page.eval(() => {
        const p = window.finishProbe;
        return [p.retained(), p.matches(p.stubFaces, "lime_wash"), p.matches(p.shadows, "lime_wash")];
      }), [true, true, true]);

      await page.eval(() => window.finishProbe.build("fade", "red_heritage_brick"));
      const fadeCount = await page.eval(() => window.finishProbe.fades.length);
      assert.ok(fadeCount > 0);
      await page.eval(() => window.finishProbe.release.get("red_heritage_brick")());
      await page.waitUntil(() => {
        const p = window.finishProbe;
        return p.ready() && p.matches(p.fades, "red_heritage_brick");
      }, { what: "the PBR finish on the faded walls", ms: 20000 });
      assert.deepEqual(await page.eval(() => {
        const p = window.finishProbe;
        return [p.retained(), p.matches(p.shadows, "red_heritage_brick"), p.fades.every(mesh =>
          mesh.material.transparent && !mesh.material.depthWrite && mesh.material.opacity < 0.2 &&
          mesh.userData.seeBase?.userData.pbrMaterial === "red_heritage_brick")];
      }), [true, true, true]);
      await page.eval(() => window.finishProbe.showWalls());
      await page.waitUntil(() => window.finishProbe.fades.every(mesh => !mesh.userData.seeBase),
        { what: "the faded walls to return to full opacity" });
      assert.equal(await page.eval(() => {
        const p = window.finishProbe;
        return p.retained() && p.matches(p.fades, "red_heritage_brick") &&
          p.fades.every(mesh => mesh.parent.visible && !mesh.material.transparent && mesh.material.depthWrite);
      }), true);
      assert.deepEqual(page.consoleErrors, []);
    } finally {
      await page.close();
    }
  });
