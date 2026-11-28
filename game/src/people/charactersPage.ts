import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { quality } from '../core/config';
import { loadAssets, loadHeroModel, makeManager } from '../core/assets';
import { Environment } from '../world/environment';
import { PostFX } from '../core/postfx';
import { loadCharacter, loadManifest, type CharacterInstance, type ClipName, type Variant } from './characters';

/**
 * Dev page /characters.html: one Rocketbox avatar under the game's own sky, sun and post-processing,
 * next to the game car for scale. URL flags (also for headless screenshots):
 *   ?avatar=<id>  ?variant=full|512|lod  ?clip=idle|look|walk|run  ?auto=0 (no idle→walk→run cycle)
 *   ?move=1 (walk across the ground at the clip's real speed, shows foot sliding)  ?cam=game|close
 */
const params = new URLSearchParams(location.search);

function setProgress(f: number) {
  const bar = document.getElementById('loading-bar');
  if (bar) bar.style.width = `${Math.round(f * 100)}%`;
}

async function main() {
  const renderer = new THREE.WebGLRenderer({ antialias: quality.tier !== 'low', powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = quality.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  document.getElementById('app')!.appendChild(renderer.domElement);

  const [assets, manifest] = await Promise.all([loadAssets(makeManager((f) => setProgress(f * 0.7)), renderer), loadManifest()]);
  const scene = new THREE.Scene();
  const env = new Environment(scene, renderer, assets);
  env.follow(new THREE.Vector3());

  // sidewalk-textured ground, so foot sliding and contact shadows are easy to see
  const tex = (t: THREE.Texture) => { const c = t.clone(); c.repeat.set(12, 12); c.needsUpdate = true; return c; };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({
    map: tex(assets.tex.sidewalk_c), normalMap: tex(assets.tex.sidewalk_n), roughness: 0.9,
  }));
  ground.receiveShadow = true;
  scene.add(ground);

  // the game car next to the character, for scale
  loadHeroModel().then((g) => {
    g.scene.position.set(2.2, 0, 1);
    g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
    scene.add(g.scene);
  }).catch((e) => console.warn('car model', e));

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 400);
  const controls = new OrbitControls(camera, renderer.domElement);
  const post = new PostFX(renderer, scene, camera);
  const setCam = (kind: string) => {
    if (kind === 'close') { camera.position.set(0.6, 1.6, 2.4); controls.target.set(0, 1.1, 0); }
    else if (kind === 'head') { camera.position.set(0.5, 2.1, -1.6); controls.target.set(0, 1.6, 0.3); } // the chase cam's view of the head
    else if (kind === 'profile') { camera.position.set(-7, 1.0, 0); controls.target.set(0, 0.9, 0); } // side-on, for foot sliding
    else { camera.position.set(0.7, 1.75, -3.6); controls.target.set(0, 1.25, 1.5); } // over the shoulder, from behind
    controls.update();
  };
  setCam(params.get('cam') ?? 'side');

  // ---- state ----
  let avatarId = params.get('avatar') ?? manifest.avatars.find((a) => a.player)!.id;
  let variant = (params.get('variant') as Variant) ?? (quality.tier === 'high' ? 'full' : '512');
  let clip: ClipName = (params.get('clip') as ClipName) ?? 'idle';
  let auto = params.get('auto') !== '0' && !params.get('clip');
  let move = params.get('move') === '1';
  let ch: CharacterInstance | null = null;
  let autoT = 0;
  let pos = 0;

  async function show() {
    const info = manifest.avatars.find((a) => a.id === avatarId)!;
    const tpl = await loadCharacter(info, variant, renderer.capabilities.getMaxAnisotropy());
    if (ch) scene.remove(ch.root);
    ch = tpl.instantiate();
    scene.add(ch.root);
    ch.play(clip, 0);
    render();
  }

  // ---- panel ----
  const panel = document.getElementById('ch-panel')!;
  function render() {
    const info = manifest.avatars.find((a) => a.id === avatarId)!;
    const speed = manifest.clips[`${info.sex}_${clip}`].speed;
    panel.innerHTML = `
      <div class="row"><b>Characters</b><small>${quality.tier}</small></div>
      <div class="row"><select id="ch-avatar">${manifest.avatars.map((a) => `<option value="${a.id}" ${a.id === avatarId ? 'selected' : ''}>${a.id}${a.player ? ' (player)' : ''}</option>`).join('')}</select>
        <select id="ch-variant">${['full', '512', 'lod'].map((v) => `<option ${v === variant ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="row">${(['idle', 'look', 'walk', 'run', 'sprint'] as ClipName[]).map((c) => `<button data-clip="${c}" class="${c === clip ? 'on' : ''}">${c}</button>`).join('')}</div>
      <div class="row"><button id="ch-auto" class="${auto ? 'on' : ''}">auto</button><button id="ch-move" class="${move ? 'on' : ''}">move</button>
        <button data-cam="side">behind</button><button data-cam="close">close</button><button data-cam="profile">profile</button></div>
      <div id="ch-stats">${info.height.toFixed(2)} m · ${variant === 'lod' ? info.lodTris : info.tris} tris · ${clip} ${speed.toFixed(2)} m/s</div>`;
    panel.querySelector<HTMLSelectElement>('#ch-avatar')!.onchange = (e) => { avatarId = (e.target as HTMLSelectElement).value; show(); };
    panel.querySelector<HTMLSelectElement>('#ch-variant')!.onchange = (e) => { variant = (e.target as HTMLSelectElement).value as Variant; show(); };
    panel.querySelectorAll<HTMLButtonElement>('[data-clip]').forEach((b) => b.onclick = () => { auto = false; setClip(b.dataset.clip as ClipName); });
    panel.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((b) => b.onclick = () => setCam(b.dataset.cam!));
    panel.querySelector<HTMLButtonElement>('#ch-auto')!.onclick = () => { auto = !auto; autoT = 0; render(); };
    panel.querySelector<HTMLButtonElement>('#ch-move')!.onclick = () => { move = !move; pos = 0; render(); };
  }
  function setClip(c: ClipName) { clip = c; ch?.play(c); render(); }

  await show();
  setProgress(1);
  document.getElementById('loading')?.classList.add('done');
  setTimeout(() => document.getElementById('loading')?.remove(), 450);

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight); post.setSize(innerWidth, innerHeight);
  });

  const AUTO: [ClipName, number][] = [['idle', 3], ['walk', 4], ['run', 4]];
  const clock = new THREE.Clock();
  let frames = 0, acc = 0;
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (auto) {
      autoT += dt;
      const total = AUTO.reduce((s, [, d]) => s + d, 0);
      let t = autoT % total;
      for (const [c, d] of AUTO) { if (t < d) { if (c !== clip) setClip(c); break; } t -= d; }
    }
    if (ch) {
      ch.update(dt);
      // walk along +Z at the speed the clip was recorded with, wrap around
      const speed = move ? manifest.clips[`${ch.template.info.sex}_${clip}`].speed : 0;
      pos = speed > 0 ? ((pos + speed * dt + 6) % 12) - 6 : pos;
      ch.root.position.z = pos;
    }
    controls.update();
    renderer.info.reset();
    post.render(dt);
    frames++; acc += dt;
    if (acc > 0.5) {
      const s = document.getElementById('ch-stats');
      if (s) s.dataset.perf = `${Math.round(frames / acc)} fps · ${renderer.info.render.calls} calls · ${renderer.info.render.triangles} tris`;
      document.title = s?.dataset.perf ?? document.title;
      frames = 0; acc = 0;
    }
  });
}

main().catch((e) => {
  console.error(e);
  const t = document.getElementById('loading-text');
  if (t) t.textContent = String(e);
});
