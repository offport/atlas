/* data.js — loads the exercise library and the muscle-focus table, and builds the indices the UI
   and the scene read. (Ported from MuscleDeck; the personal-usage API is not part of Atlas.)

   muscle-focus.json: { muscles: {id: {name, latin, region, group}},
                        exercises: {id: {name, pattern, commonness, staple, muscles: [{id, pct, role}]}} }
   exercises.json (HEIM): [{id, name, muscle, equipment, type, stretch}]
   exercises-upstream.json: {id: {primary, secondary[], equipment, type, stretch, src}}
   /api/usage: {exercises: {id: {plannedSets, loggedSets, sessions}}}                     */

const REGION_ORDER = ["neck", "shoulders", "chest", "back", "arms", "core", "hips", "legs"];
const ROLE_RANK = { primary: 0, secondary: 1, stabilizer: 2, stretched: 3 };

/* one retry on a 5xx or a network error: the Tailscale Serve front door answers a sporadic 502 */
export async function fetchRetry(url, init = {}, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { cache: "no-cache", ...init });
      if (r.ok || r.status < 500) return r;
      last = new Error(url + " -> HTTP " + r.status);
    } catch (e) { last = e; }
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
  throw last;
}
async function getJSON(url, optional) {
  try {
    const r = await fetchRetry(url);
    if (!r.ok) throw new Error(url + " -> HTTP " + r.status);
    return await r.json();
  } catch (e) {
    if (optional) return null;
    throw e;
  }
}

export async function loadData(onProgress = () => {}) {
  onProgress("exercise library…");
  const [lib, focusFile, upstream, usage] = await Promise.all([
    getJSON("./exercise-assets/data/exercises.json"),
    getJSON("./exercise-assets/data/muscle-focus.json", true),
    getJSON("./exercise-assets/data/exercises-upstream.json", true),
    null,
  ]);
  const focus = focusFile || provisionalFocus(lib, upstream);
  if (!focusFile) console.warn("muscle-focus.json missing: percentages derived from the library's coarse tags");
  const used = (usage && usage.exercises) || {};
  const muscles = {};
  for (const [id, m] of Object.entries(focus.muscles)) muscles[id] = { id, ...m, exercises: [] };

  const exercises = {};
  for (const e of lib) {
    const f = focus.exercises[e.id];
    const up = (upstream && upstream[e.id]) || {};
    const u = used[e.id] || {};
    const ex = {
      id: e.id, name: e.name, group: e.muscle, equipment: e.equipment, type: e.type, stretch: !!e.stretch,
      pattern: f ? f.pattern : null, commonness: f ? f.commonness : 1, staple: !!(f && f.staple),
      muscles: f ? [...f.muscles].sort((a, b) => b.pct - a.pct || ROLE_RANK[a.role] - ROLE_RANK[b.role]) : [],
      upstream: { primary: up.primary || null, secondary: up.secondary || [], src: up.src || "" },
      note: f && f.note || "",
      you: { planned: u.plannedSets || 0, logged: u.loggedSets || 0, sessions: u.sessions || 0 },
      photos: [`./exercise-assets/ex/${e.id}/1.png`, `./exercise-assets/ex/${e.id}/3.png`],
    };
    ex.youScore = ex.you.planned + ex.you.logged * 0.5 + ex.you.sessions * 2;
    exercises[ex.id] = ex;
    for (const m of ex.muscles) {
      if (muscles[m.id]) muscles[m.id].exercises.push({ ex, pct: m.pct, role: m.role });
    }
  }
  for (const m of Object.values(muscles)) m.exercises.sort((a, b) => b.pct - a.pct);

  // display groups (Quadriceps, Hamstrings, ...) in a stable region order
  const groups = {};
  for (const m of Object.values(muscles)) {
    (groups[m.group] ||= { name: m.group, region: m.region, muscles: [] }).muscles.push(m);
  }
  const groupList = Object.values(groups).sort((a, b) =>
    REGION_ORDER.indexOf(a.region) - REGION_ORDER.indexOf(b.region) || a.name.localeCompare(b.name));
  for (const g of groupList) g.muscles.sort((a, b) => a.name.localeCompare(b.name));

  return {
    muscles, exercises, groups: groupList, patterns: focus.patterns || {},
    usageAvailable: !!(usage && usage.available), focusVersion: focus.version, focusGenerated: focus.generated,
    exerciseList: Object.values(exercises).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/* ---- fallback when data/muscle-focus.json is absent: the library's coarse tags spread over
   canonical ids (primary 60%, secondaries share 40%); clearly worse than the curated table ---- */
const TAG_TO_IDS = {
  chest: ["pec_major_sternal", "pec_major_clavicular"], shoulders: ["delt_anterior", "delt_lateral"], "rear delts": ["delt_posterior"],
  triceps: ["triceps_brachii"], biceps: ["biceps_brachii", "brachialis"], forearms: ["forearm_flexors", "forearm_extensors"], grip: ["forearm_flexors"],
  back: ["lats", "traps_middle", "rhomboids"], lats: ["lats"], "upper back": ["traps_middle", "rhomboids", "traps_lower"], "lower back": ["erector_spinae"],
  core: ["rectus_abdominis", "obliques"], abs: ["rectus_abdominis"], glutes: ["glute_max", "glute_med"], hips: ["hip_flexors", "glute_med"],
  quads: ["vastus_lateralis", "rectus_femoris", "vastus_medialis"], legs: ["vastus_lateralis", "glute_max", "biceps_femoris"],
  hamstrings: ["biceps_femoris", "semitendinosus", "semimembranosus"], "posterior chain": ["glute_max", "biceps_femoris", "erector_spinae"],
  calves: ["gastrocnemius", "soleus"], adductors: ["adductors"], groin: ["adductors"], cardio: ["rectus_femoris", "gastrocnemius", "glute_max"], mobility: [],
  upper: ["delt_lateral", "pec_major_sternal", "lats"], lower: ["vastus_lateralis", "glute_max"],
};
const PROVISIONAL_MUSCLES = {
  pec_major_clavicular: ["Upper chest", "Pectoralis major, clavicular head", "chest", "Chest"], pec_major_sternal: ["Chest", "Pectoralis major, sternal head", "chest", "Chest"], pec_minor: ["Pec minor", "Pectoralis minor", "chest", "Chest"],
  delt_anterior: ["Front delt", "Deltoideus, pars clavicularis", "shoulders", "Shoulders"], delt_lateral: ["Side delt", "Deltoideus, pars acromialis", "shoulders", "Shoulders"], delt_posterior: ["Rear delt", "Deltoideus, pars spinalis", "shoulders", "Shoulders"],
  rotator_cuff: ["Rotator cuff", "Musculi rotatores humeri", "shoulders", "Shoulders"], teres_major: ["Teres major", "Teres major", "back", "Back"], lats: ["Lats", "Latissimus dorsi", "back", "Back"],
  traps_upper: ["Upper traps", "Trapezius, pars descendens", "back", "Back"], traps_middle: ["Mid traps", "Trapezius, pars transversa", "back", "Back"], traps_lower: ["Lower traps", "Trapezius, pars ascendens", "back", "Back"],
  rhomboids: ["Rhomboids", "Rhomboidei", "back", "Back"], levator_scapulae: ["Levator scapulae", "Levator scapulae", "back", "Back"], serratus_anterior: ["Serratus anterior", "Serratus anterior", "chest", "Chest"],
  erector_spinae: ["Erector spinae", "Erector spinae", "back", "Back"], quadratus_lumborum: ["Quadratus lumborum", "Quadratus lumborum", "back", "Back"],
  biceps_brachii: ["Biceps", "Biceps brachii", "arms", "Arms"], brachialis: ["Brachialis", "Brachialis", "arms", "Arms"], brachioradialis: ["Brachioradialis", "Brachioradialis", "arms", "Arms"], triceps_brachii: ["Triceps", "Triceps brachii", "arms", "Arms"],
  forearm_flexors: ["Forearm flexors", "Flexores antebrachii", "arms", "Arms"], forearm_extensors: ["Forearm extensors", "Extensores antebrachii", "arms", "Arms"],
  rectus_abdominis: ["Abs", "Rectus abdominis", "core", "Core"], obliques: ["Obliques", "Obliquus externus et internus abdominis", "core", "Core"], transversus_abdominis: ["Transversus", "Transversus abdominis", "core", "Core"],
  glute_max: ["Glute max", "Gluteus maximus", "hips", "Glutes"], glute_med: ["Glute med", "Gluteus medius", "hips", "Glutes"], glute_min: ["Glute min", "Gluteus minimus", "hips", "Glutes"], tfl: ["TFL", "Tensor fasciae latae", "hips", "Glutes"], hip_flexors: ["Hip flexors", "Iliopsoas", "hips", "Hips"],
  rectus_femoris: ["Rectus femoris", "Rectus femoris", "legs", "Quadriceps"], vastus_lateralis: ["Vastus lateralis", "Vastus lateralis", "legs", "Quadriceps"], vastus_medialis: ["Vastus medialis", "Vastus medialis", "legs", "Quadriceps"], vastus_intermedius: ["Vastus intermedius", "Vastus intermedius", "legs", "Quadriceps"],
  adductors: ["Adductors", "Adductores", "legs", "Adductors"], biceps_femoris: ["Biceps femoris", "Biceps femoris", "legs", "Hamstrings"], semitendinosus: ["Semitendinosus", "Semitendinosus", "legs", "Hamstrings"], semimembranosus: ["Semimembranosus", "Semimembranosus", "legs", "Hamstrings"],
  gastrocnemius: ["Gastrocnemius", "Gastrocnemius", "legs", "Calves"], soleus: ["Soleus", "Soleus", "legs", "Calves"], tibialis_anterior: ["Tibialis anterior", "Tibialis anterior", "legs", "Calves"],
  sternocleidomastoid: ["SCM", "Sternocleidomastoideus", "neck", "Neck"], neck_extensors: ["Neck extensors", "Splenius et semispinalis capitis", "neck", "Neck"],
};
function provisionalFocus(lib, upstream) {
  const muscles = {};
  for (const [id, [name, latin, region, group]] of Object.entries(PROVISIONAL_MUSCLES)) muscles[id] = { name, latin, region, group };
  const exercises = {};
  for (const e of lib) {
    const up = (upstream && upstream[e.id]) || {};
    const prim = TAG_TO_IDS[String(up.primary || e.muscle || "").toLowerCase()] || TAG_TO_IDS[e.muscle] || [];
    const secs = [].concat(...(up.secondary || []).map((s) => TAG_TO_IDS[String(s).toLowerCase()] || [])).filter((id) => !prim.includes(id));
    const rows = [];
    const pShare = secs.length ? 60 : 100, sShare = secs.length ? 40 : 0;
    prim.forEach((id, i) => rows.push({ id, pct: Math.round(pShare / prim.length) - (i ? 0 : 0), role: "primary" }));
    [...new Set(secs)].forEach((id) => rows.push({ id, pct: Math.round(sShare / new Set(secs).size), role: "secondary" }));
    let sum = rows.reduce((t, r) => t + r.pct, 0); if (rows.length && sum !== 100) rows[0].pct += 100 - sum;
    exercises[e.id] = { name: e.name, pattern: null, commonness: 3, staple: false, muscles: rows, note: "provisional: derived from library tags" };
  }
  return { version: 0, generated: "provisional", muscles, patterns: {}, exercises };
}

/* ---- orderings for "exercises for this muscle" ---- */
export const SORTS = {
  focus:  { label: "Focus",  title: "Share of the exercise that lands on this muscle" },
  common: { label: "Common", title: "How common the exercise is in gym programming" },
};
export function sortExercises(rows, mode) {
  const r = [...rows];
  if (mode === "common") r.sort((a, b) => b.ex.commonness - a.ex.commonness || b.ex.youScore - a.ex.youScore || b.pct - a.pct);
  else if (mode === "you") r.sort((a, b) => b.ex.youScore - a.ex.youScore || b.ex.commonness - a.ex.commonness || b.pct - a.pct);
  else r.sort((a, b) => b.pct - a.pct || b.ex.commonness - a.ex.commonness);
  return r;
}

/* ---- search ---- */
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export function searchAll(data, q) {
  q = norm(q).trim();
  if (!q) return { muscles: Object.values(data.muscles), exercises: data.exerciseList };
  const terms = q.split(/\s+/);
  const hit = (txt) => { const t = norm(txt); return terms.every((w) => t.includes(w)); };
  return {
    muscles: Object.values(data.muscles).filter((m) => hit(m.name + " " + m.latin + " " + m.group + " " + m.region)),
    exercises: data.exerciseList.filter((e) => hit(e.name + " " + e.group + " " + e.equipment + " " + (e.pattern || ""))),
  };
}

/* ---- body numbers -> derived metrics -> MakeHuman-style parameters (0..1) ----
   BMI drives overall mass ("weight"), fat-free mass index drives "muscle"; both are
   clamped to the ranges MakeHuman's macro targets were modelled for.                */
export function bodyMetrics({ heightCm, weightKg, fatPct, age, sex }) {
  const h = heightCm / 100;
  const bmi = weightKg / (h * h);
  const fatKg = weightKg * fatPct / 100;
  const leanKg = weightKg - fatKg;
  const ffmi = leanKg / (h * h);
  const ffmiAdj = ffmi + 6.1 * (1.8 - h);                 // height-normalised FFMI (Kouri et al.)
  // MakeHuman: weight 0 = very thin, 0.5 = average, 1 = very heavy; muscle 0 = min, 0.5 = average, 1 = max.
  const weight = clamp01(map(bmi, 16, 22, 34, 0, 0.5, 1));
  const female = sex === "female";
  const muscle = clamp01(map(ffmiAdj, female ? 13 : 16, female ? 16.5 : 19.5, female ? 22 : 26, 0, 0.5, 1));
  // height: inverse of MakeHuman's measured young-adult table (tools/export_mh.py previews)
  const height = clamp01(invTable(heightCm, female ? [122.3, 140.6, 159.0, 195.1, 231.2] : [136.4, 154.7, 173.0, 209.2, 245.4]));
  const ageP = clamp01(age <= 25 ? map(age, 1, 11, 25, 0, 0.1875, 0.5) : map(age, 25, 65, 90, 0.5, 0.875, 1));
  return {
    bmi, fatKg, leanKg, ffmi, ffmiAdj,
    mh: { gender: female ? 0 : 1, age: ageP, muscle, weight, height, proportions: 0.5 },
    label: { bmi: bmi.toFixed(1), lean: leanKg.toFixed(1) + " kg", fat: fatKg.toFixed(1) + " kg", ffmi: ffmiAdj.toFixed(1) },
  };
}
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function invTable(v, t) {                                 // t = values at parameter 0, .25, .5, .75, 1 (monotonic)
  if (v <= t[0]) return 0;
  for (let i = 1; i < t.length; i++) if (v <= t[i]) return ((i - 1) + (v - t[i - 1]) / (t[i] - t[i - 1])) / (t.length - 1);
  return 1;
}
function map(v, lo, mid, hi, oLo, oMid, oHi) {            // piecewise linear through three anchors
  if (v <= mid) return oLo + (oMid - oLo) * (v - lo) / (mid - lo);
  return oMid + (oHi - oMid) * (v - mid) / (hi - mid);
}
