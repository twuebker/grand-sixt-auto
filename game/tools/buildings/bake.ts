// The bake page for tools/build-buildings.mjs: renders each kit piece head-on (orthographic) with the game's building
// material, once as flat colour (alpha: 0 empty, ~0.6 wall, 1 glass) and once as normals, into two vertical strips.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { kitMaterial, loadLayerStrip } from '../../src/world/buildings/kitMaterial';

interface View { name: string; top: boolean; w: number; h: number }
interface Job { glb: string; views: View[]; size: number; slots: string[]; layers: string[] }

declare global { interface Window { bake(job: Job): Promise<{ c: string; n: string }> } }

window.bake = async ({ glb, views, size, slots, layers }) => {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
  renderer.setSize(size, size);
  const base = '/assets/world/buildings/';
  const [color, normal] = await Promise.all([loadLayerStrip(`${base}kit_c_1k.webp`, true), loadLayerStrip(`${base}kit_n_1k.webp`, false)]);
  const tex = { color, normal, layers };
  const bytes = Uint8Array.from(atob(glb), (c) => c.charCodeAt(0));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(bytes.buffer, '');
  const mats = { c: kitMaterial(tex, slots, 'color'), n: kitMaterial(tex, slots, 'normal') };

  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const out: Record<'c' | 'n', ImageData> = { c: new ImageData(size, size * views.length), n: new ImageData(size, size * views.length) };
  const px = new Uint8Array(size * size * 4);
  for (const kind of ['c', 'n'] as const) {
    const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4, colorSpace: kind === 'c' ? THREE.SRGBColorSpace : THREE.NoColorSpace });
    views.forEach((v, i) => {
      const src = gltf.scene.getObjectByName(v.name) as THREE.Mesh;
      // meshopt quantization keeps part of the scale on the node: keep its transform
      const mesh = new THREE.Mesh(src.geometry, mats[kind]);
      src.updateWorldMatrix(true, false);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(src.matrixWorld);
      scene.add(mesh);
      if (v.top) {
        cam.left = -v.w / 2; cam.right = v.w / 2; cam.top = v.h / 2; cam.bottom = -v.h / 2;
        cam.position.set(0, 50, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0);
      } else {
        cam.left = -v.w / 2; cam.right = v.w / 2; cam.top = v.h; cam.bottom = 0;
        cam.position.set(0, 0, 50); cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0);
      }
      cam.updateProjectionMatrix();
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
      // GL rows run bottom-up; the strip runs top-down
      for (let y = 0; y < size; y++) out[kind].data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), (i * size + y) * size * 4);
      scene.remove(mesh);
    });
    rt.dispose();
  }
  renderer.setRenderTarget(null);
  const toUrl = (img: ImageData) => {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  };
  return { c: toUrl(out.c), n: toUrl(out.n) };
};
