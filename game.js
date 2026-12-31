// Bolt Hollow: a village of robots where nothing ever happens.
// There are no picture or sound files: every shape, texture and noise is made in here.
// Sections: setup, helpers, island, robots, props, items, sound, screens, talking,
// events (the silly part), actions, main loop.
{
'use strict';
const $ = id => document.getElementById(id);
const T = THREE;

// ---------- Setup ----------
const canvas = $('view');
let renderer;
try { renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); }
catch (e) { $('go').textContent = 'This browser cannot draw 3D'; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.75 : 2));
renderer.shadowMap.enabled = true;

// The rolling-log trick: anything far from the camera gets pushed down, so the
// world curves away. Skipped for the shadow camera, whose matrix has no perspective.
T.ShaderChunk.project_vertex = T.ShaderChunk.project_vertex.replace(
  'gl_Position = projectionMatrix * mvPosition;',
  `if (projectionMatrix[2][3] < -0.5) {
     float far = max(0.0, -mvPosition.z - 13.0);
     mvPosition.y -= far * far * 0.011;
   }
   gl_Position = projectionMatrix * mvPosition;`);

const scene = new T.Scene();
scene.fog = new T.Fog('#bfeaf5', 34, 78);
const camera = new T.PerspectiveCamera(40, 1, 0.5, 140);
const hemi = new T.HemisphereLight('#ffffff', '#8fbf7a', 1.7);
const sun = new T.DirectionalLight('#fff1d0', 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 90 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.04;
const lampLight = new T.PointLight('#ffc36b', 0, 24, 1.2);
lampLight.position.set(0, 5, 0);
scene.add(hemi, sun, sun.target, lampLight);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w < h ? 54 : 40;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- Helpers ----------
const rand = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, k) => a + (b - a) * k;
const ease = k => k * k * (3 - 2 * k);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Seeded random numbers, so the island looks the same on every visit.
let seed = 7;
const srand = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };

// Materials are shared by colour, which keeps the graphics card's job small.
const mats = {};
const mat = (color, glow = 0) => mats[color + glow] ||= new T.MeshLambertMaterial({ color, emissive: glow ? color : '#000', emissiveIntensity: glow });

function mesh(geo, color, x = 0, y = 0, z = 0, parent = scene) {
  const m = new T.Mesh(geo, typeof color === 'string' ? mat(color) : color);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
const box = (w, h, d, r = 0.1) => new T.RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2));
const ball = (r, seg = 20) => new T.SphereGeometry(r, seg, Math.ceil(seg * 0.7));
const tube = (a, b, h, seg = 20) => new T.CylinderGeometry(a, b, h, seg);
const ring = (r, t) => new T.TorusGeometry(r, t, 10, 24);
const group = (x = 0, y = 0, z = 0, parent = scene) => { const g = new T.Group(); g.position.set(x, y, z); parent.add(g); return g; };

// Speed trick: every mesh costs the graphics card one "draw call". bake() glues the
// plain-coloured meshes in a group into a single mesh, keeping colours per corner.
const bakedMat = new T.MeshLambertMaterial({ vertexColors: true });
function bake(g) {
  const plain = new Set(Object.values(mats)), pos = [], nor = [], col = [];
  const parts = g.children.filter(m => m.isMesh && !m.userData.keep && plain.has(m.material) && !m.material.emissiveIntensity);
  if (parts.length < 2) return;
  for (const m of parts) {
    m.updateMatrix();
    const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix), c = m.material.color;
    for (const v of geo.attributes.position.array) pos.push(v);
    for (const v of geo.attributes.normal.array) nor.push(v);
    for (let i = 0; i < geo.attributes.position.count; i++) col.push(c.r, c.g, c.b);
    g.remove(m);
  }
  const geo = new T.BufferGeometry();
  for (const [n, a] of [['position', pos], ['normal', nor], ['color', col]]) geo.setAttribute(n, new T.Float32BufferAttribute(a, 3));
  mesh(geo, bakedMat, 0, 0, 0, g);
}

// Running animations. f(k, t, dt) gets progress from 0 to 1; done runs at the end.
const anims = new Set();
function anim(seconds, f, done) { const a = { t: 0, seconds, f, done }; anims.add(a); return a; }
const wait = (seconds, done) => anim(seconds, () => {}, done);

// ---------- Island ----------
const POND = { x: 10, z: 8, r: 4.2 };
const PLAZA = 5.2;
const LOTS = [[-12, -10], [0, -15], [12, -11], [-17, 2], [-8, 14], [18.5, -1], [2, 17.5], [-16, 11.5]];
const shore = a => 26 + Math.sin(a * 3 + 1) * 1.3 + Math.sin(a * 5) * 0.8 + Math.sin(a * 2 + 4) * 1.1;
const shoreGap = (x, z) => shore(Math.atan2(z, x)) - Math.hypot(x, z);
const paths = LOTS.slice(0, 5).map(([x, z]) => [x, z]).concat([[7, 5.5]]);
const pathGap = (x, z) => Math.min(...paths.map(([px, pz]) => {
  const k = clamp((x * px + z * pz) / (px * px + pz * pz), 0, 1);
  return Math.hypot(x - px * k, z - pz * k);
}));

function paintGround() {
  const S = 2048, W = 80, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d'), s = S / W;
  g.fillStyle = '#e9cf8f'; g.fillRect(0, 0, S, S);
  g.translate(S / 2, S / 2); g.scale(s, s);
  const outline = inset => { g.beginPath(); for (let i = 0; i <= 200; i++) { const a = i / 200 * Math.PI * 2, r = shore(a) - inset; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); };
  outline(0.3); g.fillStyle = '#f8e5ae'; g.fill();
  g.save();
  outline(3); g.fillStyle = '#6fc04f'; g.fill(); g.clip();
  for (let i = 0; i < 900; i++) {   // little triangles woven into the grass
    const x = srand(-30, 30), y = srand(-30, 30), r = srand(0.25, 0.5);
    g.fillStyle = pick(['#7bcb58', '#65b647', '#80d05e']);
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y + r * 0.7); g.lineTo(x - r, y + r * 0.7); g.fill();
  }
  g.lineCap = 'round';
  for (const [w, col] of [[2.5, '#d9b574'], [2.1, '#edcf93']]) {
    g.strokeStyle = g.fillStyle = col; g.lineWidth = w;
    for (const [x, z] of paths) { g.beginPath(); g.moveTo(0, 0); g.lineTo(x, z); g.stroke(); }
    g.beginPath(); g.arc(0, 0, PLAZA + (w - 2.1) / 2, 0, 7); g.fill();
  }
  g.strokeStyle = '#d9b574'; g.lineWidth = 0.09;   // plaza paving
  for (const r of [1.6, 3, 4.4]) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; g.beginPath(); g.moveTo(Math.cos(a) * 1.6, Math.sin(a) * 1.6); g.lineTo(Math.cos(a) * PLAZA, Math.sin(a) * PLAZA); g.stroke(); }
  g.beginPath(); g.arc(POND.x, POND.z, POND.r + 0.5, 0, 7); g.fillStyle = '#f8e5ae'; g.fill();
  g.beginPath(); g.arc(POND.x, POND.z, POND.r - 0.3, 0, 7); g.fillStyle = '#4aa7b5'; g.fill();
  g.restore();
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
{
  const geo = new T.PlaneGeometry(80, 80, 130, 130).rotateX(-Math.PI / 2), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), edge = shoreGap(x, z);
    let y = edge > 1.5 ? 0 : -1.9 * ease(clamp((1.5 - edge) / 5, 0, 1));
    const pond = POND.r - Math.hypot(x - POND.x, z - POND.z);
    if (pond > 0) y = -0.9 * ease(clamp(pond / 1.5, 0, 1));
    p.setY(i, y);
  }
  geo.computeVertexNormals();
  const ground = mesh(geo, new T.MeshLambertMaterial({ map: paintGround() }));
  ground.castShadow = false;
}
const seaMat = new T.MeshPhongMaterial({ color: '#2fb4d6', transparent: true, opacity: 0.82, shininess: 90, specular: '#8fdcee' });
const sea = mesh(new T.PlaneGeometry(260, 260, 130, 130).rotateX(-Math.PI / 2), seaMat, 0, -0.45);
sea.castShadow = false;
const seaFloor = mesh(new T.PlaneGeometry(260, 260, 100, 100).rotateX(-Math.PI / 2), '#dcc486', 0, -1.95);
seaFloor.castShadow = false;

const solids = [{ x: POND.x, z: POND.z, r: POND.r }];   // circles nobody can walk through
const solid = (x, z, r) => { const s = { x, z, r }; solids.push(s); return s; };

// Grass tufts and flowers: hundreds of copies, drawn in one go each (instancing).
function scatter(geo, color, n, y, size) {
  const m = new T.InstancedMesh(geo, mat(color), n), o = new T.Object3D();
  for (let i = 0; i < n;) {
    const x = srand(-24, 24), z = srand(-24, 24);
    if (shoreGap(x, z) < 3.6 || pathGap(x, z) < 1.4 || Math.hypot(x, z) < PLAZA + 0.4 || dist({ x, z }, POND) < POND.r + 0.8) continue;
    o.position.set(x, y, z); o.rotation.y = srand(0, 6); o.scale.setScalar(srand(size * 0.7, size * 1.3)); o.updateMatrix();
    m.setMatrixAt(i++, o.matrix);
  }
  scene.add(m);
}
scatter(new T.ConeGeometry(0.1, 0.42, 4), '#4e9e3a', 420, 0.18, 1);
for (const c of ['#ff7d9c', '#ffd23f', '#ffffff', '#ff8a4a']) scatter(new T.IcosahedronGeometry(0.15, 0), c, 34, 0.24, 1);

// ---------- Trees ----------
const FRUIT = { apple: '#e8412f', doughnut: '#ff8fbf', lightbulb: '#ffe45c' };
const trees = [];
const leafy = ball(1, 14), pine = new T.ConeGeometry(1, 1.3, 9), trunk = tube(0.2, 0.32, 1.6, 9);
const fruitGeo = { apple: ball(0.2, 10), doughnut: ring(0.17, 0.09), lightbulb: ball(0.2, 10) };
for (let tries = 0; trees.length < 28 && tries < 4000; tries++) {
  const x = srand(-24, 24), z = srand(-24, 24);
  if (shoreGap(x, z) < 4 || pathGap(x, z) < 2.4 || Math.hypot(x, z) < 7.5 || dist({ x, z }, POND) < POND.r + 1.8) continue;
  if (LOTS.some(l => Math.hypot(l[0] - x, l[1] - z) < 4.4) || trees.some(t => dist(t, { x, z }) < 3)) continue;
  const g = group(x, 0, z), top = group(0, 0, 0, g), s = srand(0.9, 1.25), kind = trees.length % 3 ? pick(Object.keys(FRUIT)) : null;
  g.scale.setScalar(s); g.rotation.y = srand(0, 6);
  mesh(trunk, '#94613b', 0, 0.8, 0, top);
  if (kind) for (const [a, y, r, c] of [[0, 2.35, 1.2, '#3f9b45'], [0.6, 2.05, 0.85, '#4bab4c'], [-0.7, 2.15, 0.8, '#378c40'], [0.1, 3, 0.8, '#5aba55']])
    mesh(leafy, c, a, y, a * 0.6, top).scale.setScalar(r);
  else for (const [y, r, c] of [[1.7, 1.35, '#2a7d56'], [2.5, 1.08, '#328b60'], [3.25, 0.75, '#3d9a6c']])
    mesh(pine, c, 0, y, 0, top).scale.set(r, 1, r);
  bake(top);
  const fruit = kind ? [0.3, 2.3, 4.4].map(a => mesh(fruitGeo[kind], FRUIT[kind], Math.sin(a) * 1.15, 2.1, Math.cos(a) * 1.15, top)) : [];
  trees.push({ x, z, g, top, kind, fruit, s, solid: solid(x, z, 0.55), regrow: 0 });
}

// ---------- Houses ----------
const glassMat = new T.MeshLambertMaterial({ color: '#bfefff', emissive: '#ffb84d', emissiveIntensity: 0 });
const bulbMat = new T.MeshLambertMaterial({ color: '#fff3c9', emissive: '#ffcf6b', emissiveIntensity: 0 });
function makeHouse([x, z], wall, roof) {
  const g = group(x, 0, z), b = group(0, 0, 0, g);
  mesh(box(4, 2.7, 3.4, 0.25), wall, 0, 1.35, 0, b);
  const r = mesh(new T.CylinderGeometry(0.35, 3.35, 1.9, 4, 6).rotateY(Math.PI / 4), roof, 0, 3.5, 0, b); r.scale.z = 0.87;
  mesh(tube(0.3, 0.3, 1.3, 12), '#8a8f98', 1.1, 4, -0.4, b);
  mesh(tube(0.4, 0.4, 0.2, 12), '#5f656f', 1.1, 4.6, -0.4, b);
  mesh(box(0.95, 1.7, 0.2, 0.1), roof, 0, 0.85, 1.7, b);
  mesh(ball(0.08, 8), '#ffd23f', 0.3, 0.85, 1.84, b);
  for (const s of [-1, 1]) {
    mesh(tube(0.48, 0.48, 0.14, 24).rotateX(Math.PI / 2), '#ffffff', s * 1.25, 1.6, 1.68, b);
    mesh(tube(0.36, 0.36, 0.16, 24).rotateX(Math.PI / 2), glassMat, s * 1.25, 1.6, 1.7, b);
  }
  mesh(box(1.5, 0.12, 0.8, 0.05), '#c9a26a', 0, 0.06, 2.1, b);
  const legs = [-1, 1].map(s => { const l = group(s, 0, 0, g); mesh(tube(0.2, 0.2, 1.6, 10), '#ffb36b', 0, 0.7, 0, l); mesh(box(0.7, 0.3, 1.1, 0.14), '#e2572f', 0, 0.05, 0.2, l); bake(l); l.visible = false; return l; });
  bake(b);
  return { g, b, legs, solid: solid(x, z, 2.5) };
}

// ---------- Robots ----------
function drawFace(bot) {
  const key = bot.mood + (bot.blink ? 1 : 0) + (bot.mouth ? 1 : 0);
  if (key === bot.faceKey) return;
  bot.faceKey = key;
  const g = bot.faceCtx, c = bot.eye;
  g.fillStyle = '#12262e'; g.fillRect(0, 0, 128, 96);
  g.fillStyle = g.strokeStyle = c; g.lineWidth = 8; g.lineCap = 'round';
  for (const x of [38, 90]) {
    g.beginPath();
    if (bot.mood === 'shock') { g.arc(x, 40, 13, 0, 7); g.stroke(); }
    else if (bot.mood === 'happy') { g.arc(x, 46, 12, Math.PI, 0); g.stroke(); }
    else if (bot.mood === 'dizzy') { g.moveTo(x - 10, 30); g.lineTo(x + 10, 50); g.moveTo(x + 10, 30); g.lineTo(x - 10, 50); g.stroke(); }
    else if (bot.blink) { g.moveTo(x - 10, 40); g.lineTo(x + 10, 40); g.stroke(); }
    else { g.ellipse(x, 40, 10, 14, 0, 0, 7); g.fill(); }
  }
  g.beginPath();
  if (bot.mouth || bot.mood === 'shock') { g.ellipse(64, 70, 9, 10, 0, 0, 7); g.fill(); }
  else { g.arc(64, 62, 13, 0.3, Math.PI - 0.3); g.stroke(); }
  bot.faceTex.needsUpdate = true;
}

function makeBot({ name, shape, body, accent, eye = '#7dfbe0', x, z }) {
  const root = group(x, 0, z), rig = group(0, 0, 0, root), c = document.createElement('canvas');
  c.width = 128; c.height = 96;
  const bot = { name, root, rig, eye, x, z, mood: 'calm', faceCtx: c.getContext('2d'), faceTex: new T.CanvasTexture(c), walk: 0, moving: 0, face: 0, blinkAt: rand(3), size: 1, headSize: 1, stun: 0 };
  bot.faceTex.colorSpace = T.SRGBColorSpace;
  bot.legs = [-1, 1].map(s => { const l = group(s * 0.22, 0.45, 0, rig); mesh(tube(0.09, 0.09, 0.4, 8), '#6b7680', 0, -0.15, 0, l); mesh(box(0.28, 0.18, 0.42, 0.08), accent, 0, -0.36, 0.05, l); return l; });
  bot.body = group(0, 0.42, 0, rig);
  mesh(shape === 'kettle' ? tube(0.3, 0.46, 0.7) : box(0.78, 0.7, 0.6, 0.2), body, 0, 0.32, 0, bot.body);
  mesh(tube(0.13, 0.13, 0.06, 16).rotateX(Math.PI / 2), accent, 0, 0.36, shape === 'kettle' ? 0.4 : 0.31, bot.body);
  bot.arms = [-1, 1].map(s => { const a = group(s * 0.47, 0.56, 0, bot.body); mesh(tube(0.075, 0.075, 0.42, 8), '#6b7680', 0, -0.2, 0, a); mesh(ball(0.14, 10), accent, 0, -0.44, 0, a); return a; });
  const h = bot.head = group(0, 1.12, 0, rig);
  let top = 0.92, wide = 1.15, depth = 0.9;
  if (shape === 'fridge') { top = 1.35; mesh(box(1.1, 1.35, 0.9, 0.14), body, 0, 0.67, 0, h); mesh(box(1.12, 0.04, 0.92, 0.02), accent, 0, 0.98, 0, h); mesh(box(0.08, 0.26, 0.1, 0.03), accent, 0.42, 1.17, 0.47, h); }
  else if (shape === 'toaster') { wide = 1.35; top = 0.86; mesh(box(1.35, 0.86, 0.9, 0.28), body, 0, 0.43, 0, h); bot.toast = [-0.17, 0.17].map(z => mesh(box(0.7, 0.55, 0.13, 0.06), '#d99a4e', 0, 0.78, z, h)); bot.toast.forEach(t => t.userData.keep = true); mesh(box(0.14, 0.12, 0.24, 0.05), accent, 0.72, 0.5, 0, h); }
  else if (shape === 'kettle') { top = 1.02; const b = mesh(ball(0.62), body, 0, 0.5, 0, h); b.scale.y = 0.85; mesh(ball(0.12, 10), accent, 0, 1.06, 0, h); const s = mesh(tube(0.08, 0.16, 0.6, 10), accent, 0.72, 0.6, 0, h); s.rotation.z = -0.9; const k = mesh(ring(0.26, 0.06), accent, -0.68, 0.5, 0, h); k.scale.x = 0.8; depth = 1.15; }
  else if (shape === 'vacuum') { top = 0.72; wide = 1.3; mesh(tube(0.68, 0.72, 0.66, 28), body, 0, 0.36, 0, h); mesh(tube(0.4, 0.4, 0.1, 24), accent, 0, 0.7, 0, h); depth = 1.36; }
  else { mesh(box(1.15, 0.92, 0.9, 0.24), body, 0, 0.46, 0, h); for (const s of [-1, 1]) mesh(tube(0.16, 0.16, 0.12, 14).rotateZ(Math.PI / 2), accent, s * 0.62, 0.46, 0, h); mesh(tube(0.025, 0.025, 0.3, 6), '#6b7680', 0.3, 1.02, -0.1, h); mesh(ball(0.09, 10), accent, 0.3, 1.2, -0.1, h); }
  const faceY = shape === 'fridge' ? 0.55 : shape === 'kettle' ? 0.5 : shape === 'vacuum' ? 0.36 : 0.45;
  mesh(box(0.86, 0.6, 0.1, 0.05), '#12262e', 0, faceY, depth / 2 - 0.02, h);
  mesh(new T.PlaneGeometry(0.76, 0.52), new T.MeshBasicMaterial({ map: bot.faceTex }), 0, faceY, depth / 2 + 0.036, h).castShadow = false;
  [h, bot.body, ...bot.legs, ...bot.arms].forEach(bake);
  bot.hat = group(0, top, 0, h);
  drawFace(bot);
  return bot;
}

const player = makeBot({ name: 'r0b0t5', shape: 'box', body: '#f4f7f8', accent: '#ff5a3c', x: 0, z: 3.6 });
const CAST = [
  { name: 'Toastina', shape: 'toaster', body: '#ffb3c7', accent: '#c7355c', roof: '#d9476e', wall: '#ffe3ea', pitch: 1.5, wants: 'doughnut',
    lines: ['I have been toasting the same slice since Tuesday. We are in love.', 'I dreamed I was a waffle iron. I woke up screaming, and also flat.', 'Somebody put a letter in my slot. It is a very crispy letter now.', 'People say I run hot. People are correct. Please stand back.'] },
  { name: 'Gerald', shape: 'fridge', body: '#a9d9e8', accent: '#2f6f8f', roof: '#2f7ea6', wall: '#e2f4fa', pitch: 0.6, wants: 'fish',
    lines: ['When you close my door, the light stays on. I just want you to know that I know.', 'I contain one mustard. It is my whole personality.', 'I am cool. This is not a boast. It is four degrees in here.', 'Someone left a casserole in me in 2019. We speak sometimes.'] },
  { name: 'Lady Steamsworth', shape: 'kettle', body: '#ffd23f', accent: '#a8571b', roof: '#a8571b', wall: '#fff3c4', pitch: 1.2, wants: 'apple',
    lines: ['I am FINE. The whistling is unrelated.', 'I was once in a museum. As a visitor. They tried to keep me.', 'One does not simply boil. One is brought to it by one\'s neighbours.', 'My cousin is a teapot. We do not discuss the spout incident.'] },
  { name: 'Crumb', shape: 'vacuum', body: '#8c9a5b', accent: '#e9e35b', roof: '#6d7a3c', wall: '#eef0cf', pitch: 1.8, wants: 'lightbulb',
    lines: ['I ate a sock. I ate a second sock. Now they are a pair again.', 'The beach is my nemesis. I have only cleaned eleven percent of it.', 'I bumped into a wall today. Then I turned slightly and bumped into it again. Good day.', 'Do not ask what is in the bag. We do not ask what is in the bag.'] },
  { name: 'Unit 7', shape: 'box', body: '#b79ae0', accent: '#5b3a94', roof: '#6c48aa', wall: '#efe6fb', pitch: 0.9, wants: 'boot',
    lines: ['I am a normal villager. I enjoy eating the food. With my mouth.', 'Units 1 through 6 are on holiday. Do not look behind my house.', 'I tried to take over the world, but the world has so many stairs.', 'Prove you are not a robot. Ha. Ha. That is a joke we have.'] }
];
const houses = [];
const villagers = CAST.map((c, i) => {
  const h = makeHouse(LOTS[i], c.wall, c.roof);
  houses.push(h);
  h.owner = c.name; h.lot = i;
  const a = i / CAST.length * Math.PI * 2 + 0.9;
  const b = makeBot({ ...c, x: Math.sin(a) * 4.3, z: Math.cos(a) * 4.3 - 0.6 });
  const { body, ...rest } = c;   // body is a colour here, but a 3D part on the robot
  return Object.assign(b, { ...rest, next: rand(1, 5), goal: null, talks: 0, lastTalk: -99, line: Math.floor(rand(4)) });
});
const everyone = [player, ...villagers];

// ---------- Props ----------
for (const [x, z] of [[-4.6, 2.6], [4.6, 2.6], [-4, -3.6], [4, -3.6]]) {   // lamps
  const g = group(x, 0, z);
  mesh(tube(0.07, 0.12, 2.6, 8), '#3b5560', 0, 1.3, 0, g);
  mesh(ball(0.3, 14), bulbMat, 0, 2.75, 0, g);
  mesh(tube(0.12, 0.34, 0.16, 14), '#3b5560', 0, 3.02, 0, g);
  solid(x, z, 0.25);
}
const button = group(0, 0, 0);   // the big red button
mesh(tube(0.75, 0.9, 0.8, 24), '#f3f5f5', 0, 0.4, 0, button);
mesh(tube(0.77, 0.77, 0.14, 24), '#ffd23f', 0, 0.78, 0, button);
const redTop = mesh(new T.SphereGeometry(0.58, 24, 12, 0, 7, 0, Math.PI / 2), '#f0321e', 0, 0.84, 0, button);
solid(0, 0, 0.95);
function sign(text, w, h, bg, fg) {
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w);
  const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 512, c.height); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  const rows = text.split('\n'), size = Math.min(c.height / rows.length * 0.75, 900 / Math.max(...rows.map(r => r.length)));
  g.font = `900 ${size}px ui-rounded, Nunito, sans-serif`;
  rows.forEach((r, i) => g.fillText(r, 256, c.height * (i + 0.5) / rows.length + size * 0.04));
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
  return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshLambertMaterial({ map: t }));
}
{
  const g = group(1.75, 0, 0.1); g.rotation.y = -0.25;
  mesh(tube(0.06, 0.06, 1.3, 8), '#94613b', 0, 0.6, 0, g);
  mesh(box(1.5, 0.75, 0.1, 0.05), '#ffffff', 0, 1.35, 0, g);
  const s = sign('DO NOT\nPRESS', 1.38, 0.63, '#ffffff', '#c9341a'); s.position.set(0, 1.35, 0.056); g.add(s);
}
const machine = group(6.4, 0, -4.2); machine.rotation.y = -0.6;   // hat machine
mesh(box(1.5, 2.5, 1.1, 0.16), '#ff5a3c', 0, 1.25, 0, machine);
mesh(box(1.2, 1.2, 0.1, 0.05), glassMat, 0, 1.35, 0.54, machine);
mesh(box(0.9, 0.25, 0.1, 0.05), '#3b1a12', 0, 0.42, 0.54, machine);
{ const s = sign('HATS', 1.2, 0.34, '#ffd23f', '#7a2411'); s.position.set(0, 2.2, 0.56); machine.add(s); }
[['#6c48aa', -0.3], ['#ffd23f', 0.3]].forEach(([c, x]) => { mesh(tube(0.13, 0.13, 0.3, 14), c, x, 1.4, 0.58, machine); mesh(tube(0.24, 0.24, 0.04, 16), c, x, 1.24, 0.6, machine); });
bake(machine);
solid(6.4, -4.2, 0.95);
const bin = group(-6.3, 0, -3.4); bin.rotation.y = 0.6;   // Binjamin
mesh(tube(0.62, 0.5, 1.3, 20), '#4d9b8a', 0, 0.65, 0, bin);
const lid = group(0, 1.32, -0.55, bin); mesh(tube(0.3, 0.7, 0.22, 20), '#37776a', 0, 0.1, 0.55, lid); mesh(ball(0.1, 8), '#ffd23f', 0, 0.28, 0.55, lid);
for (const s of [-1, 1]) { mesh(ball(0.17, 12), '#ffffff', s * 0.22, 0.95, 0.5, bin); mesh(ball(0.08, 8), '#12262e', s * 0.22, 0.95, 0.64, bin); }
bake(bin); bake(lid);
solid(-6.3, -3.4, 0.8);

const clouds = Array.from({ length: 7 }, (_, i) => {
  const g = group(srand(-50, 50), 13 + srand(0, 5), -20 - srand(0, 26));
  for (const [x, y, r] of [[-1.6, 0, 1.2], [0, 0.4, 1.7], [1.7, 0, 1.3]]) mesh(leafy, new T.MeshLambertMaterial({ color: '#fff', emissive: '#fff', emissiveIntensity: 0.3, fog: false }), x, y, 0, g).scale.setScalar(r);
  g.traverse(o => o.castShadow = false);
  return g;
});
const marker = mesh(new T.ConeGeometry(0.2, 0.36, 4).rotateX(Math.PI), mat('#ffd23f', 0.6)); marker.castShadow = false;

// ---------- Items ----------
const ITEMS = {
  apple: [5, 'apple'], doughnut: [8, 'doughnut'], lightbulb: [10, 'lightbulb'],
  fish: [12, 'fish'], boot: [6, 'left boot'], router: [25, 'wet router (still blinking)'],
  rod: [18, 'another fishing rod'], bill: [1, 'electricity bill, addressed to you'], sock: [60, 'space sock'],
  spoon: [9, 'spoon that is too big'], tooth: [14, 'dinosaur tooth (human-sized)'], remote: [16, 'remote control for something']
};
const drops = [];
function itemModel(kind) {
  const g = new T.Group();
  if (FRUIT[kind]) mesh(fruitGeo[kind], FRUIT[kind], 0, 0.2, 0, g).scale.setScalar(1.3);
  else if (kind === 'fish') { const b = mesh(ball(0.26, 12), '#4f8fe0', 0, 0.2, 0, g); b.scale.set(1.5, 0.9, 0.5); const t = mesh(new T.ConeGeometry(0.2, 0.3, 4), '#2f66b5', -0.48, 0.2, 0, g); t.rotation.z = -Math.PI / 2; t.scale.z = 0.4; for (const s of [-1, 1]) mesh(ball(0.05, 6), '#ffffff', 0.24, 0.27, s * 0.1, g); }
  else if (kind === 'sock') { mesh(box(0.55, 1.2, 0.5, 0.2), '#ff7d9c', 0, 0.8, 0, g); mesh(box(0.55, 0.5, 1.1, 0.22), '#ff7d9c', 0, 0.25, 0.3, g); mesh(box(0.6, 0.22, 0.56, 0.08), '#ffffff', 0, 1.35, 0, g); }
  else mesh(box(0.4, 0.4, 0.4, 0.1), '#c9a26a', 0, 0.2, 0, g);
  return g;
}
function drop(kind, x, z, y = 2) {
  if (drops.length > 45) scene.remove(drops.shift().g);
  const g = itemModel(kind);
  g.position.set(x, y, z); g.rotation.y = rand(6);
  scene.add(g);
  const d = { kind, g, x, z, vy: 0 };
  drops.push(d);
  return d;
}
const digs = [];
function addDig() {
  for (let i = 0; i < 200; i++) {
    const x = rand(-22, 22), z = rand(-22, 22);
    if (shoreGap(x, z) < 4 || pathGap(x, z) < 1.5 || solids.some(s => dist(s, { x, z }) < s.r + 1)) continue;
    const g = group(x, 0.05, z);
    for (const a of [0.8, -0.8]) mesh(box(0.8, 0.07, 0.16, 0.03), '#8a5a2e', 0, 0, 0, g).rotation.y = a;
    digs.push({ x, z, g });
    return;
  }
}
for (let i = 0; i < 5; i++) addDig();

// Confetti, splashes and hearts share one pool of little squares.
const BITS = 260, bitMesh = new T.InstancedMesh(new T.BoxGeometry(0.15, 0.15, 0.05), new T.MeshLambertMaterial({ emissive: '#fff', emissiveIntensity: 0.12 }), BITS);
const bits = Array.from({ length: BITS }, () => ({ life: 0, p: new T.Vector3(), v: new T.Vector3() })), bitObj = new T.Object3D(), tint = new T.Color();
bitMesh.frustumCulled = false; scene.add(bitMesh);
let nextBit = 0;
for (let i = 0; i < BITS; i++) bitMesh.setColorAt(i, tint);
function burst(x, y, z, n, colors, power = 4) {
  for (let i = 0; i < n; i++) {
    const b = bits[nextBit];
    b.life = rand(0.8, 1.8); b.p.set(x, y, z); b.v.set(rand(-1, 1) * power, rand(0.5, 1.6) * power, rand(-1, 1) * power);
    bitMesh.setColorAt(nextBit, tint.set(pick(colors)));
    nextBit = (nextBit + 1) % BITS;
  }
  bitMesh.instanceColor.needsUpdate = true;
}
const PARTY = ['#ff5a3c', '#ffd23f', '#4fc3e8', '#ff7d9c', '#7bcb58', '#ffffff'];

// ---------- Sound ----------
let audio, master, muted = false;
function note(freq, at = 0, len = 0.15, type = 'triangle', vol = 0.15, slideTo) {
  if (!audio || muted) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(master); o.start(t); o.stop(t + len + 0.03);
}
const sfx = {
  pick: () => [660, 880].forEach((f, i) => note(f, i * 0.07)),
  coin: () => [784, 988, 1318].forEach((f, i) => note(f, i * 0.07, 0.2)),
  shake: () => [0, 1, 2, 3].forEach(i => note(rand(180, 260), i * 0.08, 0.06, 'square', 0.04)),
  splash: () => note(500, 0, 0.25, 'sine', 0.2, 120),
  honk: () => { note(330, 0, 0.18, 'sawtooth', 0.13, 290); note(350, 0.22, 0.22, 'sawtooth', 0.13, 280); },
  boom: () => note(140, 0, 0.7, 'sawtooth', 0.25, 30),
  news: () => [523, 523, 784].forEach((f, i) => note(f, i * 0.1, 0.18, 'square', 0.07)),
  zap: () => note(1200, 0, 0.4, 'sawtooth', 0.07, 200),
  ufo: () => { for (let i = 0; i < 8; i++) note(500 + (i % 2) * 180, i * 0.22, 0.22, 'sine', 0.09); },
  quack: () => note(170, 0, 0.6, 'sawtooth', 0.2, 90)
};
// A lazy tune: each beat, a bass note and maybe a melody note from the chord.
const CHORDS = [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 17]];
let beat = 0, beatAt = 0;
function music(dt) {
  if (!audio || muted) return;
  beatAt -= dt * (partyMode ? 2.1 : 1);
  if (beatAt > 0) return;
  beatAt = 0.34;
  const ch = CHORDS[Math.floor(beat / 8) % 4], hz = n => 261.6 * 2 ** (n / 12);
  if (beat % 4 === 0) note(hz(ch[0] - 12), 0, 0.6, 'sine', 0.11);
  if (partyMode || Math.random() < 0.55) note(hz(pick(ch) + (Math.random() < 0.3 ? 12 : 0)), 0, 0.4, 'triangle', 0.045);
  beat++;
}

// ---------- Saved state and screens ----------
const HATS = [['None', 0], ['Traffic cone', 30], ['Top hat', 60], ['Propeller cap', 90], ['Fried egg', 120], ['Smaller robot', 200], ['Crown of nonsense', 0]];
const state = { bolts: 0, bag: {}, log: {}, hats: [0], hat: 0, mayor: false, done: false };
const SAVE = 'bolt-hollow-1';
function save() { try { localStorage.setItem(SAVE, JSON.stringify(state)); } catch (e) { /* playing without saving is fine */ } }

function drawHat() {
  const h = player.hat; h.clear();
  const n = state.hat;
  if (n === 1) { mesh(new T.ConeGeometry(0.34, 0.85, 20), '#ff7a1f', 0, 0.42, 0, h); mesh(tube(0.17, 0.24, 0.2), '#ffffff', 0, 0.45, 0, h); mesh(box(0.9, 0.08, 0.9, 0.03), '#ff7a1f', 0, 0.03, 0, h); }
  if (n === 2) { mesh(tube(0.62, 0.62, 0.07, 24), '#22252e', 0, 0.03, 0, h); mesh(tube(0.42, 0.38, 0.75, 24), '#22252e', 0, 0.4, 0, h); mesh(tube(0.4, 0.4, 0.13, 24), '#c9341a', 0, 0.14, 0, h); }
  if (n === 3) { mesh(new T.SphereGeometry(0.46, 20, 10, 0, 7, 0, Math.PI / 2), '#4fc3e8', 0, 0, 0, h); mesh(tube(0.03, 0.03, 0.25, 6), '#6b7680', 0, 0.55, 0, h); const p = mesh(box(1.1, 0.05, 0.16, 0.02), '#ffd23f', 0, 0.68, 0, h); p.name = 'spin'; }
  if (n === 4) { const w = mesh(ball(0.6), '#ffffff', 0, 0.04, 0, h); w.scale.y = 0.14; mesh(ball(0.24, 14), '#ffb81f', 0.05, 0.1, 0, h).scale.y = 0.7; }
  if (n === 5) { mesh(box(0.34, 0.3, 0.28, 0.08), '#ffd23f', 0, 0.16, 0, h); mesh(box(0.5, 0.4, 0.4, 0.12), '#ffd23f', 0, 0.52, 0, h); for (const s of [-1, 1]) mesh(ball(0.06, 8), '#12262e', s * 0.12, 0.54, 0.2, h); }
  if (n === 6) { mesh(tube(0.45, 0.4, 0.28, 24), '#ffc21a', 0, 0.14, 0, h); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; mesh(new T.ConeGeometry(0.13, 0.34, 8), '#ffc21a', Math.sin(a) * 0.36, 0.4, Math.cos(a) * 0.36, h); } }
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function refresh() {
  $('bolts').textContent = plural(state.bolts, 'bolt');
  const found = LOG.filter(l => state.log[l[0]]).length;
  $('logbtn').textContent = `Things that happened ${found}/${LOG.length}`;
  $('logcount').textContent = found === LOG.length ? 'Everything has happened. The village denies all of it.' : `${found} of ${LOG.length} so far. The rest are only a matter of time.`;
  $('loglist').innerHTML = LOG.map(([id, title, text, hint]) => state.log[id] ? `<li><b>${title}</b>${text}</li>` : `<li class="no"><b>Has not happened yet</b>${hint}</li>`).join('');
  const kinds = Object.keys(state.bag).filter(k => state.bag[k] > 0 && ITEMS[k]);
  $('baglist').innerHTML = kinds.length ? kinds.map(k => `<li><span>${ITEMS[k][1]} × ${Number(state.bag[k])}</span><span>worth ${ITEMS[k][0]} each</span></li>`).join('') : '<li>Empty, apart from some lint. Shake a tree, go fishing, or dig where you see an X.</li>';
  $('hatlist').innerHTML = HATS.map(([name, cost], i) => {
    const own = state.hats.includes(i);
    if (i === 6 && !own) return `<li><span>${name}</span><span>See everything happen</span></li>`;
    return `<li><span>${name}</span><button data-hat="${i}" ${!own && state.bolts < cost ? 'disabled' : ''}>${state.hat === i ? 'Wearing' : own ? 'Wear' : `Buy for ${cost}`}</button></li>`;
  }).join('');
  save();
}
const earn = n => { state.bolts = Math.max(0, state.bolts + n); refresh(); };
const give = (kind, n = 1) => { state.bag[kind] = (state.bag[kind] || 0) + n; refresh(); };

let newsTimer;
function news(title, text) {
  $('news').children[0].textContent = title; $('news').children[1].textContent = text;
  $('news').classList.add('on'); sfx.news();
  clearTimeout(newsTimer); newsTimer = setTimeout(() => $('news').classList.remove('on'), 5200);
}

// ---------- Talking ----------
let talk = null;   // { bot, lines, i, shown, done }
function say(bot, lines, done) {
  talk = { bot, lines: [].concat(lines), i: 0, shown: 0, done, tick: 0 };
  $('talk').hidden = false; $('act').hidden = true; document.body.classList.add('talking');
  $('talk').querySelector('.name').textContent = bot.name;
}
function advance() {
  if (!talk) return;
  const line = talk.lines[talk.i];
  if (talk.shown < line.length) { talk.shown = line.length; return; }
  talk.shown = 0;
  if (++talk.i < talk.lines.length) return;
  const { done, bot } = talk;
  if (bot.faceTex) { bot.mouth = false; drawFace(bot); }
  talk = null; $('talk').hidden = true; document.body.classList.remove('talking');
  if (done) done();
}
function runTalk(dt) {
  const line = talk.lines[talk.i], before = Math.floor(talk.shown);
  talk.shown = Math.min(line.length, talk.shown + dt * 38);
  const now = Math.floor(talk.shown);
  $('talk').querySelector('.text').textContent = line.slice(0, now);
  if (now > before && now % 2 === 0 && /[a-z0-9]/i.test(line[now - 1])) {   // robot babble, one blip every other letter
    const deep = talk.bot.size > 2 ? 0.35 : 1;
    note((230 + (line.charCodeAt(now - 1) % 14) * 22) * (talk.bot.pitch || 1) * deep, 0, 0.06, 'square', 0.035);
  }
  if (talk.bot.faceTex) talk.bot.mouth = talk.shown < line.length && Math.floor(talk.shown / 3) % 2 === 0;
}

// ---------- Events: the silly part ----------
// id, headline, what happened, hint shown before it has happened
const LOG = [
  ['ufo', 'Aliens borrowed a tree', 'They gave it back. It is upside down. Nobody wants to bring it up.', 'Something about the sky.'],
  ['fish', 'It rained fish', 'The forecast had said "mostly dry". The fish also seemed surprised.', 'Bring an umbrella. A strong one.'],
  ['house', 'A house left', 'It stood up, stretched, and moved somewhere with better light.', 'Property is not always fixed.'],
  ['goose', 'You were robbed by a goose', 'It showed no remorse. It has never shown remorse.', 'Honk.'],
  ['gravity', 'Gravity took a break', 'It is entitled to one every six hours. Please check the handbook.', 'What goes down.'],
  ['duck', 'An enormous duck looked at the village', 'It said nothing. It judged everyone. It left.', 'Something in the sea.'],
  ['disco', 'Emergency disco', 'All robots were legally required to dance. Compliance was total.', 'Check your dancing licence.'],
  ['giant', 'Somebody got very big', 'The label clearly said "add water slowly".', 'Mind the feet.'],
  ['wedding', 'A robot married a toaster', 'It was a beautiful ceremony. The bread wept.', 'Love is in the wiring.'],
  ['mayor', 'A potato was elected mayor', 'It ran unopposed, and also did not run. Approval rating: 94%.', 'Democracy.'],
  ['sock', 'A meteor hit. It was a sock', 'Scientists are baffled. The other one is still out there.', 'Laundry from above.'],
  ['heads', 'Big head day', 'Not a holiday. Not a choice. Just a day.', 'Think large.'],
  ['drones', 'You upset the tree drones', 'They live in the trees. They were having a meeting.', 'Shake enough trees.'],
  ['explode', 'You talked someone to pieces', 'They got better. They asked for some space.', 'Talk to one robot far too much.'],
  ['plug', 'You pulled the plug out of the ocean', 'You put it back. Everyone saw.', 'Keep fishing.'],
  ['mole', 'You dug into someone\'s bathroom', 'A mole was in there. Words were said.', 'Keep digging.']
];
function happened(id, extra) {
  const [, title, text] = LOG.find(l => l[0] === id);
  const isNew = !state.log[id];
  state.log[id] = 1;
  news(title, extra || text);
  if (isNew) earn(10); else refresh();
  if (!state.done && LOG.every(l => state.log[l[0]])) {
    state.done = true;
    wait(7, () => { state.hats.push(6); state.hat = 6; drawHat(); refresh(); news('Everything has happened', 'You have been awarded the Crown of nonsense. Wear it with worry.'); sfx.coin(); burst(player.x, 3, player.z, 120, PARTY, 6); });
  }
}
let busy = false, partyMode = false, floatK = 0, shake = 0, gaze = 0, gazeK = 0, seaDrop = 0, mayor = null, goose = null, drones = null;
const finish = () => { busy = false; };
const spare = () => villagers.filter(v => !talk || talk.bot !== v);

const EVENTS = {
  ufo() {
    const tree = trees.filter(t => !t.flipped && !t.busy).sort((a, b) => dist(a, player) - dist(b, player))[0];
    if (!tree) return finish();
    tree.busy = true; tree.top.scale.y = 1;
    const u = group(tree.x, 30, tree.z), beamMat = new T.MeshBasicMaterial({ color: '#c8ff6b', transparent: true, opacity: 0.35, depthWrite: false });
    const hull = mesh(ball(2.2), '#9aa7b8', 0, 0, 0, u); hull.scale.y = 0.28;
    mesh(ball(1), '#8df0dc', 0, 0.45, 0, u).scale.y = 0.8;
    for (let i = 0; i < 8; i++) mesh(ball(0.17, 8), mat(i % 2 ? '#ffd23f' : '#ff5a3c', 0.8), Math.sin(i * 0.785) * 1.9, -0.05, Math.cos(i * 0.785) * 1.9, u);
    const beam = mesh(new T.CylinderGeometry(0.6, 1.9, 8, 24, 6, true), beamMat, 0, -4, 0, u); beam.castShadow = false; beam.visible = false;
    sfx.ufo();
    anim(1.8, k => { u.position.y = mix(30, 7.2, ease(k)); u.rotation.y += 0.05; }, () => {
      beam.visible = true; sfx.zap(); happened('ufo');
      anim(2.4, k => { tree.g.position.y = ease(k) * 7; tree.g.scale.setScalar(tree.s * (1 - k * 0.9)); tree.g.rotation.y += 0.1; u.rotation.y += 0.05; }, () => {
        tree.g.visible = beam.visible = false; sfx.ufo();
        anim(2, () => { u.rotation.y += 0.05; u.rotation.z = Math.sin(performance.now() / 90) * 0.12; }, () => {
          tree.g.visible = beam.visible = true; tree.g.rotation.x = Math.PI; tree.flipped = true; sfx.zap();
          anim(1.8, k => { tree.g.position.y = mix(7, 3.5 * tree.s, ease(k)); tree.g.scale.setScalar(tree.s * (0.1 + k * 0.9)); }, () => {
            beam.visible = false; tree.busy = false;
            anim(1.4, k => { u.position.y = 7.2 + k * k * 34; u.position.x += k; }, () => { scene.remove(u); finish(); });
          });
        });
      });
    });
  },
  fish() {
    happened('fish');
    let n = 0;
    anim(5, (k) => { while (n < k * 18) { n++; const x = player.x + rand(-7, 7), z = player.z + rand(-7, 5); if (shoreGap(x, z) > 1.5 && dist({ x, z }, POND) > POND.r) { drop('fish', x, z, 14); note(rand(500, 900), 0, 0.3, 'sine', 0.05, 200); } } }, finish);
  },
  house() {
    const used = houses.map(h => h.lot), free = LOTS.map((_, i) => i).filter(i => !used.includes(i) && Math.hypot(LOTS[i][0] - player.x, LOTS[i][1] - player.z) > 4);
    const h = houses.slice().sort((a, b) => dist(a.solid, player) - dist(b.solid, player))[Math.floor(rand(2))], to = pick(free);
    const [x, z] = LOTS[to], a = { x: h.solid.x, z: h.solid.z }, len = Math.hypot(x - a.x, z - a.z);
    h.lot = to;
    happened('house', `${h.owner}'s house stood up, stretched, and moved somewhere with better light.`);
    h.legs.forEach(l => l.visible = true);
    anim(1, k => h.b.position.y = ease(k) * 1.4, () => {
      let step = 0;
      anim(len / 4.2, (k, t) => {
        h.g.position.x = h.solid.x = mix(a.x, x, k); h.g.position.z = h.solid.z = mix(a.z, z, k);
        h.g.rotation.y = Math.atan2(x - a.x, z - a.z) * Math.min(1, t * 2, (1 - k) * 6);
        h.b.rotation.z = Math.sin(t * 9) * 0.07;
        h.legs.forEach((l, i) => { l.position.y = Math.max(0, Math.sin(t * 9 + i * Math.PI)) * 0.6; l.position.z = Math.cos(t * 9 + i * Math.PI) * 0.6; });
        if (t * 9 / Math.PI > step) { step++; note(80, 0, 0.12, 'square', 0.08, 50); shake = Math.max(shake, 0.12); }
      }, () => { h.b.rotation.z = h.g.rotation.y = 0; anim(0.6, k => h.b.position.y = (1 - k) * 1.4, () => { h.legs.forEach(l => l.visible = false); burst(x, 0.3, z + 2, 20, ['#e9cf8f', '#fff'], 3); finish(); }); });
    });
  },
  goose() {
    const a = rand(6), g = group(player.x + Math.sin(a) * 9, 0, player.z + Math.cos(a) * 9);
    const b = mesh(ball(0.5, 16), '#ffffff', 0, 0.75, 0, g); b.scale.set(0.8, 0.75, 1.2);
    mesh(tube(0.11, 0.15, 0.8, 10), '#ffffff', 0, 1.25, 0.45, g); mesh(ball(0.2, 12), '#ffffff', 0, 1.7, 0.5, g);
    const beak = mesh(new T.ConeGeometry(0.1, 0.32, 8), '#ff8a1f', 0, 1.67, 0.8, g); beak.rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) { mesh(ball(0.035, 6), '#12262e', s * 0.15, 1.76, 0.6, g); mesh(tube(0.04, 0.04, 0.4, 6), '#ff8a1f', s * 0.18, 0.2, 0, g); mesh(box(0.2, 0.06, 0.3, 0.02), '#ff8a1f', s * 0.18, 0.03, 0.08, g); }
    goose = { g, x: g.position.x, z: g.position.z, phase: 'hunt', t: 0, loot: null };
    sfx.honk();
  },
  gravity() {
    happened('gravity'); note(200, 0, 1.2, 'sine', 0.15, 700);
    everyone.forEach(b => b.mood = 'shock');
    anim(9, k => floatK = Math.min(1, k * 7, (1 - k) * 12), () => { floatK = 0; shake = 0.5; sfx.boom(); everyone.forEach(b => b.mood = 'calm'); finish(); });
  },
  duck() {
    const a = clamp(player.x / 26, -0.5, 0.5) + (player.x > 0 ? -0.24 : 0.24), x = Math.sin(a) * 34, z = -Math.cos(a) * 34, d = group(x, -20, z); d.scale.setScalar(6.5);
    const b = mesh(ball(1.3, 28), '#ffd21f', 0, 0.6, 0, d); b.scale.set(1, 0.8, 1.25);
    mesh(ball(0.85, 28), '#ffd21f', 0, 2, 0.6, d);
    const beak = mesh(ball(0.38, 16), '#ff7a1f', 0, 1.9, 1.45, d); beak.scale.set(1.1, 0.4, 0.9);
    for (const s of [-1, 1]) { mesh(ball(0.14, 12), '#12262e', s * 0.42, 2.25, 1.24, d); mesh(ball(0.05, 8), '#ffffff', s * 0.4, 2.31, 1.36, d); }
    const tail = mesh(new T.ConeGeometry(0.45, 0.9, 12), '#ffd21f', 0, 1.2, -1.5, d); tail.rotation.x = -0.9;
    happened('duck'); sfx.quack(); wait(3.5, sfx.quack);
    villagers.forEach(v => { v.mood = 'shock'; v.look = d.position; });
    anim(15, (k, t) => { d.position.y = -20 + 20 * ease(clamp(t / 3, 0, 1)) * ease(clamp((15 - t) / 3, 0, 1)) + Math.sin(t * 1.5) * 0.3; d.rotation.y = Math.atan2(player.x - x, player.z - z); d.rotation.z = Math.sin(t) * 0.05; },
      () => { scene.remove(d); villagers.forEach(v => { v.mood = 'calm'; v.look = null; }); finish(); });
  },
  disco() {
    const b = group(0, 14, 0); mesh(new T.IcosahedronGeometry(1.1, 2), new T.MeshPhongMaterial({ color: '#dfe9f5', flatShading: true, shininess: 100, specular: '#ffffff' }), 0, 0, 0, b); mesh(tube(0.03, 0.03, 20, 5), '#6b7680', 0, 11, 0, b);
    happened('disco'); partyMode = true; everyone.forEach(v => v.mood = 'happy');
    anim(12, (k, t) => { b.position.y = mix(14, 6, ease(Math.min(1, k * 6))); b.rotation.y = t * 2; lampLight.color.setHSL((t * 0.7) % 1, 1, 0.55); lampLight.intensity = 160; if (Math.random() < 0.12) burst(rand(-5, 5), 4, rand(-5, 5), 3, PARTY, 2); },
      () => { scene.remove(b); partyMode = false; lampLight.color.set('#ffc36b'); everyone.forEach(v => v.mood = 'calm'); finish(); });
  },
  giant() {
    const v = spare().sort((a, b) => dist(a, player) - dist(b, player))[0];
    happened('giant', `${v.name} got very big. The label clearly said "add water slowly".`); note(120, 0, 1.4, 'sawtooth', 0.12, 40);
    anim(16, (k, t) => { v.size = 1 + 3.4 * ease(clamp(t / 1.5, 0, 1)) * ease(clamp((16 - t) / 1, 0, 1)); if (v.moving > 0.5) shake = Math.max(shake, 0.06); }, () => { v.size = 1; finish(); });
  },
  wedding() {
    const v = pick(spare().filter(v => v.shape !== 'toaster')), x = -2.2, z = 2.6;
    const t = group(x + 1, 0, z); mesh(box(0.9, 0.62, 0.5, 0.18), '#dfe6ea', 0, 0.75, 0, t); mesh(box(0.5, 0.4, 0.1, 0.04), '#d99a4e', 0, 1.05, 0, t); mesh(box(0.8, 0.44, 0.7, 0.08), '#c98d9f', 0, 0.22, 0, t);
    const veil = mesh(new T.ConeGeometry(0.5, 0.9, 16, 3, true), new T.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, side: T.DoubleSide }), 0, 1.15, -0.2, t); veil.rotation.x = 0.3;
    villagers.forEach((g, i) => { const a = i / 5 * 3 - 1.5; g.goal = g === v ? { x, z } : { x: x + 0.5 + Math.sin(a) * 2.4, z: z + 1 + Math.cos(a) * 1.8 }; g.guest = true; g.mood = 'happy'; g.look = g === v ? { x, z: z + 9 } : t.position; });
    happened('wedding', `${v.name} married a toaster. It was a beautiful ceremony. The bread wept.`);
    [523, 523, 523, 523, 698, 659, 587, 523].forEach((f, i) => note(f, 1 + i * 0.28, 0.3));
    let n = 0;
    anim(13, (k, s) => { if (s > 3 + n * 1.4) { n++; burst(x + 0.5, 2.5, z, 22, ['#ff7d9c', '#ffffff', '#ff5a3c'], 3); } },
      () => { scene.remove(t); villagers.forEach(g => { g.guest = false; g.goal = g.look = null; g.mood = 'calm'; }); finish(); });
  },
  mayor() {
    makeMayor(); burst(mayor.x, 2.5, mayor.z, 70, PARTY, 5); state.mayor = true;
    happened('mayor'); sfx.coin(); wait(3, finish);
  },
  sock() {
    let x, z; do { x = player.x + rand(-5, 5); z = player.z + rand(-6, 1); } while (shoreGap(x, z) < 3 || solids.some(s => dist(s, { x, z }) < s.r + 0.8));
    note(1400, 0, 1.6, 'sine', 0.12, 200);
    const s = itemModel('sock'); s.scale.setScalar(1.6); scene.add(s);
    anim(1.6, (k, t) => { s.position.set(x + (1 - k) * 14, (1 - k) * 28, z - (1 - k) * 8); s.rotation.z = t * 9; burst(s.position.x, s.position.y, s.position.z, 1, ['#ff8a1f', '#ffd23f'], 1); }, () => {
      scene.remove(s); drop('sock', x, z, 0.1); shake = 0.9; sfx.boom(); burst(x, 0.4, z, 60, ['#ff8a1f', '#ffd23f', '#94613b'], 6); happened('sock'); wait(3, finish);
    });
  },
  heads() {
    happened('heads'); everyone.forEach(b => b.mood = 'shock');
    anim(14, (k, t) => { const s = 1 + 1.3 * ease(clamp(t, 0, 1)) * ease(clamp(14 - t, 0, 1)); everyone.forEach(b => b.headSize = s); if (t > 3) everyone.forEach(b => b.mood = 'calm'); }, () => { everyone.forEach(b => b.headSize = 1); finish(); });
  }
};
function makeMayor() {
  if (mayor) return;
  const g = group(3.1, 0, 3.4); g.rotation.y = -0.3;
  mesh(box(1.1, 0.9, 0.9, 0.08), '#a8571b', 0, 0.45, 0, g);
  const p = mesh(ball(0.42, 14), '#cf9f5b', 0, 1.35, 0, g); p.scale.set(0.95, 1.2, 0.9);
  mesh(tube(0.4, 0.4, 0.05, 20), '#22252e', 0, 1.78, 0, g); mesh(tube(0.26, 0.24, 0.45, 20), '#22252e', 0, 2, 0, g);
  const s = sign('MAYOR', 0.8, 0.28, '#ffffff', '#c9341a'); s.position.set(0, 0.5, 0.46); g.add(s);
  mayor = { name: 'Mayor Potato', x: 3.1, z: 3.4, g, pitch: 0.4, solid: solid(3.1, 3.4, 0.7) };
}
let nextEvent = 14;
function randomEvent() {
  if (busy) return false;
  let ids = Object.keys(EVENTS).filter(id => id !== 'mayor' || !mayor);
  const fresh = ids.filter(id => !state.log[id]);
  if (fresh.length) ids = fresh;
  trigger(pick(ids));
  return true;
}
function trigger(id) { if (busy || !EVENTS[id]) return; busy = true; nextEvent = rand(24, 38); gaze = { ufo: 9, duck: 13, disco: 11, giant: 8, gravity: 8, sock: 2.5, fish: 4 }[id] || 0; EVENTS[id](); }

function runGoose(dt) {
  const g = goose; g.t += dt;
  const d = dist(g, player);
  let a = Math.atan2(player.x - g.x, player.z - g.z), speed = 6.2;
  if (g.phase === 'hunt') {
    if (d < 1.1 && !talk) {
      g.phase = 'flee'; g.t = 0; sfx.honk();
      if (state.hat) { g.loot = { hat: state.hat }; state.hat = 0; drawHat(); happened('goose', 'It took your hat. Catch that goose!'); }
      else if (state.bolts > 0) { g.loot = { bolts: Math.min(20, state.bolts) }; earn(-g.loot.bolts); happened('goose', `It took ${plural(g.loot.bolts, 'bolt')}. Catch that goose!`); }
      else { g.loot = { dignity: 1 }; happened('goose', 'You had no bolts, so it took your dignity. Catch that goose!'); }
    }
  } else {
    a += Math.PI + Math.sin(g.t * 2.3) * 0.9; speed = d < 5 ? 4.5 : 2.6;
    if (shoreGap(g.x, g.z) < 3) a = Math.atan2(-g.x, -g.z) + 0.7;
    if (Math.random() < dt * 0.7) sfx.honk();
    if ((g.t > 1.2 && d < 1.2) || g.t > 25) {
      const l = g.loot, caught = g.t <= 25;
      if (caught) {
        if (l.hat) { state.hat = l.hat; drawHat(); refresh(); } if (l.bolts) earn(l.bolts + 15);
        news('Goose caught', l.dignity ? 'You got your dignity back. It has been chewed.' : 'You got your things back. The goose would do it again.'); sfx.coin();
      } else { if (l.hat) news('The goose got away', 'It is wearing your hat. You still own it, so get a fresh one from the hat machine.'); else news('The goose got away', 'It has started a small business.'); }
      burst(g.x, 1, g.z, 26, ['#ffffff'], 3); scene.remove(g.g); goose = null; refresh(); finish(); return;
    }
  }
  if (g.phase === 'hunt' && talk) speed = d < 3 ? 0 : speed;
  g.x += Math.sin(a) * speed * dt; g.z += Math.cos(a) * speed * dt;
  push(g, 0.4);
  g.g.position.set(g.x, Math.abs(Math.sin(g.t * 14)) * 0.12, g.z); g.g.rotation.set(0, a, Math.sin(g.t * 14) * 0.12);
}

function startDrones(x, z) {
  happened('drones');
  drones = { t: 0, list: Array.from({ length: 6 }, () => { const g = group(x + rand(-1, 1), 3, z + rand(-1, 1)); mesh(box(0.34, 0.24, 0.34, 0.08), '#2a2f3a', 0, 0, 0, g); mesh(ball(0.07, 8), mat('#ff3020', 1), 0, 0, 0.17, g); mesh(box(0.8, 0.03, 0.08, 0.01), '#ffd23f', 0, 0.17, 0, g).name = 'spin'; return g; }) };
}
function runDrones(dt) {
  drones.t += dt;
  if (Math.random() < dt * 14) note(rand(160, 220), 0, 0.09, 'sawtooth', 0.04);
  let hit = false;
  drones.list.forEach((g, i) => {
    const to = Math.atan2(player.x - g.position.x, player.z - g.position.z) + Math.sin(drones.t * 3 + i) * 0.6, s = (3.9 + i * 0.12) * dt;
    g.position.x += Math.sin(to) * s; g.position.z += Math.cos(to) * s; g.position.y = 1.5 + Math.sin(drones.t * 6 + i * 2) * 0.3; g.rotation.y = to; g.children[2].rotation.y += dt * 30;
    if (drones.t > 0.8 && dist(g.position, player) < 0.6) hit = true;
  });
  if (hit) { player.stun = 2; player.mood = 'dizzy'; sfx.zap(); burst(player.x, 1.5, player.z, 24, ['#ffe45c', '#ffffff'], 4); news('You have been rebooted', 'The drones feel this was proportionate.'); wait(2, () => player.mood = 'calm'); }
  if (hit || drones.t > 9) { drones.list.forEach(g => scene.remove(g)); drones = null; }
}

function explode(v) {
  happened('explode', `${v.name} fell to pieces mid-conversation. They got better. They asked for some space.`);
  sfx.boom(); burst(v.x, 1.4, v.z, 40, PARTY, 4);
  const parts = [v.head, v.body, ...v.legs].map(p => ({ p, at: p.position.clone(), d: new T.Vector3(rand(-2, 2), rand(1.5, 3), rand(-2, 2)), r: rand(-6, 6) }));
  v.stun = 3.4; v.mood = 'dizzy';
  anim(3.2, k => { const out = Math.sin(Math.min(1, k * 1.05) * Math.PI); parts.forEach(({ p, at, d, r }) => { p.position.copy(at).addScaledVector(d, out); p.rotation.set(out * r, 0, out * r * 0.7); }); },
    () => { parts.forEach(({ p, at }) => { p.position.copy(at); p.rotation.set(0, 0, 0); }); v.mood = 'calm'; v.talks = 0; });
}

// ---------- Actions: what the yellow button does ----------
let fishing = null, shakes = 0, digCount = 0, casts = 0;
const rod = group(0, 0, 0); mesh(tube(0.02, 0.04, 2.2, 6), '#94613b', 0, 1.1, 0, rod); rod.rotation.x = 0.9; rod.visible = false;
player.arms[1].add(rod); rod.position.y = -0.44;
const bobber = mesh(ball(0.17, 12), '#ff5a3c'); bobber.visible = false;

function findTarget() {
  if (fishing) return { label: fishing.bite ? 'Pull!' : 'Reel in', at: bobber.position, up: 0.7, run: reel };
  const near = (o, r) => dist(o, player) < r, list = [];
  const add = (o, r, label, up, run) => { if (near(o, r)) list.push({ label, at: o, up, run, d: dist(o, player) - r }); };
  for (const v of villagers) if (!v.stun) add(v, 2 + v.size * 0.3, `Talk to ${v.name}`, 2.9 * v.size, () => chat(v));
  if (mayor) add(mayor, 1.9, 'Consult the mayor', 3, () => say(mayor, [pick(['...', 'The mayor maintains a dignified silence.', '(You feel governed.)', 'The mayor has grown a small sprout. The press is calling it a policy.']), 'The mayor has given you 1 bolt to go away.'], () => earn(1)));
  add({ x: 0, z: 0 }, 2, 'Press the button', 2, pressButton);
  add({ x: 6.4, z: -4.2 }, 2.1, 'Look at hats', 3.2, () => openPanel('shop'));
  add({ x: -6.3, z: -3.4 }, 2.1, 'Sell to Binjamin', 2.3, sell);
  for (const d of digs) add(d, 1.3, 'Dig', 1, () => dig(d));
  for (const t of trees) if (!t.busy) add(t, 1.9, t.flipped ? 'Shake the roots' : 'Shake the tree', 4.4 * t.s, () => shakeTree(t));
  list.sort((a, b) => a.d - b.d);
  if (list.length) return list[0];
  const f = { x: Math.sin(player.face), z: Math.cos(player.face) };
  for (const s of [2.4, 3.2]) {
    const spot = { x: player.x + f.x * s, z: player.z + f.z * s };
    if (dist(spot, POND) < POND.r - 0.7 || shoreGap(spot.x, spot.z) < -0.6) return { label: 'Fish', at: spot, up: 0.8, run: () => cast(spot) };
  }
  return null;
}
function pressButton() {
  anim(0.4, k => redTop.position.y = 0.84 - Math.sin(k * Math.PI) * 0.25); note(110, 0, 0.3, 'square', 0.12, 60);
  if (!randomEvent()) news('Please wait', 'Something is already happening.');
}
function chat(v) {
  v.talks = clock - v.lastTalk < 25 ? v.talks + 1 : 1; v.lastTalk = clock;
  const face = Math.atan2(player.x - v.x, player.z - v.z); v.face = face; player.face = face + Math.PI; v.goal = null; v.next = 3;
  if (v.size > 2) return say(v, 'HELLO DOWN THERE. I CAN SEE MY HOUSE FROM HERE. IT IS VERY SMALL. ARE WE ALL THIS SMALL?');
  if (partyMode) return say(v, 'I cannot stop. My legs have signed something.');
  if (v.talks >= 5) return say(v, ['You are still talking to me.', 'My conversation tank is full. It is full. It is'], () => explode(v));
  if (state.bag[v.wants] > 0) {
    const pay = ITEMS[v.wants][0] * 2 + 8;
    return say(v, [`Is that a ${ITEMS[v.wants][1]}? For me?`, `I will treasure it for up to nine seconds. Take ${pay} bolts.`], () => { give(v.wants, -1); earn(pay); sfx.coin(); v.mood = 'happy'; burst(v.x, 2.4, v.z, 18, ['#ff7d9c', '#ffffff'], 3); wait(3, () => v.mood = 'calm'); });
  }
  const line = v.lines[v.line++ % v.lines.length];
  say(v, v.talks % 2 ? [line, `If you find a ${ITEMS[v.wants][1]}, bring it to me. Do not ask why.`] : v.talks === 4 ? [line, 'I am getting a little full of conversation.'] : line);
}
function shakeTree(t) {
  sfx.shake(); shakes++;
  anim(0.5, k => t.top.rotation.z = Math.sin(k * 25) * 0.09 * (1 - k), () => t.top.rotation.z = 0);
  burst(t.x, 2.6, t.z, 8, ['#5aba55', '#3f9b45'], 2);
  const out = () => { const a = Math.atan2(player.x - t.x, player.z - t.z) + rand(-1, 1); return [t.x + Math.sin(a) * 1.5, t.z + Math.cos(a) * 1.5]; };
  if (!drones && shakes > 2 && (!state.log.drones && shakes % 6 === 0 || Math.random() < 0.09)) return startDrones(t.x, t.z);
  if (t.fruit.length && t.fruit[0].visible) { t.fruit.forEach(f => { f.visible = false; drop(t.kind, ...out(), 2.2); }); t.regrow = 50; }
  else if (Math.random() < 0.3) drop(pick(['spoon', 'bill', 'remote']), ...out(), 2.4);
}
function dig(d) {
  scene.remove(d.g); digs.splice(digs.indexOf(d), 1); digCount++;
  burst(d.x, 0.3, d.z, 26, ['#94613b', '#6d4526'], 3); note(150, 0, 0.12, 'square', 0.1, 80); wait(20, addDig);
  if (digCount % 7 === 3) {
    const mx = player.x + 1.5, mz = player.z + 0.3, g = group(mx, -1, mz); const b = mesh(ball(0.5, 16), '#5b4a52', 0, 0.4, 0, g); b.scale.y = 1.3; mesh(ball(0.13, 10), '#ff7d9c', 0, 0.62, 0.5, g); mesh(ball(0.42, 14), '#ffffff', 0, 0.95, 0, g).scale.y = 0.5;
    for (const s of [-1, 1]) mesh(ball(0.05, 6), '#12262e', s * 0.18, 0.76, 0.42, g);
    g.rotation.y = -0.5;
    anim(0.4, k => g.position.y = -1 + ease(k));
    happened('mole');
    say({ name: 'Mole, in a shower cap', pitch: 0.8 }, ['EXCUSE me. Occupied.', 'I have lived under this X for nine years. It is not a target. It is my skylight.', 'Take these 25 bolts and tell no one about the shower cap.'], () => { earn(25); sfx.coin(); anim(0.4, k => g.position.y = -ease(k) * 1.6, () => scene.remove(g)); });
  } else { const k = pick(['spoon', 'tooth', 'remote', 'boot', 'bill']); give(k); sfx.pick(); news('You dug something up', `It is a ${ITEMS[k][1]}.`.replace('a el', 'an el')); }
}
function sell() {
  let total = 0, n = 0;
  for (const k in state.bag) if (ITEMS[k]) { total += ITEMS[k][0] * state.bag[k]; n += state.bag[k]; }
  const who = { name: 'Binjamin', pitch: 0.75 };
  if (!n) return say(who, pick(['I eat rubbish and I pay for it. You have brought me nothing. I am trying not to be hurt.', 'My mouth is open and there is nothing in it. Think about that.']));
  state.bag = {}; earn(total); sfx.coin();
  anim(1.2, k => lid.rotation.x = -Math.abs(Math.sin(k * 12)) * 0.6, () => lid.rotation.x = 0);
  say(who, [pick(['Oh, that is disgusting. More.', 'Mmm. Notes of damp.', 'I tasted the whole story of that. It was sad.']), `Here are ${total} bolts for ${plural(n, 'thing')}. We never speak of this.`]);
}
function cast(spot) {
  casts++; fishing = { t: rand(1.6, 4), bite: false }; rod.visible = true;
  bobber.visible = true; const from = { x: player.x, z: player.z };
  anim(0.5, k => bobber.position.set(mix(from.x, spot.x, k), Math.sin(k * Math.PI) * 2 + mix(1, -0.35, k), mix(from.z, spot.z, k)), () => sfx.splash());
}
function endFishing() { fishing = null; bobber.visible = rod.visible = false; }
function reel() {
  const bite = fishing.bite; endFishing();
  if (!bite) return news('Too early', 'You caught some water. It got away.');
  burst(bobber.position.x, 0, bobber.position.z, 20, ['#8fdcee', '#ffffff'], 3); sfx.pick();
  if (casts >= 4 && !state.log.plug || casts > 4 && Math.random() < 0.06) {
    happened('plug'); note(400, 0, 3, 'sawtooth', 0.08, 60);
    anim(9, k => seaDrop = Math.min(1, k * 3, (1 - k) * 4), () => seaDrop = 0);
    return;
  }
  const k = pick(['fish', 'fish', 'fish', 'boot', 'boot', 'router', 'rod', 'bill']);
  give(k);
  news({ fish: 'You caught a fish', boot: 'You caught a boot', router: 'You caught a router', rod: 'You caught a fishing rod', bill: 'You caught a bill' }[k],
    { fish: 'It looks at you like you owe it an apology.', boot: 'A left one. It is always a left one.', router: 'The fish are furious. They were mid-episode.', rod: 'So who is on the other end?', bill: 'It has found you, even here.' }[k]);
}

// ---------- Controls ----------
const keys = {}, stick = { on: false, x: 0, y: 0 };
let playing = false, target = null, panel = null;
function openPanel(id) { closePanel(); panel = id; refresh(); $(id).hidden = false; $(id).querySelector('[data-close]').focus(); }
function closePanel() { if (panel) $(panel).hidden = true; panel = null; document.activeElement?.blur(); }
function act() { if (talk) advance(); else if (target && !panel && !player.stun) { const t = target; target = null; t.run(); } }
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (panel) { if (e.key === 'Escape') closePanel(); return; }
  if (!playing) return;
  keys[e.code] = true;
  if (/^Arrow|^Space$/.test(e.code)) e.preventDefault();
  if (!e.repeat && ['Space', 'KeyE', 'Enter'].includes(e.code)) { e.preventDefault(); act(); }
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'Space' && playing && !panel) e.preventDefault(); });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; stick.on = false; });
canvas.addEventListener('pointerdown', e => { if (stick.on) return; Object.assign(stick, { on: true, id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 }); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => { if (stick.on && e.pointerId === stick.id) { const dx = e.clientX - stick.ox, dy = e.clientY - stick.oy, l = Math.max(48, Math.hypot(dx, dy)); stick.x = dx / l; stick.y = dy / l; } });
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { if (e.pointerId === stick.id) Object.assign(stick, { on: false, x: 0, y: 0 }); });
$('act').onclick = e => { e.currentTarget.blur(); act(); };
$('talk').onclick = e => { e.currentTarget.blur(); advance(); };
$('logbtn').onclick = () => openPanel('log');
$('bagbtn').onclick = () => openPanel('bag');
$('mute').onclick = e => { muted = !muted; e.currentTarget.textContent = muted ? 'Sound off' : 'Sound on'; e.currentTarget.blur(); };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closePanel);
$('hatlist').onclick = e => {
  const b = e.target.closest('[data-hat]'); if (!b) return;
  const i = +b.dataset.hat;
  if (!state.hats.includes(i)) { if (state.bolts < HATS[i][1]) return; state.bolts -= HATS[i][1]; state.hats.push(i); sfx.coin(); }
  state.hat = i; drawHat(); refresh();
};

// ---------- Main loop ----------
function push(o, r) {   // keep a walker out of solid things and out of the sea
  for (const s of solids) { const dx = o.x - s.x, dz = o.z - s.z, d = Math.hypot(dx, dz) || 0.01, min = s.r + r; if (d < min) { o.x = s.x + dx / d * min; o.z = s.z + dz / d * min; } }
  const gap = shoreGap(o.x, o.z); if (gap < 1.4) { const d = Math.hypot(o.x, o.z), k = (d - (1.4 - gap)) / d; o.x *= k; o.z *= k; }
}
function moveBot(b, dx, dz, speed, dt) {
  const l = Math.hypot(dx, dz);
  b.moving = mix(b.moving, l > 0.05 ? 1 : 0, Math.min(1, dt * 12));
  if (l > 0.05) { b.face = Math.atan2(dx, dz); b.x += dx * speed * dt; b.z += dz * speed * dt; push(b, 0.45); }
}
function poseBot(b, dt, i) {
  b.walk += dt * 13 * b.moving / Math.sqrt(b.size);
  const w = Math.sin(b.walk) * b.moving, dance = partyMode ? Math.sin(clock * 9 + i) : 0, t = clock * 2 + i;
  const lie = b.stun && b === player ? 1 : 0;
  b.root.position.set(b.x, Math.abs(Math.cos(b.walk)) * 0.09 * b.moving + Math.abs(dance) * 0.3 + floatK * (2 + Math.sin(t) * 0.5 + i * 0.25), b.z);
  let turn = b.face - b.root.rotation.y; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  b.root.rotation.y += partyMode ? dt * 5 : turn * Math.min(1, dt * 12);
  b.root.scale.setScalar(b.size);
  b.rig.rotation.x = floatK * Math.sin(t * 0.7) * 0.8 - lie * 1.4; b.rig.rotation.z = w * 0.06 + floatK * Math.cos(t * 0.6) * 0.8 + dance * 0.15;
  b.legs[0].rotation.x = w * 0.9; b.legs[1].rotation.x = -w * 0.9;
  const up = floatK * 2.4 + (partyMode ? 2.3 : 0);
  b.arms[0].rotation.set(-w * 0.8, 0, -0.18 - up + dance * 0.5); b.arms[1].rotation.set(w * 0.8 - (b === player && fishing ? 1.2 : 0), 0, 0.18 + up + dance * 0.5);
  b.head.scale.setScalar(b.headSize * (1 + Math.sin(t * 1.3) * 0.012));
  if (b.toast) b.toast.forEach((s, j) => s.position.y = 0.78 + Math.max(0, Math.sin(clock * 1.1 + j * 0.3) - 0.9) * 6);
  b.blinkAt -= dt; if (b.blinkAt < 0) b.blinkAt = rand(2, 5); b.blink = b.blinkAt < 0.13;
  b.stun = Math.max(0, b.stun - dt);
  drawFace(b);
}
function runVillager(v, dt) {
  if (v.stun || (talk && talk.bot === v)) return moveBot(v, 0, 0, 0, dt);
  if (!v.goal) {
    v.next -= dt; moveBot(v, 0, 0, 0, dt);
    if (v.look) v.face = Math.atan2(v.look.x - v.x, v.look.z - v.z);
    if (v.next < 0 && !partyMode && !v.look) { const a = rand(6.3), r = rand(3, 12); v.goal = { x: Math.sin(a) * r, z: Math.cos(a) * r }; v.next = rand(2, 7); v.give = 7; }
    return;
  }
  const dx = v.goal.x - v.x, dz = v.goal.z - v.z, d = Math.hypot(dx, dz);
  v.give = (v.give ?? 7) - dt;
  if (d < 0.3 || (v.give < 0 && !v.guest)) { v.goal = null; return; }
  moveBot(v, dx / d, dz / d, v.guest ? 4 : 1.8, dt);
}

// Time of day: one full day takes four minutes. [hour, sky top, horizon, sun, ambient, lamps]
const SKY = [[0, '#0d1b45', '#33507f', 0.35, 0.85, 1], [5, '#22366b', '#7a7fae', 0.4, 0.9, 1], [7, '#74b9ea', '#ffd9b0', 1.6, 1.4, 0.2], [10, '#58c0ee', '#c9f0f7', 2.3, 1.7, 0], [16, '#58c0ee', '#d6f0ee', 2.3, 1.7, 0], [18.5, '#e8749a', '#ffc27d', 1.7, 1.3, 0.5], [20.5, '#2a2f6e', '#8a6aa5', 0.5, 0.95, 1], [24, '#0d1b45', '#33507f', 0.35, 0.85, 1]];
let clock = 0, hour = 9.5, skyAt = 0;
const c1 = new T.Color(), c2 = new T.Color();
function runSky(dt) {
  hour = (hour + dt * 0.1) % 24;
  if ((skyAt -= dt) > 0) return;
  skyAt = 0.25;
  const i = SKY.findIndex(s => s[0] > hour), a = SKY[i - 1], b = SKY[i], k = (hour - a[0]) / (b[0] - a[0]);
  const top = c1.set(a[1]).lerp(c2.set(b[1]), k).getStyle(), low = c1.set(a[2]).lerp(c2.set(b[2]), k);
  document.body.style.background = `linear-gradient(${top}, ${low.getStyle()} 62%)`;
  scene.fog.color.copy(low);
  sun.intensity = mix(a[3], b[3], k); hemi.intensity = mix(a[4], b[4], k);
  const glow = mix(a[5], b[5], k);
  glassMat.emissiveIntensity = glow * 0.9; bulbMat.emissiveIntensity = glow;
  if (!partyMode) lampLight.intensity = glow * 70;
}

const camAt = new T.Vector3(0, 0, 3.6);
function update(dt) {
  clock += dt;
  runSky(dt); music(dt);
  for (const a of [...anims]) { a.t += dt; a.f(Math.min(1, a.t / a.seconds), Math.min(a.t, a.seconds), dt); if (a.t >= a.seconds) { anims.delete(a); if (a.done) a.done(); } }

  let dx = 0, dz = 0;
  if (playing && !talk && !panel && !player.stun) {
    dx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + stick.x;
    dz = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0) + stick.y;
    const l = Math.hypot(dx, dz); if (l > 1) { dx /= l; dz /= l; }
    if (fishing && l > 0.4) endFishing();
  }
  moveBot(player, dx, dz, 5.6, dt);
  villagers.forEach(v => runVillager(v, dt));
  everyone.forEach((b, i) => poseBot(b, dt, i));
  const spin = player.hat.getObjectByName('spin'); if (spin) spin.rotation.y += dt * (4 + player.moving * 20);
  if (goose) runGoose(dt);
  if (drones) runDrones(dt);
  if (talk) runTalk(dt);

  if (fishing) {
    fishing.t -= dt;
    if (!fishing.bite && fishing.t < 0) { fishing.bite = true; fishing.t = 1.1; sfx.splash(); burst(bobber.position.x, -0.2, bobber.position.z, 14, ['#ffffff', '#8fdcee'], 2); }
    else if (fishing.bite && fishing.t < 0) { endFishing(); news('It got away', 'It is telling its friends about you.'); }
    else if (fishing.bite) bobber.position.y = -0.55 + Math.sin(clock * 30) * 0.08;
  }
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i], p = d.g.position;
    d.vy -= 16 * dt; p.y += d.vy * dt;
    if (p.y < 0.02) { p.y = 0.02; d.vy = d.vy < -2 ? -d.vy * 0.4 : 0; }
    d.g.rotation.y += dt * 1.5;
    if (playing && p.y < 1.2 && dist(d, player) < 0.95) { scene.remove(d.g); drops.splice(i, 1); give(d.kind); sfx.pick(); }
  }
  // Trees and houses between you and the camera politely duck.
  const duck = (o, part, wide) => { const dz = o.z - player.z, hide = dz > 1.6 && dz < 14 && Math.abs(o.x - player.x) < wide; part.scale.y = mix(part.scale.y, hide ? 0.22 : 1, Math.min(1, dt * 7)); };
  for (const t of trees) if (!t.busy && !t.flipped) duck(t, t.top, 4.2);
  for (const h of houses) duck(h.solid, h.b, 5);
  for (const t of trees) if (t.regrow > 0 && (t.regrow -= dt) <= 0) t.fruit.forEach(f => f.visible = true);
  bits.forEach((b, i) => {
    if (b.life > 0) { b.life -= dt; b.v.y -= 9 * dt; b.p.addScaledVector(b.v, dt); if (b.p.y < 0.05) { b.p.y = 0.05; b.v.set(0, 0, 0); } }
    bitObj.position.copy(b.p); bitObj.rotation.set(b.p.y * 3, b.p.x * 2, i); bitObj.scale.setScalar(b.life > 0 ? Math.min(1, b.life * 2) : 0); bitObj.updateMatrix(); bitMesh.setMatrixAt(i, bitObj.matrix);
  });
  bitMesh.instanceMatrix.needsUpdate = true;
  sea.position.y = -0.45 + Math.sin(clock * 0.9) * 0.05 - seaDrop * 1.6;
  for (const c of clouds) { c.position.x += dt * 0.6; if (c.position.x > 55) c.position.x = -55; }

  if (playing && !busy && !talk && !panel && (nextEvent -= dt) < 0) randomEvent();

  target = playing && !talk && !panel && !player.stun ? findTarget() : null;
  marker.visible = !!target;
  if (target) { marker.position.set(target.at.x, target.up + Math.sin(clock * 6) * 0.12, target.at.z); marker.rotation.y = clock * 2; }
  if ($('act').hidden !== !target) $('act').hidden = !target;
  if (target && $('act').textContent !== target.label) $('act').textContent = target.label;

  camAt.lerp(c3.set(player.x, 0, player.z), Math.min(1, dt * 6));
  shake = Math.max(0, shake - dt); const s = calm ? 0 : shake * 0.4;
  gaze -= dt; gazeK = mix(gazeK, gaze > 0 && !talk ? 1 : 0, Math.min(1, dt * 2.5));   // look up when the sky is up to something
  camera.position.set(camAt.x + rand(-s, s), 7.4 - gazeK * 1.6 + rand(-s, s), camAt.z + 12.2 + gazeK * 5);
  camera.lookAt(camAt.x, (playing ? 1.5 : 2.4) + gazeK * 2.9, camAt.z - 0.5);
  sun.target.position.copy(camAt); sun.position.set(camAt.x + 11, 24, camAt.z + 9);
}
const c3 = new T.Vector3(), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

function boot(kept) {
  let saved = kept;
  if (!saved?.log) try { saved = JSON.parse(localStorage.getItem(SAVE)); } catch (e) { /* start fresh */ }
  if (saved?.log) for (const k in state) if (saved[k] !== undefined) state[k] = saved[k];
  if (state.mayor) makeMayor();
  drawHat(); refresh();
  $('go').disabled = false; $('go').textContent = Object.keys(state.log).length ? 'Keep playing' : 'Move in';
  $('go').onclick = () => {
    const A = window.AudioContext || window.webkitAudioContext;
    try { audio = new A(); master = audio.createGain(); master.gain.value = 0.7; master.connect(audio.destination); } catch (e) { audio = null; }
    playing = true; $('start').hidden = true; $('hud').hidden = false; document.activeElement?.blur();
    if (!Object.keys(state.log).length) say(villagers[0], ['Oh good, a new neighbour. Welcome to Bolt Hollow.', 'It is very quiet here. Nothing ever happens.', 'There is a button in the plaza. We do not press it.']);
  };
  let last = performance.now();
  renderer.setAnimationLoop(now => { const dt = clamp((now - last) / 1000, 0, 0.05); last = now; update(dt); renderer.render(scene, camera); });
}
// Cheats, for the curious. In the browser console try: boltHollow.trigger('duck')
window.boltHollow = { trigger, events: Object.keys(EVENTS), state, player, skip: s => { for (let t = 0; t < s; t += 0.033) update(0.033); }, setHour: h => { hour = h; skyAt = 0; }, cheat: { trees, digs, villagers, goose: () => goose }, info: () => ({ busy, talking: !!talk, goose: goose?.phase, drones: !!drones, target: target?.label, drops: drops.length, draws: renderer.info.render.calls, triangles: renderer.info.render.triangles }) };
window.claude?.hot?.snapshot?.(() => state);
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data);
}
