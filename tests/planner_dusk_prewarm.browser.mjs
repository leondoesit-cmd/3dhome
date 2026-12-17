import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../tools/browser_harness.mjs';

const gpu = process.env.MF_BROWSER_GPU === '1' ? { timeout: 300000 } : { skip: 'Run with MF_BROWSER_GPU=1' };

test('an interrupted idle shader warm-up resumes before dusk', gpu, async () => {
  const page = await openPage({ width: 1280, height: 900 });
  try {
    await page.goto('/');
    await page.eval(async () => {
      const g = await import('/js/generator.js'), { S } = await import('/js/state.js');
      const { executeCommand } = await import('/js/commands/executor.js');
      executeCommand(g.apartmentGenerateCommand, { size: 'large', replace: true, replaceInfrastructure: true, infrastructure: false, seed: 3 },
        { domain: 'planner', state: S }, { history: false });
      S.workspace.backdrop = 'site';
      window.__setViewMode('3d');
      return true;
    });
    await page.waitUntil(async () => {
      const v = await import('/js/view3d.js'), { S } = await import('/js/state.js');
      return v.has3D() && v.getRenderer()?.initialized && !S.dirty3D;
    }, { ms: 60000, what: 'apartment built in 3D' });
    await page.eval(async () => {
      const v = await import('/js/view3d.js'), { S } = await import('/js/state.js');
      const { schedulePrewarm } = await import('/js/view3d/lighting.js');
      const renderer = v.getRenderer(), device = renderer.backend.device;
      const realCompile = renderer.compileAsync, realSync = device.createRenderPipeline;
      const probe = window.__duskProbe = { view: v, sync: 0, held: null, resumed: false };
      const pause = new Promise(resolve => { probe.release = resolve; });
      renderer.compileAsync = function (object, ...args) {
        const result = realCompile.call(this, object, ...args), run = v.prewarmRun;
        if (run?.mesh !== object) return result;
        if (!probe.held) {
          probe.held = run;
          return Promise.all([pause, result]).then(([, value]) => value);
        }
        if (run !== probe.held && object === v.stars) probe.resumed = true;
        return result;
      };
      device.createRenderPipeline = function (...args) { probe.sync++; return realSync.apply(this, args); };
      probe.restore = () => { renderer.compileAsync = realCompile; device.createRenderPipeline = realSync; };
      S.hour = 13; v.applyEnv();
      v.set_starsWarm(null);
      schedulePrewarm();
      return true;
    });
    await page.waitUntil(() => !!window.__duskProbe.held, { ms: 60000, what: 'a hidden shader compile started' });
    await page.eval(() => {
      const v = window.__duskProbe.view, cam = v.getOrbitCamera();
      v.setOrbitCamera({ theta: cam.theta + 0.02, phi: cam.phi, radius: cam.radius });
    });
    await page.waitUntil(() => window.__duskProbe.held.stop, { what: 'the orbit nudge interrupted warm-up' });
    await page.eval(() => window.__duskProbe.release());
    await page.waitUntil(() => {
      const p = window.__duskProbe;
      return p.resumed && !!p.view.starsWarm && !p.view.prewarmRun;
    }, { ms: 90000, what: 'another idle run warmed the star field' });
    const result = await page.eval(async () => {
      const v = await import('/js/view3d.js'), { S } = await import('/js/state.js');
      const frame = () => new Promise(requestAnimationFrame), probe = window.__duskProbe;
      try {
        probe.sync = 0;
        for (const h of [16, 17, 17.5, 18, 18.5, 19, 20]) { S.hour = h; v.applyEnv(); for (let i = 0; i < 3; i++) await frame(); }
        await v.getRenderer().backend.device.queue.onSubmittedWorkDone();
        return { starsVisible: v.stars.visible, builtAtDusk: probe.sync };
      } finally { probe.restore(); }
    });
    assert.equal(result.starsVisible, true);
    assert.equal(result.builtAtDusk, 0, `dusk and night built ${result.builtAtDusk} pipelines on the spot`);
  } finally { await page.close(); }
});
