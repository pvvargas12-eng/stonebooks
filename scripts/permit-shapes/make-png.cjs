// Run: node scripts/permit-shapes/make-png.cjs public/permit-shapes   (needs Microsoft Edge)
// Renders each shape to a PNG (white paper, black line) with headless Edge.
const { catalog, renderSvg } = require('./shapes.cjs');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const PX = 30;
const tmp = path.join(__dirname, '_tmp.html');
for (const item of catalog()) {
  const r = renderSvg(item.solids(), { stroke: 5, pad: 1 });
  const w = Math.round(r.width * PX), h = Math.round(r.height * PX);
  const svg = r.svg.replace('<svg ', `<svg width="${w}" height="${h}" `);
  fs.writeFileSync(tmp, `<!DOCTYPE html><html><body style="margin:0;background:#fff;overflow:hidden">${svg}</body></html>`);
  const png = path.join(out, item.id + '.png');
  execFileSync(EDGE, ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${w},${h}`, `--screenshot=${png}`, 'file:///' + tmp.split(path.sep).join('/')], { stdio: 'ignore' });
  console.log(item.id, w, h);
}
fs.unlinkSync(tmp);
