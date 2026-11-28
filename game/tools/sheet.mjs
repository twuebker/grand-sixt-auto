import sharp from 'sharp'; import fs from 'fs';
const dir = 'dl/acg'; const names = fs.readdirSync(dir).filter(n => !n.endsWith('.zip'));
const tiles = await Promise.all(names.map(async n => ({ input: await sharp(`${dir}/${n}/${n}_1K-JPG_Color.jpg`).resize(300, 300).toBuffer() })));
const cols = 4, rows = Math.ceil(tiles.length / cols);
await sharp({ create: { width: cols * 310, height: rows * 310, channels: 3, background: '#fff' } })
  .composite(tiles.map((t, i) => ({ ...t, left: (i % cols) * 310, top: Math.floor(i / cols) * 310 }))).jpeg().toFile('sheet.jpg');
console.log(names.join(', '));
