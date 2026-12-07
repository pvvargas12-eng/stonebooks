// Monument shape line art.
// Every shape is a real 3D solid (inches), viewed from the front-left and a
// little above, drawn with true hidden-line removal. Backs and ends are
// square (90 degrees) because the solid is built that way, not sketched.
//
// Axes: x = width (left to right), y = depth (front 0 to back), z = up.

const DEG = Math.PI / 180;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a) => Math.sqrt(dot(a, a));
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function makeView(yaw = 26, pitch = 16) {
  const s = Math.sin(yaw * DEG), c = Math.cos(yaw * DEG);
  const sp = Math.sin(pitch * DEG), cp = Math.cos(pitch * DEG);
  return {
    toCam: [-s * cp, -c * cp, sp],      // from the stone toward the eye
    right: [c, -s, 0],
    up: [s * sp, c * sp, cp],
  };
}

// Loft a cross-section (in the y/z plane) along x. sectionFn(x) returns the
// same number of [y, z] points at every station.
function loft(xs, sectionFn) {
  const verts = [];
  const k = sectionFn(xs[0]).length;
  for (const x of xs) for (const [y, z] of sectionFn(x)) verts.push([x, y, z]);
  const V = (i, j) => i * k + (j % k);
  const faces = [];
  const n = xs.length - 1;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < k; j++)
      faces.push([V(i, j), V(i, j + 1), V(i + 1, j + 1), V(i + 1, j)]);
  faces.push(Array.from({ length: k }, (_, j) => V(0, j)));
  faces.push(Array.from({ length: k }, (_, j) => V(n, j)));
  return finishSolid(verts, faces);
}

function finishSolid(verts, faceIdx) {
  const centroid = mul(verts.reduce(add, [0, 0, 0]), 1 / verts.length);
  const faces = faceIdx.map((idx) => {
    const pts = idx.map((i) => verts[i]);
    let n = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]);
      n[1] += (a[2] - b[2]) * (a[0] + b[0]);
      n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n = norm(n);
    const c = mul(pts.reduce(add, [0, 0, 0]), 1 / pts.length);
    let ordered = pts;
    if (dot(n, sub(c, centroid)) < 0) { n = mul(n, -1); ordered = pts.slice().reverse(); }
    return { idx, pts: ordered, n };
  });
  const edges = new Map();
  faces.forEach((f, fi) => {
    for (let i = 0; i < f.idx.length; i++) {
      const a = f.idx[i], b = f.idx[(i + 1) % f.idx.length];
      if (a === b) continue;
      const key = a < b ? a + '_' + b : b + '_' + a;
      if (!edges.has(key)) edges.set(key, { a: verts[a], b: verts[b], faces: [] });
      edges.get(key).faces.push(fi);
    }
  });
  return { verts, faces, edges: [...edges.values()] };
}

function rayHitsFace(P, dir, f) {
  const denom = dot(f.n, dir);
  if (Math.abs(denom) < 1e-9) return false;
  const t = dot(f.n, sub(f.pts[0], P)) / denom;
  if (t <= 1e-5) return false;
  const Q = add(P, mul(dir, t));
  const pts = f.pts;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (dot(cross(sub(b, a), sub(Q, a)), f.n) < 1e-7) return false;
  }
  return true;
}

const FEATURE_COS = Math.cos(15 * DEG);
const STEP = 0.1; // inches between visibility samples

function visibleSegments(solids, view) {
  const all = [];
  solids.forEach((s) => s.faces.forEach((f) => all.push(f)));
  const out = [];
  for (const s of solids) {
    for (const e of s.edges) {
      const fs = e.faces.map((i) => s.faces[i]);
      if (fs.length < 2) continue;
      const front = fs.map((f) => dot(f.n, view.toCam) > 1e-9);
      const sharp = dot(fs[0].n, fs[1].n) < FEATURE_COS;
      const draw = sharp ? (front[0] || front[1]) : (front[0] !== front[1]);
      if (!draw) continue;
      const L = len(sub(e.b, e.a));
      const m = Math.max(1, Math.ceil(L / STEP));
      let runStart = null;
      for (let i = 0; i <= m; i++) {
        let vis = false;
        if (i < m) {
          const P = add(e.a, mul(sub(e.b, e.a), (i + 0.5) / m));
          vis = true;
          for (const f of all) {
            if (f === fs[0] || f === fs[1]) continue;
            if (rayHitsFace(P, view.toCam, f)) { vis = false; break; }
          }
        }
        if (vis && runStart === null) runStart = i;
        if (!vis && runStart !== null) {
          out.push([
            add(e.a, mul(sub(e.b, e.a), runStart / m)),
            add(e.a, mul(sub(e.b, e.a), i / m)),
          ]);
          runStart = null;
        }
      }
    }
  }
  return out;
}

function chain(segs2d) {
  const key = (p) => p[0].toFixed(3) + ',' + p[1].toFixed(3);
  const at = new Map();
  segs2d.forEach((s, i) => {
    for (const p of s) {
      const k = key(p);
      if (!at.has(k)) at.set(k, []);
      at.get(k).push(i);
    }
  });
  const used = new Array(segs2d.length).fill(false);
  const lines = [];
  const grow = (line, atEnd) => {
    for (;;) {
      const tip = atEnd ? line[line.length - 1] : line[0];
      const here = at.get(key(tip));
      if (here.length !== 2) return;
      const next = here.find((i) => !used[i]);
      if (next === undefined) return;
      used[next] = true;
      const [a, b] = segs2d[next];
      const other = key(a) === key(tip) ? b : a;
      if (atEnd) line.push(other); else line.unshift(other);
    }
  };
  segs2d.forEach((s, i) => {
    if (used[i]) return;
    used[i] = true;
    const line = [s[0], s[1]];
    grow(line, true);
    grow(line, false);
    lines.push(line);
  });
  return lines;
}

// ---- top profiles -------------------------------------------------------
// Each returns the height at position u (0 = left end, 1 = right end).
// "high" is the tallest point of the stone.
function topHeight(top, u, width, high, rise) {
  if (top === 'flat') return high;
  if (top === 'serp') return high - rise + rise * (1 - Math.cos(2 * Math.PI * u)) / 2;
  // oval: one true circular arc from corner to corner
  const half = width / 2;
  const R = (half * half + rise * rise) / (2 * rise);
  const dx = (u - 0.5) * width;
  return high - rise + (Math.sqrt(R * R - dx * dx) - (R - rise));
}

const stations = (x0, w, top) => {
  const n = top === 'flat' ? 1 : 72;
  return Array.from({ length: n + 1 }, (_, i) => x0 + (w * i) / n);
};

function box(x0, y0, z0, w, d, h) {
  return loft([x0, x0 + w], () => [[y0, z0], [y0, z0 + h], [y0 + d, z0 + h], [y0 + d, z0]]);
}

// Upright: die standing on a base. Die face and back are plumb.
function upright({ dieW, dieD, dieH, baseW, baseD, baseH, top, rise }) {
  const x0 = (baseW - dieW) / 2, y0 = (baseD - dieD) / 2;
  const die = loft(stations(x0, dieW, top), (x) => {
    const h = baseH + topHeight(top, (x - x0) / dieW, dieW, dieH, rise);
    return [[y0, baseH], [y0, h], [y0 + dieD, h], [y0 + dieD, baseH]];
  });
  return [box(0, 0, 0, baseW, baseD, baseH), die];
}

// Slant: plumb nosing at the front, sloped face, narrow top, and a back
// that is straight up and down (90 degrees). Ends are plumb too.
function slant({ w, d, h, nose, topW, top, rise }) {
  const run = (d - topW) / (h - nose); // how far the face leans back per inch of height
  return [loft(stations(0, w, top), (x) => {
    const z = topHeight(top, x / w, w, h, rise);
    return [[0, 0], [0, nose], [(z - nose) * run, z], [d, z], [d, 0]];
  })];
}

// Hickey (bevel marker): low block, top pitched from a high back to a lower front.
function hickey({ w, d, front, back }) {
  return [loft([0, w], () => [[0, 0], [0, front], [d, back], [d, 0]])];
}

const TOPS = [['serp', 'Serp top'], ['flat', 'Flat top'], ['oval', 'Oval top']];

function catalog() {
  const list = [];
  for (const [top, topName] of TOPS) list.push({
    id: `single-upright-${top}`, group: 'Single upright', name: `Single upright, ${topName.toLowerCase()}`,
    note: 'Die 1-8 x 0-6 x 2-2 on base 2-2 x 1-0 x 0-6',
    solids: () => upright({ dieW: 20, dieD: 6, dieH: 26, baseW: 26, baseD: 12, baseH: 6, top, rise: 2.25 }),
  });
  for (const [top, topName] of TOPS) list.push({
    id: `double-upright-${top}`, group: 'Double upright', name: `Double upright, ${topName.toLowerCase()}`,
    note: 'Die 3-0 x 0-6 x 2-0 on base 4-0 x 1-0 x 0-6',
    solids: () => upright({ dieW: 36, dieD: 6, dieH: 24, baseW: 48, baseD: 12, baseH: 6, top, rise: top === 'oval' ? 4 : 3 }),
  });
  for (const [top, topName] of TOPS) list.push({
    id: `single-slant-${top}`, group: 'Single slant', name: `Single slant, ${topName.toLowerCase()}`,
    note: '1-8 x 0-10 x 1-4, back 90 degrees',
    solids: () => slant({ w: 20, d: 10, h: 16, nose: 2, topW: 3, top, rise: 1.5 }),
  });
  for (const [top, topName] of TOPS) list.push({
    id: `double-slant-${top}`, group: 'Double slant', name: `Double slant, ${topName.toLowerCase()}`,
    note: '3-0 x 0-10 x 1-4, back 90 degrees',
    solids: () => slant({ w: 36, d: 10, h: 16, nose: 2, topW: 3, top, rise: top === 'oval' ? 2.5 : 2 }),
  });
  list.push({
    id: 'hickey', group: 'Markers', name: 'Hickey', note: '2-0 x 1-0, 8 in. back, 6 in. front',
    solids: () => hickey({ w: 24, d: 12, front: 6, back: 8 }),
  });
  list.push({
    id: 'flat-marker', group: 'Markers', name: 'Flat marker', note: '2-0 x 1-0 x 0-4',
    solids: () => [box(0, 0, 0, 24, 12, 4)],
  });
  return list;
}

function renderSvg(solids, { yaw = 26, pitch = 16, stroke = 1.6, pad = 1.2 } = {}) {
  const view = makeView(yaw, pitch);
  const p2 = (p) => [dot(p, view.right), -dot(p, view.up)];
  const lines = chain(visibleSegments(solids, view).map(([a, b]) => [p2(a), p2(b)]));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of lines) for (const [x, y] of l) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const f = (v) => (Math.round(v * 100) / 100).toString();
  const d = lines.map((l) => 'M' + l.map(([x, y]) => f(x - x0 + pad) + ' ' + f(y - y0 + pad)).join('L')).join('');
  const w = x1 - x0 + pad * 2, h = y1 - y0 + pad * 2;
  return {
    width: w, height: h,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(w)} ${f(h)}" fill="none" stroke="#000" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"><path vector-effect="non-scaling-stroke" d="${d}"/></svg>`,
  };
}

module.exports = { catalog, renderSvg };

if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const outDir = path.join(__dirname, 'svg');
  fs.mkdirSync(outDir, { recursive: true });
  const PX = 7; // screen pixels per inch, same for every shape so sizes compare honestly
  let html = '';
  let group = null;
  for (const item of catalog()) {
    const r = renderSvg(item.solids());
    fs.writeFileSync(path.join(outDir, item.id + '.svg'), r.svg);
    if (item.group !== group) {
      if (group) html += '</div>';
      html += `<h2>${item.group}</h2><div class="row">`;
      group = item.group;
    }
    const sized = r.svg.replace('<svg ', `<svg width="${(r.width * PX).toFixed(0)}" height="${(r.height * PX).toFixed(0)}" `);
    html += `<figure><div class="art">${sized}</div><figcaption><b>${item.name}</b><span>${item.note}</span></figcaption></figure>`;
  }
  html += '</div>';
  fs.writeFileSync(path.join(__dirname, 'shapes.html'), `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Monument shapes</title><style>
body{margin:0;padding:28px;background:#fff;color:#111;font:14px/1.4 system-ui,Segoe UI,Arial,sans-serif}
h1{font-size:20px;margin:0 0 4px}p{margin:0 0 18px;color:#555}
h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;border-bottom:1px solid #111;padding-bottom:4px;margin:26px 0 12px}
.row{display:flex;flex-wrap:wrap;gap:16px;align-items:stretch}
figure{margin:0;border:1px solid #ccc;border-radius:6px;padding:14px;display:flex;flex-direction:column;justify-content:space-between;gap:10px;min-width:0}
.art{display:flex;align-items:flex-end;justify-content:center;flex:1}
svg{max-width:100%;height:auto;display:block}
figcaption{display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere}
figcaption span{color:#666;font-size:12px}
</style></head><body><h1>Monument shapes for the Permit Builder</h1><p>14 shapes, all drawn to one scale from true 3D solids. Every back and every end is 90 degrees.</p>${html}</body></html>`);
  console.log('ok', catalog().length);
}
