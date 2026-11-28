/* scene.js — the 3D side: renderer, camera, HUD materials, layers, highlighting by
   percentage, GPU picking (exact on million-triangle meshes), camera views, turntable.

   Asset contract (assets/anatomy/index.json), produced by tools/build_anatomy.py:
     { "units": "m", "files": ["muscles.glb", "skeleton.glb", ...],
       "meshes": { "<mesh name in the GLB>": { "layer": "muscles|skeleton|skin",
                   "muscle": "<canonical id>|null", "side": "L|R|C", "label": "Vastus lateralis" } },
       "pose": { "shoulderY": ..., "hipY": ..., "height": ... } }
   The body (skin) comes from body.js (MakeHuman, parametric); the anatomy is scaled to it. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ParametricBody } from "./body.js";

const ACCENT = new THREE.Color("#5ec8ff"), FOCUS = new THREE.Color("#ff6f7d"), AMBER = new THREE.Color("#ffd27a"), LOW = new THREE.Color("#2b4a63");
const SELECT = new THREE.Color("#5ec8ff"), HOVER = new THREE.Color("#8fe3ff");
const MUSCLE_BASE = new THREE.Color("#c9585b"), BONE_BASE = new THREE.Color("#e9e3d2"), DIM = new THREE.Color("#4a3a40");   // the Human Anatomy page's colours
/* the arm as a set of structures: bones, hand bones, arm and hand muscles, their fasciae, sheaths and bursae
   (used by the arms-up pose, the arm-length match and the hand stretch) */
const ARM = /^(Humerus|Radius|Ulna)$|metacarpal bone|phalanx of .* finger of hand|^(Capitate|Hamate|Lunate|Pisiform|Scaphoid|Trapezium|Trapezoid|Triquetrum) bone|deltoid|biceps brachii|^brachialis|brachioradialis|coracobrachialis|triceps brachii|anconeus|pronator|supinator|flexor carpi|flexor digitorum (superficialis|profundus)|flexor pollicis|palmaris longus|extensor carpi|^extensor digitorum$|extensor digiti minimi|extensor indicis|extensor pollicis|abductor pollicis|adductor pollicis|opponens pollicis|opponens digiti minimi muscle of hand|(abductor|flexor) digiti minimi of hand|lumbrical muscles of hand|interossei muscles of hand|palmar interossei|antebrachial|brachial fascia|common flexor tendon sheath|coracobrachial bursa|sheath of digit of hand|deltoid fascia|dorsal fascia of hand|retinaculum of wrist|palmar aponeurosis|subacromial|subcutaneous acromial|subdeltoid|bursa of triceps|metacarpal ligament|sheaths of digits of hand|tendon sheath of (extensor (carpi|digiti minimi manus|digitorum and|pollicis)|extensors carpi|flexor (carpi|pollicis))|tendon sheath - abd\. pollicis/i;
const CROSSING = /pectoralis major|latissimus|teres (major|minor)|infraspinatus|supraspinatus|subscapularis|pectoral fascia/i;

const VIEWS = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0] };

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    this.onPick = null; this.onHover = null;
    this.layers = { skin: true, muscles: true, skeleton: true };
    this.pair = true; this.selected = null; this.hovered = null; this.highlights = new Map();
    this.meshes = new Map();                    // name -> { mesh, info }
    this.byMuscle = new Map();                  // canonical id -> [mesh]
    this.pickIds = new Map();                   // id number -> mesh
    this.skinAlpha = 0.45;

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth <= 900 ? 1.5 : 2));   // phones: fewer pixels, more frames
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
    this.camera.position.set(0, 1.0, 3.4);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0.95, 0);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.4; this.controls.maxDistance = 8; this.controls.autoRotateSpeed = 1.125;
    // no start/end bookkeeping here: OrbitControls already pauses the turntable while a drag or a
    // touch is in progress, and on phones a touch "end" is not always delivered, which left it stuck off

    // the Human Anatomy page's soft studio lighting
    this.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x161820, 0.75));
    const key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(1.2, 2.0, 2.2); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xbcd0ff, 0.7); fill.position.set(-2, 1, -1.5); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5); rim.position.set(0, 1.5, -3); this.scene.add(rim);
    this.scene.add(this.#floor());

    this.root = new THREE.Group(); this.scene.add(this.root);
    this.anatomy = new THREE.Group(); this.root.add(this.anatomy);
    this.groups = { skin: new THREE.Group(), muscles: new THREE.Group(), skeleton: new THREE.Group(), connective: new THREE.Group() };
    this.anatomy.add(this.groups.muscles, this.groups.skeleton, this.groups.connective);
    this.groups.connective.visible = false;                 // fasciae, tendons, bursae: off by default, they cover the muscles
    this.root.add(this.groups.skin);

    this.matMuscle = new THREE.MeshStandardMaterial({ color: MUSCLE_BASE, roughness: 0.55, metalness: 0 });
    this.matBone = new THREE.MeshStandardMaterial({ color: BONE_BASE, roughness: 0.72, metalness: 0.02 });
    this.matDim = new THREE.MeshStandardMaterial({ color: DIM, roughness: 0.8, metalness: 0.0, transparent: true, opacity: 0.55 });
    this.matConnective = new THREE.MeshStandardMaterial({ color: new THREE.Color("#cbb98f"), roughness: 0.7, metalness: 0.0, transparent: true, opacity: 0.55 });

    // GPU picking: same geometries, flat id colours, 1x1 render target under the pointer
    this.pickScene = new THREE.Scene(); this.pickRT = new THREE.WebGLRenderTarget(1, 1); this.pickBuf = new Uint8Array(4);
    this.body = new ParametricBody(this.groups.skin);

    this.#pointer();
    this._raf = 0; this._clock = new THREE.Clock();
    this.resize(); new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.#loop();
  }

  /* ------------------------------------------------------------------ loading */
  async load(index, onProgress = () => {}) {
    this.index = index;
    const loader = new GLTFLoader();
    const draco = new DRACOLoader(); draco.setDecoderPath("./anatomy-assets/vendor/three/addons/libs/draco/gltf/"); loader.setDRACOLoader(draco);
    loader.setMeshoptDecoder(MeshoptDecoder);
    const files = index.files || [];
    let done = 0;
    for (const f of files) {
      const once = () => new Promise((res, rej) => loader.load(`./anatomy-assets/${f}`, res,
        (ev) => onProgress(`${f} ${ev.total ? Math.round(ev.loaded / ev.total * 100) + "%" : fmtMB(ev.loaded)}`, (done + (ev.total ? ev.loaded / ev.total : 0)) / files.length), rej));
      let gltf;
      try { gltf = await once(); }
      catch (e) { onProgress(`${f} retry…`); await new Promise((r) => setTimeout(r, 600)); gltf = await once(); }   // one retry: Serve's sporadic 502
      const pending = [];
      gltf.scene.traverse((o) => { if (o.isMesh) pending.push(o); });           // adopting re-parents, so collect first
      for (const o of pending) this.#adopt(o, index.meshes[originalName(o)]);
      done++; onProgress(`${f} ready`, done / files.length);
    }
    this.#fitAnatomy();
    this.setPair(this.pair);
    return this;
  }
  #adopt(mesh, info) {
    if (!info) { mesh.visible = false; return; }
    mesh.geometry.computeBoundingSphere();
    (this.base0 ||= new Map()).set(mesh.geometry, mesh.geometry.attributes.position.array.slice());   // the dataset's own positions (metres, raw frame)
    mesh.material = info.kind === "bone" ? this.matBone : info.kind === "connective" ? this.matConnective : this.matMuscle;
    mesh.userData.info = info; mesh.userData.base = mesh.material;
    mesh.castShadow = mesh.receiveShadow = false;
    const target = info.kind === "connective" ? this.groups.connective : (this.groups[info.layer] || this.groups.muscles);
    target.attach(mesh);
    this.meshes.set(originalName(mesh) + "#" + this.meshes.size, { mesh, info });
    if (info.muscle) (this.byMuscle.get(info.muscle) || this.byMuscle.set(info.muscle, []).get(info.muscle)).push(mesh);
    if (info.layer !== "skin" && info.pick !== false) {       // pickable: flat colour id in the picking scene
      const id = this.pickIds.size + 1; this.pickIds.set(id, mesh);
      // the id must survive the colour pipeline byte-for-byte: set it in linear space (setHex would
      // treat it as sRGB and convert), no tone mapping, and the render target has no colour space
      const idColor = new THREE.Color().setRGB(((id >> 16) & 255) / 255, ((id >> 8) & 255) / 255, (id & 255) / 255, THREE.LinearSRGBColorSpace);
      const pm = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: idColor, toneMapped: false, fog: false }));
      pm.matrixAutoUpdate = false; pm.userData.src = mesh; this.pickScene.add(pm); mesh.userData.pick = pm;
    }
  }
  /* the anatomy comes in metres in anatomical position; the parametric body decides its final
     height and widths (see fitToBody); until the body exists we centre it on the floor */
  #fitAnatomy() {
    const box = new THREE.Box3().setFromObject(this.anatomy);
    if (box.isEmpty()) return;
    this.anatomyBox = box.clone();
    this.anatomyMeasure = this.#measureAnatomy(box);        // while the anatomy transform is still identity
    this.armDirs = this.#armDirections();
    const c = box.getCenter(new THREE.Vector3());
    this.anatomy.position.set(-c.x, -box.min.y, -c.z);
    this.anatomy.updateMatrixWorld(true);
    this.controls.target.set(0, (box.max.y - box.min.y) * 0.54, 0);
  }
  /* torso silhouette of the anatomy itself (same bands as body.js), from the muscles that make the
     torso's outline, plus the pelvis centre from the hip bones: what the skin has to wrap */
  #measureAnatomy(box) {
    const h = box.max.y - box.min.y, y0 = box.min.y;
    const PELVIS = new Set(["glute_max", "glute_med", "tfl", "obliques", "rectus_abdominis", "hip_flexors", "adductors", "erector_spinae"]);
    const CHEST = new Set(["pec_major_sternal", "pec_major_clavicular", "lats", "serratus_anterior", "teres_major", "erector_spinae", "traps_middle", "rhomboids", "obliques", "rectus_abdominis"]);
    const acc = { pelvis: { x: 0, zmin: 1e9, zmax: -1e9 }, chest: { x: 0, zmin: 1e9, zmax: -1e9 } };
    const v = new THREE.Vector3();
    for (const { mesh, info } of this.meshes.values()) {
      if (info.kind !== "muscle" || !info.muscle) continue;
      const inP = PELVIS.has(info.muscle), inC = CHEST.has(info.muscle);
      if (!inP && !inC) continue;
      mesh.updateWorldMatrix(true, false);
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        const f = (v.y - y0) / h;
        const band = f >= 0.46 && f <= 0.54 ? (inP ? acc.pelvis : null) : f >= 0.66 && f <= 0.74 ? (inC ? acc.chest : null) : null;
        if (!band) continue;
        const ax = Math.abs(v.x); if (ax > band.x) band.x = ax;
        if (v.z < band.zmin) band.zmin = v.z; if (v.z > band.zmax) band.zmax = v.z;
      }
    }
    const hip = new THREE.Box3();
    for (const { mesh, info } of this.meshes.values()) if (info.label === "Hip bone" || info.label === "Sacrum") hip.expandByObject(mesh);
    const hc = hip.isEmpty() ? box.getCenter(new THREE.Vector3()) : hip.getCenter(new THREE.Vector3());
    // vertical landmarks of the dataset (raw frame); fitToBody maps them onto the skin's joints
    const union = (re) => { const b = new THREE.Box3(); for (const { mesh, info } of this.meshes.values()) if (re.test(info.label)) b.expandByObject(mesh); return b.isEmpty() ? null : b; };
    const sideMean = (re, pick) => { const v = []; for (const { mesh, info } of this.meshes.values()) if (re.test(info.label) && info.side !== "C") v.push(pick(new THREE.Box3().expandByObject(mesh))); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
    const skull = union(/^(Parietal|Frontal|Occipital) bone$/), c7 = union(/^Vertebra C7/);
    const landmarks = {
      floor: y0,
      ankle: sideMean(/^Talus$/, (b) => (b.min.y + b.max.y) / 2),
      knee: sideMean(/^Patella$/, (b) => (b.min.y + b.max.y) / 2) ?? sideMean(/^Femur$/, (b) => b.min.y + 0.02),
      pelvis: hc.y,
      shoulder: sideMean(/^Clavicle$/, (b) => b.max.y),           // acromial end
      c7: c7 ? (c7.min.y + c7.max.y) / 2 : null,
      skullTop: skull ? skull.max.y : box.max.y,
      skullBackZ: skull ? skull.min.z : null,                     // occiput: the skin's scalp sits ~6 mm behind it
    };
    return { height: h, pelvisW: 2 * acc.pelvis.x, chestW: 2 * acc.chest.x, pelvisD: acc.pelvis.zmax - acc.pelvis.zmin, chestD: acc.chest.zmax - acc.chest.zmin,
      pelvisZ: (acc.pelvis.zmax + acc.pelvis.zmin) / 2, chestZ: (acc.chest.zmax + acc.chest.zmin) / 2, hipCenter: hc, minY: y0, landmarks, cx: box.getCenter(new THREE.Vector3()).x };
  }
  /* principal axis of each humerus, radius, femur and tibia, pointing away from the trunk: the
     directions the skin's arms and legs must take ({ "+": {upper, lower, legUpper, legLower}, "-": {...} }) */
  #armDirections() {
    const out = {};
    const v = new THREE.Vector3();
    for (const { mesh, info } of this.meshes.values()) {
      const m = /^(Humerus|Radius)$/.exec(info.label); if (!m || info.side === "C") continue;   // labels carry no side; info.side does
      mesh.updateWorldMatrix(true, false);
      const pos = mesh.geometry.attributes.position, n = pos.count;
      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); cx += v.x; cy += v.y; cz += v.z; }
      cx /= n; cy /= n; cz /= n;
      let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); const x = v.x - cx, y = v.y - cy, z = v.z - cz; xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z; }
      let d = new THREE.Vector3(0, -1, 0);                        // power iteration on the covariance
      for (let it = 0; it < 24; it++) d.set(xx * d.x + xy * d.y + xz * d.z, xy * d.x + yy * d.y + yz * d.z, xz * d.x + yz * d.y + zz * d.z).normalize();
      // proximal -> distal: the hand end sits further out from the midline than the shoulder in every pose we use
      if (d.x * (cx >= 0 ? 1 : -1) < 0) d.negate();
      const side = cx >= 0 ? "+" : "-";                            // keyed by which side of the body the bone is on
      (out[side] ||= {})[m[1] === "Humerus" ? "upper" : "lower"] = [d.x, d.y, d.z];
    }
    const boxOf = (re, side) => { const b = new THREE.Box3(); for (const { mesh, info } of this.meshes.values()) if (re.test(info.label) && info.side === side) { mesh.updateWorldMatrix(true, false); b.expandByObject(mesh); } return b.isEmpty() ? null : b; };
    // hands: where the thumb points (anatomical position: out to the side) and how long the hand is,
    // from the carpals, the thumb's distal phalanx and the middle finger's distal phalanx
    for (const side of ["L", "R"]) {
      const carp = boxOf(/^(Lunate|Scaphoid|Capitate|Hamate|Triquetrum|Pisiform|Trapezium|Trapezoid) bone$/, side);
      const thumb = boxOf(/^Distal phalanx of first finger of hand$/, side), mid = boxOf(/^Distal phalanx of third finger of hand$/, side);
      const rad = boxOf(/^Radius$/, side);
      if (!carp || !thumb || !mid || !rad) continue;
      const c = carp.getCenter(new THREE.Vector3()), t = thumb.getCenter(new THREE.Vector3()), m = mid.getCenter(new THREE.Vector3());
      const axis = new THREE.Vector3(0, -1, 0);                     // forearm axis: the radius, proximal -> distal (down when the arms hang)
      const rc = rad.getCenter(new THREE.Vector3()); axis.set(c.x - rc.x, c.y - rc.y, c.z - rc.z).normalize();
      const dir = t.clone().sub(c); dir.addScaledVector(axis, -dir.dot(axis)).normalize();
      const key = c.x >= 0 ? "+" : "-";
      (out[key] ||= {}).hand = { thumb: dir.toArray(), carpal: c.toArray(), tip: m.toArray(), length: m.distanceTo(c), axis: axis.toArray() };
      const hum = boxOf(/^Humerus$/, side);
      if (hum) { const sc = hum.getCenter(new THREE.Vector3()); sc.y = hum.max.y - 0.025; out[key].shoulder = sc.toArray(); }   // glenohumeral centre
    }
    // legs: joint to joint (the femur's principal axis runs through its bowed shaft and neck, which
    // would tilt the shin backwards): hip = femoral head, knee = patella centre, ankle = talus centre
    for (const side of ["L", "R"]) {
      const fem = boxOf(/^Femur$/, side), pat = boxOf(/^Patella$/, side), tal = boxOf(/^Talus$/, side);
      if (!fem || !tal) continue;
      const hip = fem.getCenter(new THREE.Vector3()); hip.y = fem.max.y - 0.025;
      const knee = pat ? pat.getCenter(new THREE.Vector3()) : new THREE.Vector3(hip.x, fem.min.y + 0.02, hip.z);
      const ankle = tal.getCenter(new THREE.Vector3());
      const key = hip.x >= 0 ? "+" : "-";
      (out[key] ||= {}).legUpper = knee.clone().sub(hip).normalize().toArray();
      out[key].legLower = ankle.clone().sub(knee).normalize().toArray();
    }
    return out;
  }
  /* Fit the (single, male) anatomy to the parametric body and pose the body's limbs along the
     anatomy's bones. Width and depth: the torso scaled to sit just inside the skin. Height: not
     one scale but a band-by-band map, so the anatomy's floor, ankles, knees, pelvis, shoulders
     and skull land on the skin's own joints (MakeHuman and Z-Anatomy disagree on leg and torso
     proportions by several centimetres; one scale put the skeleton's knees 7 cm below the skin's).
     The map is baked into the geometries from the dataset's own positions (base0), so the
     anatomy group stays at identity and the arms-up pose is re-applied on top. */
  fitToBody(m) {
    if (!this.anatomyBox || !m) return;
    const a = this.anatomyMeasure, SKIN = 0.012;                 // ~1.2 cm of skin and fat per side
    const sy = (m.height - 0.01) / a.height;
    const clamp = (s) => Math.max(0.88 * sy, Math.min(1.3 * sy, s));   // never squash or stretch the anatomy grotesquely
    const sx = clamp(a.pelvisW > 0 && a.chestW > 0 ? ((m.pelvisW - 2 * SKIN) / a.pelvisW + (m.chestW - 2 * SKIN) / a.chestW) / 2 : sy);
    const sz = clamp(a.pelvisD > 0 && a.chestD > 0 ? ((m.pelvisD - 2 * SKIN) / a.pelvisD + (m.chestD - 2 * SKIN) / a.chestD) / 2 : sy);
    const pelvisZ = m.pelvisZ != null ? m.pelvisZ : 0;
    // 1. pose the skin's limbs along the bones as they stand now, so its joints are where they will be
    this.#poseSkin();
    // 2. the vertical map: dataset landmark y (raw) -> skin landmark y (floor frame)
    const L = this.body.landmarks && this.body.landmarks();
    const mean = (...ks) => { const v = ks.map((k) => L && L[k] && L[k][1]).filter((y) => y != null); return v.length ? v.reduce((s, y) => s + y, 0) / v.length : null; };
    const pairs = [[a.landmarks.floor, 0]];
    if (L) {
      const add = (ya, ys) => { if (ya != null && ys != null) pairs.push([ya, ys]); };
      add(a.landmarks.ankle, mean("foot.L____head", "foot.R____head"));
      add(a.landmarks.knee, mean("lowerleg01.L____head", "lowerleg01.R____head"));
      add(a.landmarks.pelvis, mean("root____tail"));
      add(a.landmarks.shoulder, mean("clavicle.L____tail", "clavicle.R____tail"));
      add(a.landmarks.skullTop, L.head____tail ? L.head____tail[1] - 0.012 : null);   // scalp
    } else pairs.push([a.landmarks.floor + a.height, m.height]);
    pairs.sort((p, q) => p[0] - q[0]);
    for (let i = 1; i < pairs.length; i++) if (pairs[i][1] <= pairs[i - 1][1]) pairs[i][1] = pairs[i - 1][1] + 0.01;   // keep it monotonic whatever the skin does
    const ymap = (y) => {
      let i = 1; while (i < pairs.length - 1 && y > pairs[i][0]) i++;
      const [y0, s0] = pairs[i - 1], [y1, s1] = pairs[i];
      return s0 + (y - y0) * (s1 - s0) / Math.max(1e-6, y1 - y0);
    };
    // the skull's depth: the dataset's spine leans differently, leaving the occiput poking out of the scalp;
    // shift the head forward so the back of the skull sits 6 mm inside the skin, ramped in from the shoulders
    let dzHead = 0, yShoulder = 0, yHead = 0;
    if (L && L.head_back && a.landmarks.skullBackZ != null) {
      yShoulder = mean("clavicle.L____tail", "clavicle.R____tail") || 0; yHead = L.head_back[1];
      dzHead = (L.head_back[2] + 0.006) - ((a.landmarks.skullBackZ - a.pelvisZ) * sz + pelvisZ);
      dzHead = Math.max(-0.06, Math.min(0.06, dzHead));
    }
    const smooth = (x, lo, hi) => { const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
    const zshift = (y) => dzHead && yHead > yShoulder ? dzHead * smooth(y, yShoulder, yHead) : 0;
    this.vmap = { pairs, sx, sy, sz, dzHead };
    // 3. bake: x and z scaled about the dataset's own centre lines, y through the map, the head shifted
    const cx = a.cx, pz = a.pelvisZ;
    this.anatomy.position.set(0, 0, 0); this.anatomy.scale.set(1, 1, 1); this.anatomy.updateMatrixWorld(true);
    this.armOrig = new Map();
    const done = new Set(), M = new THREE.Matrix4(), inv = new THREE.Matrix4(), p = new THREE.Vector3();
    for (const { mesh } of this.meshes.values()) {                // the glTF nodes carry their own transforms: map in world space, store back in local
      const geo = mesh.geometry, base = this.base0.get(geo);
      if (!base || done.has(geo)) continue; done.add(geo);
      mesh.updateWorldMatrix(true, false); M.copy(mesh.matrixWorld); inv.copy(M).invert();
      const arr = geo.attributes.position.array;
      for (let i = 0; i < arr.length; i += 3) {
        p.set(base[i], base[i + 1], base[i + 2]).applyMatrix4(M);
        const yy = ymap(p.y);
        p.set((p.x - cx) * sx, yy, (p.z - pz) * sz + pelvisZ + zshift(yy)).applyMatrix4(inv);
        arr[i] = p.x; arr[i + 1] = p.y; arr[i + 2] = p.z;
      }
      geo.attributes.position.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();
    }
    // 4. the dataset's arms are its own body's length and its hands a quarter smaller than an adult's:
    //    match shoulder -> wrist to the skin's arm, then stretch everything beyond the wrist to the skin's hand length
    this.armDirs = this.#armDirections();
    this.#scaleArms(L);
    this.armDirs = this.#armDirections();
    this.#scaleHands(L);
    if (this.armsUp) this.#deformArms(true);
    this.controls.target.set(0, m.height * 0.54, 0);
    // 5. the limbs again, now along the fitted bones
    this.armDirs = this.#armDirections();
    this.#poseSkin();
  }
  /* scale the anatomy's hands about the carpal centre, along the forearm axis and across it, so the middle
     fingertip lands where the skin's does; every mesh with vertices beyond the wrist line takes part
     (the long flexor and extensor tendons run into the fingers), blended in over the first 3 cm */
  #scaleArms(L) {
    if (!L || !this.armDirs) return;
    const sides = [];
    for (const key of ["+", "-"]) {
      const d = this.armDirs[key]; if (!d || !d.hand || !d.shoulder || !d.upper) continue;
      const sideName = key === "+" ? (this.body.shoulderX().L >= 0 ? "L" : "R") : (this.body.shoulderX().L >= 0 ? "R" : "L");
      const sh = L[`upperarm01.${sideName}____head`], w = L[`wrist.${sideName}____head`]; if (!sh || !w) continue;
      const skinLen = Math.hypot(w[0] - sh[0], w[1] - sh[1], w[2] - sh[2]);
      const boneLen = Math.hypot(d.hand.carpal[0] - d.shoulder[0], d.hand.carpal[1] - d.shoulder[1], d.hand.carpal[2] - d.shoulder[2]);
      if (!boneLen) continue;
      sides.push({ c: new THREE.Vector3().fromArray(d.shoulder), axis: new THREE.Vector3().fromArray(d.upper).normalize(), s: Math.max(0.8, Math.min(1.25, skinLen / boneLen)) });
    }
    this.armScale = sides.map((x) => +x.s.toFixed(3));
    this.#scaleLimb(sides, 0.0, 0.06);
  }
  /* scale arm structures about a pivot (shoulder or carpal centre) for vertices past the pivot along the limb axis,
     blended in over [t0, t1] along the axis so nothing creases */
  #scaleLimb(sides, t0, t1) {
    if (!sides.length) return;
    const smooth = (x, lo, hi) => { const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
    const p = new THREE.Vector3(), rel = new THREE.Vector3(), inv = new THREE.Matrix4(), done = new Set();
    for (const { mesh, info } of this.meshes.values()) {
      if (!ARM.test(info.label)) continue;
      const geo = mesh.geometry; if (done.has(geo)) continue; done.add(geo);
      mesh.updateWorldMatrix(true, false);
      const sph = geo.boundingSphere; if (!sph) continue;
      const centre = p.copy(sph.center).applyMatrix4(mesh.matrixWorld);
      const side = sides.reduce((best, x) => (centre.distanceTo(x.c) < centre.distanceTo(best.c) ? x : best), sides[0]);
      if (Math.abs(side.s - 1) < 1e-3) continue;
      inv.copy(mesh.matrixWorld).invert();
      const pos = geo.attributes.position, arr = pos.array; let touched = false;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        rel.subVectors(p, side.c);
        const t = rel.dot(side.axis); if (t <= t0 - 0.01) continue;
        const k = 1 + (side.s - 1) * smooth(t, t0 - 0.01, t1);
        p.copy(side.c).addScaledVector(rel, k).applyMatrix4(inv);
        arr[i * 3] = p.x; arr[i * 3 + 1] = p.y; arr[i * 3 + 2] = p.z; touched = true;
      }
      if (touched) { pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere(); }
    }
  }
  #scaleHands(L) {
    if (!L || !this.armDirs) return;
    const smooth = (x, lo, hi) => { const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
    const sides = [];
    for (const key of ["+", "-"]) {
      const h = this.armDirs[key] && this.armDirs[key].hand; if (!h) continue;
      const sideName = key === "+" ? (this.body.shoulderX().L >= 0 ? "L" : "R") : (this.body.shoulderX().L >= 0 ? "R" : "L");
      const w = L[`wrist.${sideName}____head`], tip = L[`finger3-3.${sideName}____tail`];
      if (!w || !tip || !h.length) continue;
      const skinLen = Math.hypot(tip[0] - w[0], tip[1] - w[1], tip[2] - w[2]);
      const s = Math.max(0.8, Math.min(1.6, skinLen / h.length));
      sides.push({ c: new THREE.Vector3().fromArray(h.carpal), axis: new THREE.Vector3().fromArray(h.axis), s });
    }
    if (!sides.length) return;
    this.handScale = sides.map((x) => +x.s.toFixed(3));
    this.#scaleLimb(sides, 0.0, 0.03);
  }
  /* aim the skin's arms and legs along the anatomy's humerus/radius and femur/tibia (sides matched by x sign) */
  #poseSkin() {
    if (!this.armDirs || !this.body.setPoseTargets) return;
    const dirs = this.armDirs, sh = this.body.shoulderX(), hp = this.body.hipX();
    const pick = (x, k) => dirs[x >= 0 ? "+" : "-"] && dirs[x >= 0 ? "+" : "-"][k];
    const arms = sh ? { L: { upper: pick(sh.L, "upper"), lower: pick(sh.L, "lower") }, R: { upper: pick(sh.R, "upper"), lower: pick(sh.R, "lower") } } : null;
    const legs = hp ? { L: { upper: pick(hp.L, "legUpper"), lower: pick(hp.L, "legLower") }, R: { upper: pick(hp.R, "legUpper"), lower: pick(hp.R, "legLower") } } : null;
    const hand = (x) => { const h = pick(x, "hand"); return h ? h.thumb : null; };
    const aim = (x) => { const h = pick(x, "hand"); if (!h) return null; const d = [h.tip[0] - h.carpal[0], h.tip[1] - h.carpal[1], h.tip[2] - h.carpal[2]], n = Math.hypot(...d) || 1; return { hand: d.map((v) => v / n) }; };
    const hands = sh ? { L: hand(sh.L), R: hand(sh.R) } : null;
    const handAim = sh ? { L: aim(sh.L), R: aim(sh.R) } : null;
    this.body.setPoseTargets({ arms, legs, hands, handAim });
  }

  /* ------------------------------------------------------------------ layers / looks */
  setLayer(name, on) { this.layers[name] = on; if (this.groups[name]) this.groups[name].visible = on; this.body.setVisible(this.layers.skin); }
  setConnective(on) { this.groups.connective.visible = !!on; }
  setSkinAlpha(a) { this.skinAlpha = a; this.body.setAlpha(a); }
  setSpin(on) { this.spin = !!on; this.controls.autoRotate = this.spin; }
  setSpinSpeed(v) { this.controls.autoRotateSpeed = Math.max(0.05, +v || 1.125); }

  /* ---- arms out / down: the arm structures rotate about the humeral head, blended in over the
     first 10 cm so the deltoid and the shoulder-crossing muscles stretch instead of tearing;
     the skin follows through its own arm targets (fitToBody) ---- */
  setArmsUp(on) {
    on = !!on;
    if (on === !!this.armsUp || !this.anatomyBox) return;
    this.armsUp = on;
    this.fitToBody(this.body.measure());                      // rebuilds from base0 and re-applies the pose
  }
  #deformArms(on) {
    this.armOrig ||= new Map();
    for (const [geo, orig] of this.armOrig) {                 // back to the fitted, arms-down pose first
      geo.attributes.position.array.set(orig); geo.attributes.position.needsUpdate = true;
      geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();
    }
    if (!on) return;
    // per side: pivot (humeral head) and the arm's current direction, from the humerus
    const sides = {};
    const v = new THREE.Vector3();
    for (const { mesh, info } of this.meshes.values()) {
      if (info.label !== "Humerus") continue;
      mesh.updateWorldMatrix(true, false);
      const pos = mesh.geometry.attributes.position, n = pos.count;
      const c = new THREE.Vector3(); for (let i = 0; i < n; i++) c.add(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)); c.divideScalar(n);
      let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(c); xx += v.x * v.x; xy += v.x * v.y; xz += v.x * v.z; yy += v.y * v.y; yz += v.y * v.z; zz += v.z * v.z; }
      const d = new THREE.Vector3(0, -1, 0);
      for (let it = 0; it < 24; it++) d.set(xx * d.x + xy * d.y + xz * d.z, xy * d.x + yy * d.y + yz * d.z, xz * d.x + yz * d.y + zz * d.z).normalize();
      if (d.y > 0) d.negate();
      let tMin = Infinity; for (let i = 0; i < n; i++) { const t = v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(c).dot(d); if (t < tMin) tMin = t; }
      const pivot = c.clone().addScaledVector(d, tMin + 0.025);
      const sign = pivot.x >= 0 ? 1 : -1;
      const out = new THREE.Vector3(sign, 0, 0);                                   // straight out to the side (T-pose)
      sides[sign] = { pivot, down: d, q: new THREE.Quaternion().setFromUnitVectors(d, out) };
    }
    if (!sides[1] || !sides[-1]) return;
    const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const done = new Set(), inv = new THREE.Matrix4(), p = new THREE.Vector3(), rel = new THREE.Vector3(), rot = new THREE.Vector3();
    for (const { mesh, info } of this.meshes.values()) {
      const crossing = CROSSING.test(info.label);
      if (!ARM.test(info.label) && !crossing) continue;
      const geo = mesh.geometry; if (done.has(geo)) continue; done.add(geo);
      mesh.updateWorldMatrix(true, false);
      const centre = v.copy(geo.boundingSphere.center).applyMatrix4(mesh.matrixWorld);
      const side = sides[centre.x >= 0 ? 1 : -1];
      inv.copy(mesh.matrixWorld).invert();
      const pos = geo.attributes.position, arr = pos.array;
      if (!this.armOrig.has(geo)) this.armOrig.set(geo, arr.slice());
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        rel.subVectors(p, side.pivot);
        const t = rel.dot(side.down);
        let w = smooth(t, -0.02, 0.10);
        if (crossing) {                                        // pecs, lats, teres, cuff: only the insertion near the humeral head follows the arm
          const r = rot.copy(rel).addScaledVector(side.down, -t).length();
          w = smooth(t, -0.02, 0.07) * (1 - smooth(t, 0.09, 0.16)) * (1 - smooth(r, 0.06, 0.10));
        }
        if (w <= 0) continue;
        rot.copy(rel).applyQuaternion(side.q).add(side.pivot);  // where the rigid rotation would put it
        p.lerp(rot, w).applyMatrix4(inv);
        arr[i * 3] = p.x; arr[i * 3 + 1] = p.y; arr[i * 3 + 2] = p.z;
      }
      pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();   // the hand survey reads these boxes
    }
  }
  setPair(on) { this.pair = on; this.#repaint(); }
  setSex(sex) { this.body.setSex(sex); this.fitToBody(this.body.measure()); }
  setBody(mh, raw) { this.body.setParams(mh, raw); this.fitToBody(this.body.measure()); }
  async loadBody(url, onProgress) { await this.body.load(url, onProgress); this.body.setAlpha(this.skinAlpha); this.fitToBody(this.body.measure()); }

  /* highlight = { canonicalId: pct } ; the colour ramp is cyan -> amber -> focus red */
  highlight(map) {
    this.highlights = new Map(Object.entries(map || {}).map(([k, v]) => [k, +v]));
    this.#repaint();
  }
  select(id) { this.selected = id; this.#repaint(); }
  hover(id) { if (id === this.hovered) return; this.hovered = id; this.#repaint(); }
  #repaint() {
    const any = this.highlights.size > 0;
    let top = 0; for (const v of this.highlights.values()) if (v > top) top = v;   // ramp is relative to the exercise's top muscle
    for (const { mesh, info } of this.meshes.values()) {
      if (info.kind !== "muscle") continue;
      const pct = info.muscle ? this.highlights.get(info.muscle) : undefined;
      const sel = info.muscle && this.selected === info.muscle, hov = info.muscle && this.hovered === info.muscle;
      if (pct !== undefined || sel || hov) {
        const m = mesh.userData.own || (mesh.userData.own = this.matMuscle.clone());
        const t = pct === undefined ? 1 : Math.max(0.08, Math.min(1, pct / (top || 100)));
        if (sel) m.color.copy(SELECT); else if (hov && pct === undefined) m.color.copy(HOVER); else rampColor(m.color, t);   // selected / hovered: the anatomy page's blues
        m.emissive.copy(m.color).multiplyScalar(sel ? 0.35 : hov ? 0.3 : 0.12 + 0.2 * t);
        m.opacity = 1; m.transparent = false;
        mesh.material = m;
      } else {
        mesh.material = any ? this.matDim : this.matMuscle;
      }
    }
  }

  /* ------------------------------------------------------------------ camera */
  setView(name) {
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (name === "reset") { this.#flyTo(new THREE.Vector3(0, 1.0, 3.4), new THREE.Vector3(0, (this.body.measure()?.height || 1.75) * 0.54, 0)); return; }
    const d = VIEWS[name]; if (!d) return;
    const t = this.controls.target.clone();
    this.#flyTo(new THREE.Vector3(d[0], 0, d[2]).multiplyScalar(dist).add(t).setY(t.y + 0.05), t);
  }
  #flyTo(pos, target) {
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone(), t1 = performance.now(), D = 520;
    const step = () => {
      const k = Math.min(1, (performance.now() - t1) / D), e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(p0, pos, e); this.controls.target.lerpVectors(t0, target, e);
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  }
  resize() {
    const w = this.canvas.parentElement.clientWidth || 1, h = this.canvas.parentElement.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------------ pointer + GPU picking */
  #pointer() {
    const c = this.canvas; let moved = false, downAt = null, last = { x: 0, y: 0 };
    c.addEventListener("pointerdown", (e) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; moved = false; });
    c.addEventListener("pointermove", (e) => {
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) moved = true;
      last = { x: e.clientX, y: e.clientY };
      if (e.pointerType !== "touch") this.#queuePick(e, false);
    });
    c.addEventListener("pointerleave", () => { this.hover(null); this.onHover && this.onHover(null); });
    c.addEventListener("pointerup", (e) => {
      if (!downAt) return;
      const quick = performance.now() - downAt.t < 450; downAt = null;
      if (!moved && quick) this.#queuePick(e, true);
    });
  }
  #queuePick(e, click) {
    this._pickReq = { e, click };
  }
  #doPick({ e, click }) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const w = rect.width, h = rect.height;
    if (x < 0 || y < 0 || x > w || y > h) return;
    // render the picking scene for the one pixel under the pointer
    for (const [id, mesh] of this.pickIds) {
      const pm = mesh.userData.pick;
      pm.visible = mesh.visible && mesh.parent.visible && this.anatomy.visible;
      if (pm.visible) { pm.matrix.copy(mesh.matrixWorld); pm.matrixWorldNeedsUpdate = true; }
    }
    const pr = this.renderer.getPixelRatio();
    this.camera.setViewOffset(this.renderer.domElement.width, this.renderer.domElement.height, Math.floor(x * pr), Math.floor(y * pr), 1, 1);
    this.renderer.setRenderTarget(this.pickRT);
    this.renderer.setClearColor(0x000000, 1); this.renderer.clear();
    this.renderer.render(this.pickScene, this.camera);
    this.renderer.readRenderTargetPixels(this.pickRT, 0, 0, 1, 1, this.pickBuf);
    this.renderer.setRenderTarget(null); this.renderer.setClearColor(0x000000, 0);
    this.camera.clearViewOffset();
    const id = (this.pickBuf[0] << 16) | (this.pickBuf[1] << 8) | this.pickBuf[2];
    const mesh = this.pickIds.get(id);
    const info = mesh ? mesh.userData.info : null;
    const muscle = info ? info.muscle : null;
    if (click) { this.onPick && this.onPick(muscle, info); }
    else { this.hover(muscle); this.onHover && this.onHover(muscle, e.clientX - rect.left, e.clientY - rect.top, info); }
  }

  /* ------------------------------------------------------------------ frame loop */
  #loop() {
    this._raf = requestAnimationFrame(() => this.#loop());
    const dt = this._clock.getDelta();
    this.controls.update(dt);                                  // time-based: the turntable turns at the same speed at any frame rate
    this.body.tick(dt);
    if (this.selected) {                                       // the selected muscle breathes
      const k = 0.5 + 0.5 * Math.sin(performance.now() / 380);
      for (const mesh of this.byMuscle.get(this.selected) || []) { const m = mesh.userData.own; if (m) m.emissiveIntensity = 0.6 + 0.6 * k; }
    }
    if (this._pickReq) { const r = this._pickReq; this._pickReq = null; this.#doPick(r); }
    this.renderer.render(this.scene, this.camera);
  }

  #floor() {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.635, 96), new THREE.MeshBasicMaterial({ color: 0x90a0bd, transparent: true, opacity: 0.22, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002; g.add(ring);
    return g;
  }
}

/* GLTFLoader sanitises node names (spaces -> _, dots removed) but keeps the original in userData.name;
   a multi-primitive node becomes a Group holding the meshes, so walk up to find it. */
function originalName(o) {
  for (let n = o; n; n = n.parent) if (n.userData && n.userData.name) return n.userData.name;
  return o.name;
}
function rampColor(out, t) {           // 0 -> slate, 0.4 -> accent blue, 0.7 -> amber, 1 -> coral
  if (t < 0.4) out.copy(LOW).lerp(ACCENT, t / 0.4);
  else if (t < 0.7) out.copy(ACCENT).lerp(AMBER, (t - 0.4) / 0.3);
  else out.copy(AMBER).lerp(FOCUS, (t - 0.7) / 0.3);
  return out;
}
function fmtMB(b) { return (b / 1048576).toFixed(1) + " MB"; }
