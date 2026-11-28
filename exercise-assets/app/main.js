/* main.js — boot: data, scene, UI; loading states; about text. Ported from MuscleDeck (github.com/offport/MuscleDeck). */
import { loadData } from "./data.js";
import { Scene } from "./scene.js";
import { createUI } from "./ui.js";

const $ = (s) => document.querySelector(s);
const loading = $("#loading"), loadingText = $("#loadingText"), loadingBar = $("#loadingBar");
const progress = (text, frac) => { loadingText.textContent = text; if (frac != null) loadingBar.style.width = Math.round(frac * 100) + "%"; };
const fail = (what, e) => { loading.classList.add("err"); loading.querySelector(".big").textContent = "Could not load"; loadingText.textContent = what + ": " + (e && e.message || e); console.error(what, e); };

(async () => {
  let data, scene, ui;
  try {
    progress("exercise library…", 0.02);
    data = await loadData(progress);
  } catch (e) { return fail("data", e); }

  scene = new Scene($("#gl"));
  ui = createUI(data, scene);

  let index = null;
  try {
    const r = await fetch("./anatomy-assets/index.json", { cache: "no-cache" });
    if (r.ok) index = await r.json();
  } catch {}

  try {
    await scene.loadBody("./exercise-assets/makehuman/body.json", (t, f) => progress("body · " + t, 0.05 + 0.15 * (f || 0)));
  } catch (e) { console.warn("parametric body unavailable:", e); progress("body unavailable, continuing…"); }

  if (index) {
    try { await scene.load(index, (t, f) => progress("anatomy · " + t, 0.2 + 0.8 * (f || 0))); }
    catch (e) { return fail("anatomy", e); }
  } else {
    progress("the anatomy model is missing", 1);
  }
  ui.applyBody();
  loading.classList.add("hidden");
  ui.setAbout(aboutHTML(data, index));
  window.__muscles = { data, scene, ui };
})();

function aboutHTML(data, index) {
  const n = Object.keys(data.exercises).length, m = Object.keys(data.muscles).length;
  return `
  <h3>What this is</h3>
  <p>${n} gym exercises and the ${m} muscle groups they train, on a 3D body. Click a muscle to see the exercises that work it, ordered by how much of the exercise lands on that muscle or by how common the exercise is. Click an exercise to see every muscle it works, with an estimated share.</p>
  <h3>The percentages</h3>
  <p>Each exercise is assigned a movement pattern with a typical split between muscles, then adjusted for that exercise. The numbers estimate where the effort lands and add up to 100%. They are not measurements from a lab.</p>
  <h3>The body</h3>
  <p>The skin reshapes with height, weight, body fat, age and sex. The muscles and bones underneath are one adult male model scaled to fit; no openly licensed female anatomy model exists yet.</p>
  <h3>Sources and licenses</h3>
  <ul>
    <li>Exercises and figures: <a href="https://github.com/bryllim/workout-guide" target="_blank" rel="noopener">Workout Guide</a> by Bryl Lim (code MIT, artwork CC BY-SA 4.0), traced from <a href="https://github.com/everkinetic/data" target="_blank" rel="noopener">Everkinetic</a> (CC BY-SA 4.0); recolored.</li>
    <li>Muscle tags cross-checked with <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noopener">free-exercise-db</a> (public domain).</li>
    <li>Anatomy meshes: ${index && index.attribution ? index.attribution : "BodyParts3D, © The Database Center for Life Science, CC BY-SA 2.1 JP; Z-Anatomy, CC BY-SA 4.0"}.</li>
    <li>Body surface: <a href="http://www.makehumancommunity.org/" target="_blank" rel="noopener">MakeHuman</a> base mesh and shape targets (CC0 1.0).</li>
    <li>Rendering: <a href="https://threejs.org" target="_blank" rel="noopener">three.js</a> (MIT).</li>
  </ul>
  <h3>Keys</h3>
  <p><span class="mono">1 2 3</span> skin, muscles, skeleton · <span class="mono">M F</span> sex · <span class="mono">B</span> body · <span class="mono">U</span> arms · <span class="mono">P</span> pair sides · <span class="mono">0</span> reset view · <span class="mono">/</span> search · <span class="mono">Esc</span> clear</p>`;
}
