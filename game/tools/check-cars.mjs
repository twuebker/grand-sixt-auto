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

const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'car.schema.json');
let failed = 0;
for (const file of files) {
  const errors = [];
  let car;
  try {
    car = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch (e) {
    errors.push(`not valid JSON: ${e.message}`);
  }
  if (car) {
    check(car, schema, 'car', errors);
    if (car.id && `${car.id}.json` !== file) errors.push(`car.id "${car.id}" must match the file name`);
    for (const m of Object.values(car.model ?? {})) {
      if (!existsSync(join(dir, '..', 'assets', m))) errors.push(`model file public/assets/${m} does not exist`);
    }
  }
  if (errors.length) {
    failed++;
    console.log(`FAIL ${file}`);
    for (const e of errors) console.log(`  - ${e}`);
  } else {
    console.log(`ok   ${file}`);
  }
}
console.log(`\n${files.length - failed}/${files.length} car files valid`);
process.exit(failed ? 1 : 0);
