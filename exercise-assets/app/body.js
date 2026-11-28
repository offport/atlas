/* body.js — the parametric skin: MakeHuman's hm08 base mesh blended between its CC0 shape
   targets (sex, age, muscle, mass, height, proportions) in the browser, exactly as MakeHuman
   does it: target weight = product of the factor values in the target's name, vertex = base +
   sum(weight * delta). Data: assets/makehuman/{body.json, body.bin, targets.bin} written by
   tools/export_mh.py (format muscledeck.mhbody/1, decimetres, Y up, +Z front).

   The mesh is drawn as a translucent hologram shell over the anatomy. measure() reports the
   body's height and its pelvis / chest widths so scene.js can scale the (single, male)
   anatomy dataset to the body the user described; landmarks() reports where the skin's joints
   are so scene.js can line the anatomy's bones up with them. The arms AND the legs are posed
   along the anatomy's own bones (arms.json / legs.json), because MakeHuman rests in an A-pose
   with the legs splayed while the anatomy stands in anatomical position. */
import * as THREE from "three";
import { fetchRetry } from "./data.js";

const DM = 0.1;                                             // decimetres -> metres

/* The big binaries have gzipped twins (targets.bin 16.7 MB -> 4.7 MB). The Python server
   serves the twin transparently; static hosts such as GitHub Pages do not compress binaries,
   so fetch the twin ourselves and inflate it here when the browser can. */
async function fetchBinary(url) {
  if (typeof DecompressionStream === "function") {
    try {
      const r = await fetchRetry(url + ".gz");
      if (r.ok) {
        const raw = await r.arrayBuffer(), b = new Uint8Array(raw);
        if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b)             // still gzip (a host may have inflated it already)
          return await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        return raw;
      }
    } catch (e) { console.warn("gz twin unavailable for", url, e); }
  }
  return (await fetchRetry(url)).arrayBuffer();
}
const VERT_SRC = /* glsl */`
  varying vec3 vN; varying vec3 vV; varying float vY;
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    vY = wp.y;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const FRAG_SRC = /* glsl */`
  uniform vec3 uColor; uniform vec3 uRim; uniform float uAlpha; uniform float uTime;
  varying vec3 vN; varying vec3 vV; varying float vY;
  void main(){
    float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.2);
    float scan = 0.5 + 0.5 * sin(vY * 420.0 + uTime * 1.5);
    vec3 col = mix(uColor, uRim, f);
    float a = uAlpha * (0.45 + 0.95 * f) + 0.0 * scan;
    gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  }`;

export class ParametricBody {
  constructor(group) {
    this.group = group;
    this.mesh = null; this.meta = null; this.base = null; this.targets = null; this.positions = null;
    this.alpha = 0.45; this.sex = "male"; this.ready = false; this.raw = null;
    this.params = { gender: 1, age: 0.5, muscle: 0.5, weight: 0.5, height: 0.5, proportions: 0.5, african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 };
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT_SRC, fragmentShader: FRAG_SRC, transparent: true, depthWrite: false, side: THREE.FrontSide,
      uniforms: { uColor: { value: new THREE.Color("#33415c") }, uRim: { value: new THREE.Color("#cfe0ff") }, uAlpha: { value: this.alpha }, uTime: { value: 0 } },
    });
    this._refMale = null;
  }

  async load(url, onProgress = () => {}) {
    const dir = url.replace(/[^/]*$/, "");
    onProgress("shape data", 0.1);
    const meta = await (await fetchRetry(url)).json();
    if (meta.format !== "muscledeck.mhbody/1") throw new Error("unexpected body format " + meta.format);
    const [bin, tb, arms, legs, hands] = await Promise.all([
      fetchBinary(dir + meta.mesh.file),
      fetchBinary(dir + meta.targets.file),
      fetchRetry(dir + "arms.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchRetry(dir + (meta.legs?.file || "legs.json")).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchRetry(dir + (meta.hands?.file || "hands.json")).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    // arms.json: MakeHuman rests in an A-pose; the anatomy stands arms-down, so the arms are
    // posed down after every blend (single-joint LBS per segment, see tools/export_mh.py)
    this.arms = arms;
    this.legs = legs;                                        // same chain format as arms.json: hip -> knee -> ankle
    this.hands = hands;                                      // one step per hand: wrist -> middle fingertip
    this.armMask = new Uint8Array(meta.vertexCount);
    if (arms) for (const side of Object.values(arms.sides)) for (const seg of [side.upper, side.lower]) for (let k = 0; k < seg.idx.length; k++) if (seg.w[k] > 0.5) this.armMask[seg.idx[k]] = 1;
    onProgress("blending", 0.8);
    const P = meta.mesh.positions, T = meta.mesh.triangles;
    this.meta = meta;
    this.base = new Float32Array(bin, P.byteOffset, P.count * 3);
    this.nBody = meta.bodyVertexCount;
    this.index = new Uint16Array(bin, T.byteOffset, T.count * 3);
    this.targets = meta.targets.list.map((t) => ({ ...t, didx: new Uint16Array(tb, t.byteOffset, t.count), d: new Int16Array(tb, t.byteOffset + t.count * 2, t.count * 3) }));
    this.positions = new Float32Array(this.base.length);
    this.joints = meta.joints || null;

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(this.nBody * 3), 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", this.posAttr);
    geo.setIndex(new THREE.BufferAttribute(this.index, 1));
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.scale.setScalar(DM);
    this.mesh.renderOrder = 10;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);

    // the reference male (MakeHuman defaults, young adult): the anatomy dataset is scaled relative to him
    this._refMale = this.#measureParams({ ...this.params, gender: 1, age: 0.5, muscle: 0.5, weight: 0.5, height: 0.5, proportions: 0.5 });
    this.#rebuild();
    this.ready = true;
    onProgress("ready", 1);
  }

  /* ------------------------------------------------------------ MakeHuman macro weights */
  static factors(s) {
    const f = { male: s.gender, female: 1 - s.gender };
    if (s.age < 0.5) { f.old = 0; f.baby = Math.max(0, 1 - s.age * 5.333); f.young = Math.max(0, (s.age - 0.1875) * 3.2); f.child = Math.max(0, Math.min(1, 5.333 * s.age) - f.young); }
    else { f.baby = f.child = 0; f.old = Math.max(0, s.age * 2 - 1); f.young = 1 - f.old; }
    for (const [k, v] of [["muscle", s.muscle], ["weight", s.weight], ["height", s.height]]) {
      f["max" + k] = Math.max(0, v * 2 - 1); f["min" + k] = Math.max(0, 1 - v * 2); f["average" + k] = 1 - f["max" + k] - f["min" + k];
    }
    f.idealproportions = Math.max(0, s.proportions * 2 - 1); f.uncommonproportions = Math.max(0, 1 - s.proportions * 2);
    f.regularproportions = 1 - Math.max(f.idealproportions, f.uncommonproportions);
    const e = [s.african ?? 1 / 3, s.asian ?? 1 / 3, s.caucasian ?? 1 / 3], es = e[0] + e[1] + e[2];
    [f.african, f.asian, f.caucasian] = e.map((x) => x / es);
    return f;
  }
  blend(s, out) {
    out.set(this.base);
    const f = ParametricBody.factors(s);
    for (const t of this.targets) {
      let w = 1; for (const k of t.factors) { w *= f[k]; if (w === 0) break; }
      if (w === 0) continue;
      const ws = w * t.scale, n = t.count, didx = t.didx, d = t.d; let vi = 0;
      for (let k = 0; k < n; k++) { vi += didx[k]; const o = vi * 3; out[o] += ws * d[k]; out[o + 1] += ws * d[n + k]; out[o + 2] += ws * d[2 * n + k]; }
    }
    if (this.arms) poseChain(out, this.arms, this.armTargets);
    if (this.arms && this.handRoll && this.joints) rollForearms(out, this.arms, this.handRoll, this.joints);
    if (this.hands && this.handAim) poseChain(out, this.hands, this.handAim);
    if (this.legs) poseChain(out, this.legs, this.legTargets);
    return out;
  }
  /* directions (world/body frame, unit vectors) the arms should follow, from the anatomy's own bones:
     { L: { upper, lower }, R: { upper, lower } } keyed by the side whose shoulder sits at +X / -X */
  setArmTargets(t) { this.armTargets = t || null; if (this.ready) this.#rebuild(); }
  setLegTargets(t) { this.legTargets = t || null; if (this.ready) this.#rebuild(); }
  /* both at once (one rebuild): { arms: {L:{upper,lower}, R:{...}}, legs: {L:{upper,lower}, R:{...}} } */
  setPoseTargets({ arms, legs, hands, handAim } = {}) { this.armTargets = arms || null; this.legTargets = legs || null; this.handRoll = hands || null; this.handAim = handAim || null; if (this.ready) this.#rebuild(); }
  /* x of each side's shoulder / hip joint on the unposed base mesh, so the caller can match sides by sign */
  shoulderX() {
    if (!this.arms) return null;
    const m = (idx) => idx.reduce((s, i) => s + this.base[3 * i], 0) / idx.length;
    return { L: m(this.arms.sides.L.shoulder.idx), R: m(this.arms.sides.R.shoulder.idx) };
  }
  hipX() {
    if (!this.legs) return null;
    const m = (idx) => idx.reduce((s, i) => s + this.base[3 * i], 0) / idx.length;
    return { L: m(this.legs.sides.L.hip.idx), R: m(this.legs.sides.R.hip.idx) };
  }
  /* floor-frame positions (metres, feet at y = 0) of the landmark joints body.json lists under "joints":
     head____tail (top of the head), clavicle.*____tail (acromion), upperarm01.*____head (shoulder joint),
     root____tail (pelvis centre), upperleg01.*____head (hip joint), lowerleg01.*____head (knee), foot.*____head (ankle), ... */
  landmarks() {
    if (!this.ready || !this.joints) return null;
    const P = this.positions, n = this.nBody;
    let minY = 1e9; for (let i = 0; i < n; i++) if (P[3 * i + 1] < minY) minY = P[3 * i + 1];
    const out = {};
    for (const [name, idx] of Object.entries(this.joints)) {
      let x = 0, y = 0, z = 0; for (const i of idx) { x += P[3 * i]; y += P[3 * i + 1]; z += P[3 * i + 2]; }
      const k = idx.length; out[name] = [x / k * DM, (y / k - minY) * DM, z / k * DM];
    }
    // the head as a volume: back of the skull line (min z) and the vertical centre of the vertices above the
    // skull-base joint (minus 8 cm so the jaw counts), within 12 cm of the midline so the shoulders do not
    if (out.head____head) {
      const yb = out.head____head[1] / DM + minY - 0.8; let zmin = 1e9, ymax = -1e9, ymin = 1e9;
      for (let i = 0; i < n; i++) { const y = P[3 * i + 1]; if (y < yb || Math.abs(P[3 * i]) > 1.2) continue; const z = P[3 * i + 2]; if (z < zmin) zmin = z; if (y > ymax) ymax = y; if (y < ymin) ymin = y; }
      out.head_back = [0, ((ymax + ymin) / 2 - minY) * DM, zmin * DM];
    }
    return out;
  }

  /* ------------------------------------------------------------ measurements (metres) */
  #measureFrom(pos) {
    const n = this.nBody; let minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < n; i++) { const y = pos[i * 3 + 1], z = pos[i * 3 + 2]; if (y < minY) minY = y; if (y > maxY) maxY = y; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
    const h = maxY - minY;
    // pelvis band (46-54% of height) and chest band (66-74%): torso silhouette widths, arm vertices
    // masked out (arms.json weights), 98th percentile against stray vertices
    const mask = this.armMask;
    const band = (lo, hi) => { const xs = [], zs = []; for (let i = 0; i < n; i++) { if (mask && mask[i]) continue; const y = (pos[i * 3 + 1] - minY) / h; if (y >= lo && y <= hi) { xs.push(Math.abs(pos[i * 3])); zs.push(pos[i * 3 + 2]); } }
      xs.sort((a, b) => a - b); zs.sort((a, b) => a - b); const q = (arr, p) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(p * arr.length))] : 0;
      return { w: 2 * q(xs, 0.98), d: q(zs, 0.99) - q(zs, 0.01), zc: (q(zs, 0.99) + q(zs, 0.01)) / 2 }; };
    const pelvis = band(0.46, 0.54), chest = band(0.66, 0.74);
    return { height: h * DM, pelvisW: pelvis.w * DM, pelvisD: pelvis.d * DM, pelvisZ: pelvis.zc * DM, chestW: chest.w * DM, chestD: chest.d * DM, chestZ: chest.zc * DM,
      minY: minY * DM, depth: (maxZ - minZ) * DM };
  }
  #measureParams(p) { const tmp = new Float32Array(this.base.length); this.blend(p, tmp); return this.#measureFrom(tmp); }
  /* what scene.fitToBody consumes: absolute height, plus widths relative to the reference male */
  measure() {
    if (!this.ready) return null;
    const m = this.#measureFrom(this.positions), r = this._refMale;
    return { height: m.height, pelvisW: m.pelvisW, chestW: m.chestW, pelvisD: m.pelvisD, chestD: m.chestD, depth: m.depth, minY: m.minY,
      pelvisZ: m.pelvisZ, chestZ: m.chestZ,                     // floor frame: x, z as in the mesh, y shifted so the feet are at 0
      rel: { height: m.height / r.height, pelvisW: m.pelvisW / r.pelvisW, chestW: m.chestW / r.chestW, depth: (m.pelvisD + m.chestD) / (r.pelvisD + r.chestD) },
      refHeight: r.height };
  }

  /* ------------------------------------------------------------ rebuild on parameter change */
  #rebuild() {
    this.blend(this.params, this.positions);
    const a = this.posAttr.array;
    a.set(this.positions.subarray(0, this.nBody * 3));
    // stand on the floor: y = 0 at the lowest body vertex
    let minY = 1e9; for (let i = 1; i < a.length; i += 3) if (a[i] < minY) minY = a[i];
    for (let i = 1; i < a.length; i += 3) a[i] -= minY;
    this.posAttr.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.mesh.geometry.computeBoundingSphere();
  }
  setVisible(on) { this.group.visible = !!on; }
  setAlpha(a) { this.alpha = a; this.material.uniforms.uAlpha.value = a; }
  setSex(sex) { this.sex = sex; this.params.gender = sex === "female" ? 0 : 1; if (this.ready) this.#rebuild(); }
  setParams(mh, raw) {
    this.raw = raw || null;
    Object.assign(this.params, mh || {});
    if (this.ready) this.#rebuild();
  }
  tick(dt) { this.material.uniforms.uTime.value += dt; }
}

/* Roll each forearm (and hand) about its own axis so the skin's thumb points where the anatomy's does:
   MakeHuman hangs the hands palm-in (thumbs forward), Z-Anatomy stands in anatomical position (palms
   forward, thumbs out). targets[side] = unit vector of the anatomy's thumb direction; the lower-arm
   weights of arms.json carry the rotation (the forearm twists as a whole, like supination). */
function rollForearms(P, arms, targets, joints) {
  const mean = (idx) => { let x = 0, y = 0, z = 0; for (const i of idx) { x += P[3 * i]; y += P[3 * i + 1]; z += P[3 * i + 2]; } const n = idx.length; return [x / n, y / n, z / n]; };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  const perp = (v, ax) => { const t = dot(v, ax); return [v[0] - t * ax[0], v[1] - t * ax[1], v[2] - t * ax[2]]; };
  for (const side of ["L", "R"]) {
    const want = targets[side], seg = arms.sides[side] && arms.sides[side].lower;
    const jw = joints[`wrist.${side}____head`], je = joints[`lowerarm01.${side}____head`], jt = joints[`finger1-3.${side}____tail`];
    if (!want || !seg || !jw || !je || !jt) continue;
    const wrist = mean(jw), elbow = mean(je), ax = unit(sub(wrist, elbow));
    const have = unit(perp(sub(mean(jt), wrist), ax)), goal = unit(perp(want, ax));
    const s = dot(cross(have, goal), ax), c = Math.max(-1, Math.min(1, dot(have, goal)));
    const ang = Math.atan2(s, c);
    if (Math.abs(ang) < 1e-3) continue;
    // Rodrigues about ax through the elbow, LBS-weighted
    const K = [0, -ax[2], ax[1], ax[2], 0, -ax[0], -ax[1], ax[0], 0];
    const sn = Math.sin(ang), cs = 1 - Math.cos(ang);
    const R = [1, 0, 0, 0, 1, 0, 0, 0, 1].map((v, k) => v + sn * K[k]);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let kk = 0; for (let m = 0; m < 3; m++) kk += K[3 * i + m] * K[3 * m + j]; R[3 * i + j] += cs * kk; }
    for (let k = 0; k < seg.idx.length; k++) {
      const o = 3 * seg.idx[k], w = seg.w[k];
      const x = P[o] - elbow[0], y = P[o + 1] - elbow[1], z = P[o + 2] - elbow[2];
      const rx = R[0] * x + R[1] * y + R[2] * z + elbow[0], ry = R[3] * x + R[4] * y + R[5] * z + elbow[1], rz = R[6] * x + R[7] * y + R[8] * z + elbow[2];
      P[o] += w * (rx - P[o]); P[o + 1] += w * (ry - P[o + 1]); P[o + 2] += w * (rz - P[o + 2]);
    }
  }
  return P;
}

/* Mirrors tools/mh_body.py MHBody.pose_arms_down exactly (see assets/makehuman/README.md), for any
   two-segment chain (arms.json, legs.json): for each step, pivot and aim joints are the mean of
   their joint-cube vertices on the CURRENT positions; R = minimal rotation taking unit(aim - pivot)
   onto the target direction (default -Y); p += w * (R(p - a) + a - p). */
function poseChain(P, arms, targets) {
  const down = arms.down;
  const mean = (idx) => { let x = 0, y = 0, z = 0; for (const i of idx) { x += P[3 * i]; y += P[3 * i + 1]; z += P[3 * i + 2]; } const n = idx.length; return [x / n, y / n, z / n]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const n = Math.hypot(a[0], a[1], a[2]); return [a[0] / n, a[1] / n, a[2] / n]; };
  const mul = (A, B) => { const C = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[3 * i + j] += A[3 * i + k] * B[3 * k + j]; return C; };
  const skew = (v) => [0, -v[2], v[1], v[2], 0, -v[0], -v[1], v[0], 0];
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function rotationBetween(a, b) {
    a = unit(a); b = unit(b);
    const v = cross(a, b), s = Math.hypot(v[0], v[1], v[2]), c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (s < 1e-12) {
      if (c > 0) return I.slice();
      const p = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const K = skew(unit(cross(a, p))), KK = mul(K, K);
      return I.map((x, k) => x + 2 * KK[k]);
    }
    const K = skew(v), KK = mul(K, K), f = (1 - c) / (s * s);
    return I.map((x, k) => x + K[k] + KK[k] * f);
  }
  for (const step of arms.steps) {
    const side = arms.sides[step.side], seg = side[step.segment];
    const a = mean(side[step.pivot].idx), b = mean(side[step.aim].idx);
    const want = (targets && targets[step.side] && targets[step.side][step.segment]) || down;
    const R = rotationBetween([b[0] - a[0], b[1] - a[1], b[2] - a[2]], want);
    const idx = seg.idx, w = seg.w;
    // MakeHuman's arm weights reach far down the flank, which is right for the small swing into
    // the hanging pose but drags a web of skin across the armpit when the arm goes out to the
    // side. For a big swing of the upper arm, blend geometrically instead: only skin inside the
    // arm's own cylinder moves, faded in over the first 10 cm from the shoulder (dm units).
    const angle = Math.acos(Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2)));
    const geo = angle > 1.0 && step.segment === "upper";
    const ax = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const smooth = (x, lo, hi) => { const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
    for (let k = 0; k < idx.length; k++) {
      const o = 3 * idx[k];
      let wk = w[k];
      if (geo) {
        const dx = P[o] - a[0], dy = P[o + 1] - a[1], dz = P[o + 2] - a[2];
        const t = dx * ax[0] + dy * ax[1] + dz * ax[2];
        const r = Math.hypot(dx - t * ax[0], dy - t * ax[1], dz - t * ax[2]);
        wk = smooth(t, -0.2, 1.0) * (1 - smooth(r, 0.75, 1.15));
      }
      const x = P[o] - a[0], y = P[o + 1] - a[1], z = P[o + 2] - a[2];
      const rx = R[0] * x + R[1] * y + R[2] * z + a[0], ry = R[3] * x + R[4] * y + R[5] * z + a[1], rz = R[6] * x + R[7] * y + R[8] * z + a[2];
      P[o] += wk * (rx - P[o]); P[o + 1] += wk * (ry - P[o + 1]); P[o + 2] += wk * (rz - P[o + 2]);
    }
  }
  return P;
}
