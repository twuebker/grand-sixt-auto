// Checks every car file in public/cars/ against car.schema.json.
// Usage: npm run check:cars
// No dependencies: it supports the parts of JSON Schema that car.schema.json uses
// (type, enum, pattern, minimum, maximum, required, properties, additionalProperties, items).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'cars');
const schema = JSON.parse(readFileSync(join(dir, 'car.schema.json'), 'utf8'));

function typeOf(v) {
  if (Array.isArray(v)) return 'array';
  if (v === null) return 'null';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function check(value, s, path, errors) {
  if (s.type) {
    const t = typeOf(value);
    const ok = t === s.type || (s.type === 'number' && t === 'integer');
    if (!ok) return errors.push(`${path}: should be ${s.type}, is ${t}`);
  }
  if (s.enum && !s.enum.includes(value)) errors.push(`${path}: "${value}" is not one of ${s.enum.join(', ')}`);
  if (s.pattern && typeof value === 'string' && !new RegExp(s.pattern).test(value)) errors.push(`${path}: "${value}" has the wrong format`);
  if (s.minimum !== undefined && typeof value === 'number' && value < s.minimum) errors.push(`${path}: ${value} is below ${s.minimum}`);
  if (s.maximum !== undefined && typeof value === 'number' && value > s.maximum) errors.push(`${path}: ${value} is above ${s.maximum}`);
  if (s.items && Array.isArray(value)) value.forEach((v, i) => check(v, s.items, `${path}[${i}]`, errors));
  if (typeOf(value) === 'object') {
    for (const key of s.required ?? []) if (!(key in value)) errors.push(`${path}: missing "${key}"`);
    for (const [key, v] of Object.entries(value)) {
      const sub = s.properties?.[key];
      if (sub) check(v, sub, `${path}.${key}`, errors);
      else if (s.additionalProperties === false) errors.push(`${path}: unknown field "${key}" (typo?)`);
    }
  }
}

// The schema's size limits let a motorbike in; four-wheelers keep the old ones.
const CAR_MIN = { massKg: 600, lengthMm: 2500, widthMm: 1400, wheelbaseMm: 1800 };
function carLimits(car, errors) {
  if (car.category === 'motorbike') return;
  for (const [k, min] of Object.entries(CAR_MIN)) if (car.specs?.[k] !== undefined && car.specs[k] < min) errors.push(`car.specs.${k}: ${car.specs[k]} is below ${min} (a ${car.category})`);
}

// Wheel geometry, as the game derives it (src/car/carCatalog.ts geometry()): missing optional fields
// fall back to a rule of thumb, which is a warning, not an error.
function wheelInfo(specs, errors, warnings) {
  const missing = ['wheelbaseMm', 'trackMm', 'tyreSize'].filter((k) => specs[k] === undefined);
  if (missing.length) warnings.push(`no ${missing.join(', ')}: the game uses a rule of thumb (wheelbase 0.6 × length, track 0.86 × width, tyre width/55 on a typical rim)`);
  let width = specs.tyreWidthMm, profile = 55, rim = width < 195 ? 15 : width < 225 ? 16 : width < 245 ? 17 : 18;
  const m = /^(\d{3})\/(\d{2}) R(\d{2})C?$/.exec(specs.tyreSize ?? '');
  if (m) {
    [width, profile, rim] = [+m[1], +m[2], +m[3]];
    if (width !== specs.tyreWidthMm) errors.push(`car.specs.tyreSize: width ${width} does not match tyreWidthMm ${specs.tyreWidthMm}`);
  }
  const wheelbase = specs.wheelbaseMm ?? 0.6 * specs.lengthMm, track = specs.trackMm ?? 0.86 * specs.widthMm;
  if (wheelbase >= specs.lengthMm * 0.75) errors.push(`car.specs.wheelbaseMm: ${wheelbase} is too long for a ${specs.lengthMm} mm car`);
  if (track >= specs.widthMm) errors.push(`car.specs.trackMm: ${track} is wider than the body (${specs.widthMm})`);
  const radius = (rim * 25.4) / 2 + (width * profile) / 100;
  return `wheelbase ${Math.round(wheelbase)}, track ${Math.round(track)}, tyre ${specs.tyreSize ?? `${width}/${profile} R${rim} (assumed)`}, radius ${radius.toFixed(1)} mm`;
}

const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'car.schema.json');
let failed = 0;
for (const file of files) {
  const errors = [], warnings = [];
  let car, info = '';
  try {
    car = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch (e) {
    errors.push(`not valid JSON: ${e.message}`);
  }
  if (car) {
    check(car, schema, 'car', errors);
    carLimits(car, errors);
    if (car.specs?.lengthMm && car.specs.widthMm && car.specs.tyreWidthMm) info = wheelInfo(car.specs, errors, warnings);
    if (car.id && `${car.id}.json` !== file) errors.push(`car.id "${car.id}" must match the file name`);
    for (const m of [car.model?.hi, car.model?.lo].filter(Boolean)) { // model files (model.lamps is data)
      if (!existsSync(join(dir, '..', 'assets', m))) errors.push(`model file public/assets/${m} does not exist`);
    }
  }
  if (errors.length) {
    failed++;
    console.log(`FAIL ${file}`);
    for (const e of errors) console.log(`  - ${e}`);
  } else {
    console.log(`ok   ${file.padEnd(17)} ${info}`);
  }
  for (const w of warnings) console.log(`  warning: ${w}`);
}
console.log(`\n${files.length - failed}/${files.length} car files valid`);
process.exit(failed ? 1 : 0);
