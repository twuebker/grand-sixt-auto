/**
 * Device detection + quality tiers.
 *   ?quality=low|medium|high overrides; otherwise phones/tablets get medium (low on weak devices),
 *   desktops get high. A runtime fps governor (in main.ts) can step down a tier.
 *   The phone version (touch controls, phone quality) is for devices whose main input is a finger: the primary pointer
 *   is coarse, or the device has touch and no fine pointer at all. A computer with a mouse or trackpad gets the
 *   desktop version even when its screen takes touch (most Windows laptops).
 *   ?touch=0 forces the desktop version (keyboard + mouse, desktop quality); ?touch=1 forces the phone version.
 */
const touchFlag = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('touch') : null;
export const isTouch =
  typeof window !== 'undefined' &&
  (touchFlag === '0' ? false : touchFlag === '1' ? true :
    matchMedia('(pointer: coarse)').matches ||
    (('ontouchstart' in window || navigator.maxTouchPoints > 0) && !matchMedia('(any-pointer: fine)').matches));

export type Tier = 'low' | 'medium' | 'high';

export interface QualitySettings {
  tier: Tier;
  pixelRatio: number;
  shadowMapSize: number;
  shadowRange: number;
  softShadows: boolean;
  postfx: 'none' | 'fxaa' | 'full';
  ao: boolean;
  bloom: boolean;
  textureRes: '1k' | '2k';
  normalMaps: boolean;
  fogNear: number;
  fogFar: number;
  trafficCount: number;
  trafficShapes: number;  // traffic shapes built in code (SUV, van, pickup: traffic/shapes.ts), ~3 draws each
  pedCount: number;
  animatedPeds: number;   // nearest N pedestrians use skinned, animated models
  treeDetail: number;     // icosphere detail of tree crowns
  envIntensity: number;
  cameraFar: number;
}

const TIERS: Record<Tier, Omit<QualitySettings, 'tier' | 'pixelRatio'> & { maxPixelRatio: number }> = {
  low: {
    maxPixelRatio: 1.25, shadowMapSize: 1024, shadowRange: 38, softShadows: false, postfx: 'none', ao: false, bloom: false,
    textureRes: '1k', normalMaps: false, fogNear: 45, fogFar: 190, trafficCount: 30, trafficShapes: 3, pedCount: 80, animatedPeds: 4, treeDetail: 0,
    envIntensity: 0.9, cameraFar: 420,
  },
  medium: {
    maxPixelRatio: 1.5, shadowMapSize: 1024, shadowRange: 42, softShadows: true, postfx: 'fxaa', ao: false, bloom: false,
    textureRes: '1k', normalMaps: true, fogNear: 60, fogFar: 260, trafficCount: 40, trafficShapes: 3, pedCount: 120, animatedPeds: 6, treeDetail: 0,
    envIntensity: 1.0, cameraFar: 600,
  },
  high: {
    maxPixelRatio: 2, shadowMapSize: 2048, shadowRange: 70, softShadows: true, postfx: 'full', ao: false, bloom: true,
    textureRes: '2k', normalMaps: true, fogNear: 90, fogFar: 380, trafficCount: 70, trafficShapes: 3, pedCount: 200, animatedPeds: 10, treeDetail: 1,
    envIntensity: 1.0, cameraFar: 900,
  },
};

function detectTier(): Tier {
  const q = new URLSearchParams(location.search).get('quality');
  if (q === 'low' || q === 'medium' || q === 'high') return q;
  if (!isTouch) return 'high';
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  return cores >= 6 && mem >= 4 ? 'medium' : 'low';
}

export function settingsFor(tier: Tier): QualitySettings {
  const t = TIERS[tier];
  return { ...t, tier, pixelRatio: Math.min(window.devicePixelRatio || 1, t.maxPixelRatio) };
}

/** Mutable on purpose: the governor may downgrade at runtime. */
export const quality: QualitySettings = settingsFor(detectTier());
// N8AO blanks the whole frame on ANGLE/GL (seen headless, also at 70eb09c); off until fixed, ?ao=1 to test
if (new URLSearchParams(location.search).get('ao') === '1') quality.ao = true;

// ?traffic=N / ?peds=N: how many traffic cars and pedestrians the city has (to test density; the tier sets the default).
// Only the cars and people near the camera are fully simulated and only the visible ones are drawn (traffic.ts,
// pedestrians.ts), so the count costs little CPU and GPU time beyond what is on screen.
for (const [flag, key] of [['traffic', 'trafficCount'], ['peds', 'pedCount']] as const) {
  const n = Number(new URLSearchParams(location.search).get(flag));
  if (n >= 0 && Number.isFinite(n) && new URLSearchParams(location.search).has(flag)) quality[key] = Math.min(Math.round(n), 400);
}

export const qualityLocked = new URLSearchParams(location.search).has('quality');
