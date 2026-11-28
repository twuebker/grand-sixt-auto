// What the building tool makes from the MegaKit: material slots, texture layers and the building types.

/** Kit material name → slot. The game's building material looks each slot up (texture layer, tint, finish).
 *  Materials that are not listed (glass, interior floors and inner wall faces) are dropped. */
export const SLOT_NAMES = [
  'brick', 'brickPale', 'trim', 'trimDark', 'trimGreen', 'metal', 'concrete', 'asphalt', 'slate', 'ornaments', 'dirt',
  'interior1', 'interior2', 'interiorDark', 'glass', 'interior',
];
const KIT_MATERIALS = {
  MI_RedBrick: 'brick', MI_RedBrick_Pale: 'brickPale', MI_Trim: 'trim', MI_Trim_Dark: 'trimDark', MI_Trim_Green: 'trimGreen',
  MI_Trim_MetalConcrete: 'metal', MI_Concrete: 'concrete', MI_Asphalt: 'asphalt', MI_Roof_Slate: 'slate',
  MI_Ornaments: 'ornaments', MI_Dirt: 'dirt',
  MI_FakeInterior_1: 'interior1', MI_FakeInterior_2: 'interior2', MI_FakeInterior_3: 'interior1', MI_FakeInterior_4: 'interiorDark',
  MI_FakeInterior: 'interior',
  MI_Glass: 'glass', // kept only on pieces without a fake interior behind it (doors); see build-buildings.mjs
};
export const SLOTS = Object.fromEntries(Object.entries(KIT_MATERIALS).map(([k, v]) => [k, SLOT_NAMES.indexOf(v)]));

/** Texture layers (kit texture files). The game stacks them into one texture array per map kind. */
export const LAYERS = [
  { id: 'brick', c: 'T_RedBrick_BaseColor.png', n: 'T_RedBrick_Normal.png' },
  { id: 'trim', c: 'T_Trim_BaseColor.png', n: 'T_Trim_Normal.png' },
  { id: 'metal', c: 'T_MetalConcrete_BaseColor.png', n: 'T_MetalConcrete_Normal.png' },
  { id: 'concrete', c: 'T_Concrete_BaseColor.png', n: 'T_Concrete_Normal.png' },
  { id: 'asphalt', c: 'T_Concrete_Asphalt_BaseColor.png', n: 'T_Concrete_Normal.png' },
  { id: 'slate', c: 'T_RoofSlate_BaseColor.png', n: 'T_RoofSlate_Normal.png' },
  { id: 'ornaments', c: 'T_Ornaments_BaseColor.png', n: 'T_Ornaments_Normal.png' },
  { id: 'dirt', c: 'T_Dirt_BaseColor.png', n: 'T_Dirt_Normal.png' },
  { id: 'interior1', c: 'T_lit_interior_1.png' },
  { id: 'interior2', c: 'T_lit_interior_2.png' },
  { id: 'interiorDark', c: 'T_dark_interior.png' },
];

/**
 * Facade styles: which kit pieces make a wall. Every piece is 2 m (one module) or 4 m (two modules) wide and 3 m
 * (one floor) high, its outside facing +Z. `bays` is the repeating pattern of an upper floor, `ground` of the
 * street floor; the first and last module of each facade are piers (`pier`, `groundPier`).
 */
export const STYLES = {
  redbrick: {
    pier: 'Brick_Plain_3', bays: ['Brick_Window_Trim', 'Brick_Window_Trim_Single'],
    groundPier: 'Brick_BottomTrim', ground: ['Trim_FirstFloor_Window_001', 'Trim_FirstFloor_Window_001', 'DoorFrame_Trim'],
    top: 'Brick_TopTrim', cornice: 'Cornice_Brick_Center', column: 'brick', back: 'Brick_Window_Square_Single', backPier: 'Brick_Plain_3',
  },
  pale: {
    pier: 'Brick_Inset', pierWide: true, bays: ['Brick_Inset_Window_Curved', 'Brick_Inset_Window'],
    groundPier: 'Metal_FirstFloor_Wall', ground: ['Metal_FirstFloor_Window', 'Metal_FirstFloor_Window', 'DoorFrame_Metal_Single'],
    top: null, cornice: 'Cornice_Trim_Center', column: 'trim', back: 'Brick_Inset_Window_Curved_Small', backPier: 'Brick_Inset', filler: 'Brick_TopTrim',
  },
  industrial: {
    pier: 'Brick_Plain_3', bays: ['Metal_Window'],
    groundPier: 'Metal_FirstFloor_Wall', ground: ['Metal_FirstFloor_Window', 'Metal_FirstFloor_Window', 'DoorFrame_Metal_Single', 'Metal_FirstFloor_Window'],
    top: null, cornice: 'Cornice_Metal_Center', column: 'metal', back: 'Metal_Window_Half', backPier: 'Brick_Plain_3',
  },
  redwhite: {
    pier: 'Brick_Plain_3', bays: ['Brick_RedWhite_DoubleWindow'],
    groundPier: 'Brick_BottomTrim', ground: ['Metal_FirstFloor_Window', 'DoorFrame_Wooden', 'Metal_FirstFloor_Window'],
    top: 'Brick_TopTrim', cornice: 'Cornice_Brick_Center', column: 'brick', back: 'Brick_Window_Square_Single', backPier: 'Brick_Plain_3',
  },
  stone: {
    pier: 'Trim_Plain_3', bays: ['Trim_Window', 'Trim_Window', 'Trim_Plain_3'],
    groundPier: 'Trim_FirstFloor_Wall', ground: ['Trim_FirstFloor_Window_001', 'DoorFrame_Trim', 'Trim_FirstFloor_Window_001'],
    top: null, cornice: 'Cornice_Trim_Center', column: 'trim', back: 'Trim_Window', backPier: 'Trim_Plain_3',
  },
  glass: {
    pier: 'Metal_Plain_3', bays: ['Metal_FullWindow'],
    groundPier: 'Metal_FirstFloor_Wall', ground: ['Metal_FirstFloor_Window', 'Metal_FirstFloor_Window', 'DoorFrame_Metal_Single'],
    top: null, cornice: 'Cornice_Metal_Center', column: 'metal', back: 'Metal_FullWindow', backPier: 'Metal_Plain_3',
  },
};

/**
 * The building types. w × d in 2 m modules (x × z), floors of 3 m. Front = +Z. `streetSides`: which facades get
 * shop fronts and full windows (0 front, 1 right +X, 2 back, 3 left −X); the others are cheaper back walls.
 * `roof`: 'flat' (asphalt, AC units) or 'slate' (mansard with dormers, one extra floor).
 */
export const BUILDINGS = [
  // downtown, a whole 24 m cell
  { id: 'dt_redbrick_10', style: 'redbrick', w: 12, d: 12, floors: 10, roof: 'flat', streetSides: [0, 1] },
  { id: 'dt_pale_8', style: 'pale', w: 12, d: 12, floors: 8, roof: 'slate', streetSides: [0, 1] },
  { id: 'dt_glass_13', style: 'glass', w: 12, d: 12, floors: 13, roof: 'flat', streetSides: [0, 1] },
  { id: 'dt_stone_7', style: 'stone', w: 12, d: 12, floors: 7, roof: 'slate', streetSides: [0, 1] },
  // downtown, half a cell (12 m frontage)
  { id: 'mid_redbrick_6', style: 'redbrick', w: 6, d: 12, floors: 6, roof: 'flat', streetSides: [0] },
  { id: 'mid_industrial_5', style: 'industrial', w: 6, d: 12, floors: 5, roof: 'flat', streetSides: [0] },
  { id: 'mid_redwhite_6', style: 'redwhite', w: 6, d: 12, floors: 6, roof: 'flat', streetSides: [0] },
  { id: 'mid_stone_5', style: 'stone', w: 6, d: 12, floors: 5, roof: 'slate', streetSides: [0] },
  { id: 'mid_pale_4', style: 'pale', w: 6, d: 12, floors: 4, roof: 'flat', streetSides: [0] },
  // small town: low houses, 10–12 m
  { id: 'low_redbrick_3', style: 'redbrick', w: 5, d: 6, floors: 3, roof: 'slate', streetSides: [0] },
  { id: 'low_stone_2', style: 'stone', w: 6, d: 6, floors: 2, roof: 'slate', streetSides: [0] },
  { id: 'low_shop_2', style: 'industrial', w: 6, d: 6, floors: 2, roof: 'flat', streetSides: [0] },
].map((b) => ({ ...b, footprint: [b.w * 2, b.d * 2], height: b.floors * 3 + (b.roof === 'slate' ? 3 : 1) }));
