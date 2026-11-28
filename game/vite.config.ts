import { defineConfig, loadEnv, type Plugin } from 'vite';
import { advisorProxy } from './server/advisorProxy';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';

/**
 * rapier3d-compat inlines its 3 MB wasm as base64 in the JS (1.6 MB gzipped). In the production build,
 * move it into its own .wasm file and hand Rapier's init the URL instead: the JS bundle shrinks to ~0.45 MB
 * gzipped, the wasm transfers smaller (1.17 MB gzip / 0.85 MB brotli) and compiles while it streams.
 * Dev keeps the inlined copy. The package itself is untouched.
 */
function rapierWasmFile(): Plugin {
  let base = '/';
  let wasmUrl = '';
  return {
    name: 'rapier-wasm-file',
    apply: 'build',
    configResolved(c) { base = c.base; },
    transform(code, id) {
      if (!id.includes('rapier3d-compat') || !id.endsWith('.mjs')) return null;
      const call = 'toByteArray("AGFzbQ';
      const at = code.indexOf(call);
      if (at < 0) return null;
      const start = at + 'toByteArray("'.length;
      const end = code.indexOf('"', start);
      // the call is `<lib>.toByteArray("…")`: replace from the receiver to the closing parenthesis
      let recv = at - 1;
      while (recv > 0 && /[\w$.]/.test(code[recv - 1])) recv--;
      const bytes = Buffer.from(code.slice(start, end), 'base64');
      const fileName = `assets/rapier-${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.wasm`;
      this.emitFile({ type: 'asset', fileName, source: bytes });
      wasmUrl = base + fileName;
      let after = end + 2; // past `")`
      if (code.startsWith('.buffer', after)) after += '.buffer'.length;
      return { code: code.slice(0, recv) + JSON.stringify(base + fileName) + code.slice(after), map: null };
    },
    // start the download with the HTML instead of after the JS has run (same request mode as wasm-bindgen's fetch)
    transformIndexHtml() {
      return wasmUrl ? [{ tag: 'link', attrs: { rel: 'preload', href: wasmUrl, as: 'fetch', type: 'application/wasm', crossorigin: '' }, injectTo: 'head' }] : [];
    },
  };
}

export default defineConfig(({ mode }) => ({
  // the advisor's server side (server/advisorProxy.ts) reads SIXT_LLM_KEY from game/.env.local; the key has no VITE_
  // prefix, so it never reaches the browser bundle
  plugins: [rapierWasmFile(), advisorProxy(loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '').SIXT_LLM_KEY, fileURLToPath(new URL('.', import.meta.url)))],
  server: { port: 5173 },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    // map.html is the map team's dev page (fly or drive around the tile map, road-graph overlay)
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), map: fileURLToPath(new URL('./map.html', import.meta.url)), characters: fileURLToPath(new URL('./characters.html', import.meta.url)) } },
  },
}));
