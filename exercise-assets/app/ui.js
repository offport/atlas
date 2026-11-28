/* ui.js — panels, lists, detail views, toggles, drawers, keys, phone dock.
   Talks to the scene through a small API (see scene.js) and to the data from data.js. */
import { SORTS, sortExercises, searchAll, bodyMetrics } from "./data.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const LS = { body: "atlas.muscles.body", sort: "atlas.muscles.sort", ui: "atlas.muscles.ui" };
const ROLE_LABEL = { primary: "primary", secondary: "secondary", stabilizer: "stabilizer", stretched: "stretched" };
const BODY_DEFAULT = { heightCm: 175, weightKg: 75, fatPct: 18, age: 30, sex: "male" };

export function createUI(data, scene) {
  const state = {
    tab: "muscles", query: "", sort: lsGet(LS.sort, "focus"), sel: null,   // sel = {kind:'muscle'|'exercise', id}
    history: [], body: { ...BODY_DEFAULT, ...lsGet(LS.body, {}) }, pair: true, mtab: "body",
  };
  const el = {
    muscleList: $("#muscleList"), exerciseList: $("#exerciseList"), search: $("#search"), detail: $("#detail"),
    detailKind: $("#detailKind"), detailBack: $("#detailBack"), counts: $("#countsLabel"), tip: $("#tip"),
    statDot: $("#statDot"), statLabel: $("#statLabel"), bodySummary: $("#bodySummary"), dock: $("#dock"),
  };

  /* ------------------------------------------------------------------ status */
  function status() {}                                   // MuscleDeck had a status chip; Atlas has none

  /* ------------------------------------------------------------------ lists */
  function renderLists() {
    const r = searchAll(data, state.query);
    const selM = state.sel && state.sel.kind === "muscle" ? state.sel.id : null;
    const selE = state.sel && state.sel.kind === "exercise" ? state.sel.id : null;
    // muscles grouped
    const byGroup = new Map();
    for (const m of r.muscles) (byGroup.get(m.group) || byGroup.set(m.group, []).get(m.group)).push(m);
    let h = "";
    for (const g of data.groups) {
      const ms = byGroup.get(g.name); if (!ms || !ms.length) continue;
      h += `<div class="grp"><span class="k">${esc(g.name)}</span></div>`;
      for (const m of ms) {
        h += `<div class="row${m.id === selM ? " on" : ""}" data-muscle="${m.id}" title="${esc(m.latin)}">
          <span class="n">${esc(m.name)}</span><span class="s">${m.exercises.length}</span></div>`;
      }
    }
    el.muscleList.innerHTML = h || `<div class="grp"><span class="k">No muscle matches</span></div>`;
    // exercises flat, alphabetical, thumbnail + main muscle
    let x = "";
    for (const e of r.exercises) {
      const top = e.muscles[0] ? data.muscles[e.muscles[0].id] : null;
      const you = e.youScore > 0 ? `<span class="you">yours</span>` : "";
      x += `<div class="row ex${e.id === selE ? " on" : ""}" data-exercise="${e.id}">
        <span class="thumb"><img src="${e.photos[0]}" alt="" loading="lazy" decoding="async"></span>
        <span class="mid"><span class="n">${esc(e.name)}${you}</span><span class="sub">${esc(e.equipment)} · ${esc(top ? top.name : e.group)}</span></span>
        <span class="s">${"●".repeat(e.commonness)}<span class="off">${"●".repeat(5 - e.commonness)}</span></span></div>`;
    }
    el.exerciseList.innerHTML = x || `<div class="grp"><span class="k">No exercise matches</span></div>`;
    el.counts.textContent = `${r.muscles.length} muscles · ${r.exercises.length} exercises`;
  }
  el.muscleList.addEventListener("click", (e) => { const r = e.target.closest("[data-muscle]"); if (r) selectMuscle(r.dataset.muscle); });
  el.exerciseList.addEventListener("click", (e) => { const r = e.target.closest("[data-exercise]"); if (r) selectExercise(r.dataset.exercise); });
  el.muscleList.addEventListener("mouseover", (e) => { const r = e.target.closest("[data-muscle]"); if (r) scene.hover(r.dataset.muscle); });
  el.muscleList.addEventListener("mouseleave", () => scene.hover(null));
  el.search.addEventListener("input", () => { state.query = el.search.value; renderLists(); });
  $("#browseTabs").addEventListener("click", (e) => { const t = e.target.closest(".tab"); if (t) setTab(t.dataset.tab); });
  function setTab(t) {
    state.tab = t;
    document.querySelectorAll("#browseTabs .tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    el.muscleList.classList.toggle("hidden", t !== "muscles"); el.exerciseList.classList.toggle("hidden", t !== "exercises");
  }

  /* ------------------------------------------------------------------ selection */
  function push(sel) { if (state.sel && (state.sel.kind !== sel.kind || state.sel.id !== sel.id)) state.history.push(state.sel); state.sel = sel; el.detailBack.hidden = !state.history.length; }
  function selectMuscle(id, { silent } = {}) {
    const m = data.muscles[id]; if (!m) return;
    push({ kind: "muscle", id });
    scene.highlight({ [id]: 100 }); scene.select(id);
    renderMuscle(m); renderLists(); if (!silent) mobileShow("detail");
  }
  function selectExercise(id) {
    const e = data.exercises[id]; if (!e) return;
    push({ kind: "exercise", id });
    const map = {}; for (const m of e.muscles) map[m.id] = m.pct;
    scene.highlight(map); scene.select(null);
    renderExercise(e); renderLists(); mobileShow("detail");
  }
  function clearSelection() {
    state.sel = null; state.history = []; el.detailBack.hidden = true;
    scene.highlight({}); scene.select(null);
    el.detailKind.textContent = "Details";
    el.detail.innerHTML = `<div class="empty"><div class="big">Pick a muscle or an exercise</div><p>Click a muscle on the body to see the exercises that train it, or pick an exercise to see which muscles it works and how much.</p><p class="dim">Percentages are an estimated share of each exercise's effort, not measurements.</p></div>`;
    renderLists();
  }
  el.detailBack.addEventListener("click", () => {
    const prev = state.history.pop(); if (!prev) return clearSelection();
    state.sel = null; if (prev.kind === "muscle") selectMuscle(prev.id); else selectExercise(prev.id);
    state.history.pop();                                   // selectX pushed the one we just left; drop it
    el.detailBack.hidden = !state.history.length;
  });

  /* ------------------------------------------------------------------ detail: muscle */
  function renderMuscle(m) {
    el.detailKind.textContent = "Muscle";
    const rows = sortExercises(m.exercises, state.sort);
    const youAny = data.usageAvailable && m.exercises.some((r) => r.ex.youScore > 0);
    let h = `<div class="dh"><h2>${esc(m.name)}</h2><div class="latin">${esc(m.latin)}</div>
      <div class="meta"><span class="chip acc">${esc(m.group)}</span><span class="chip">${esc(m.region)}</span><span class="chip">${m.exercises.length} exercises</span></div></div>`;
    h += `<div class="sec"><div class="sh"><span class="k">Exercises</span><span class="sortseg">${Object.entries(SORTS).map(([k, v]) =>
      (k === "you" && !youAny) ? "" : `<button class="mini${state.sort === k ? " on" : ""}" data-sort="${k}" title="${esc(v.title)}">${v.label}</button>`).join("")}</span></div>`;
    for (const r of rows) {
      const e = r.ex, roleCls = r.role === "primary" ? "" : r.role === "secondary" ? " sec" : " stab";
      h += `<div class="row ex" data-exercise="${e.id}" title="${esc(e.name)}: ${r.pct}% ${r.role}">
        <span class="thumb"><img src="${e.photos[0]}" alt="" loading="lazy" decoding="async"></span>
        <span class="mid"><span class="n">${esc(e.name)}${e.youScore > 0 ? `<span class="you">yours</span>` : ""}</span>
        <span class="sub">${esc(r.role)} · ${esc(e.equipment)} · ${"●".repeat(e.commonness)}</span></span>
        <span class="pct${roleCls}">${r.pct}%</span></div>`;
    }
    h += `</div>`;
    el.detail.innerHTML = h;
    el.detail.scrollTop = 0;
  }

  /* ------------------------------------------------------------------ detail: exercise */
  function renderExercise(e) {
    el.detailKind.textContent = "Exercise";
    const top = e.muscles[0] ? data.muscles[e.muscles[0].id] : null;
    const pat = data.patterns[e.pattern] || {};
    let h = `<div class="dh"><h2>${esc(e.name)}</h2>
      <div class="meta"><span class="chip acc">${esc(e.equipment)}</span>${e.pattern ? `<span class="chip">${esc(pat.name || e.pattern)}</span>` : ""}
      <span class="chip" title="How common in gym programming">${"●".repeat(e.commonness)}${"○".repeat(5 - e.commonness)}${e.staple ? " staple" : ""}</span>
      ${e.stretch ? `<span class="chip good">stretch</span>` : ""}${e.you.planned || e.you.logged ? `<span class="chip good">yours · ${e.you.planned} planned · ${e.you.logged} logged sets</span>` : ""}</div></div>`;
    h += `<div class="photos"><figure><img src="${e.photos[0]}" alt="${esc(e.name)} start"><figcaption>start</figcaption></figure>
      <figure><img src="${e.photos[1]}" alt="${esc(e.name)} finish"><figcaption>finish</figcaption></figure></div>`;
    h += `<div class="sec"><div class="sh"><span class="k">Muscles it works</span><span class="k dim">shares add up to 100%</span></div><div class="bars">`;
    for (const r of e.muscles) {
      const m = data.muscles[r.id]; if (!m) continue;
      h += `<div class="bar ${r.role}" data-muscle="${r.id}" title="${esc(m.latin)}"><span class="bn"><span>${esc(m.name)}</span><small>${esc(ROLE_LABEL[r.role] || r.role)}</small></span>
        <span class="bp">${r.pct}%</span><span class="track"><i style="width:${r.pct}%"></i></span></div>`;
    }
    h += `</div></div>`;
    if (e.upstream.primary) h += `<p class="note">Library tags: ${esc(e.upstream.primary)}${e.upstream.secondary.length ? " · " + esc(e.upstream.secondary.join(", ")) : ""}.${e.note ? " " + esc(e.note) : ""}</p>`;
    else if (e.note) h += `<p class="note">${esc(e.note)}</p>`;
    h += `<p class="note">Figures: Bryl Lim's Workout Guide (CC BY-SA 4.0, traced from Everkinetic)${e.upstream.src ? ` · <a href="${esc(e.upstream.src)}" target="_blank" rel="noopener">source</a>` : ""}. Percentages are an estimate of where the effort lands, not measurements.</p>`;
    el.detail.innerHTML = h;
    el.detail.scrollTop = 0;
  }
  el.detail.addEventListener("click", (e) => {
    const s = e.target.closest("[data-sort]"); if (s) { state.sort = s.dataset.sort; lsSet(LS.sort, state.sort); if (state.sel && state.sel.kind === "muscle") renderMuscle(data.muscles[state.sel.id]); return; }
    const x = e.target.closest("[data-exercise]"); if (x) return selectExercise(x.dataset.exercise);
    const m = e.target.closest("[data-muscle]"); if (m) return selectMuscle(m.dataset.muscle);
  });
  el.detail.addEventListener("mouseover", (e) => { const m = e.target.closest("[data-muscle]"); if (m) scene.hover(m.dataset.muscle); });
  el.detail.addEventListener("mouseleave", () => scene.hover(null));

  /* ------------------------------------------------------------------ scene events */
  scene.onPick = (id, info) => { if (id) selectMuscle(id); else if (info) showStructure(info); else if (state.sel) clearSelection(); };
  scene.onHover = (id, x, y, info) => {
    if (!id && !info) { el.tip.classList.remove("show"); return; }
    const sideTxt = info && info.side !== "C" ? " · " + (info.side === "L" ? "left" : "right") : "";
    let extra = "", name;
    if (id) {
      const m = data.muscles[id]; name = m ? m.name : id;
      if (info && info.label && m && info.label.toLowerCase() !== m.name.toLowerCase()) extra += `<small>${esc(info.label)}${sideTxt}</small>`;
      else extra += `<small>${esc(m ? m.group : "")}${sideTxt}</small>`;
      if (state.sel && state.sel.kind === "exercise") { const r = data.exercises[state.sel.id].muscles.find((q) => q.id === id); if (r) extra += `<small>${r.pct}% · ${r.role}</small>`; }
    } else { name = info.label; extra = `<small>${esc(info.kind)}${sideTxt} · no exercise data</small>`; }
    el.tip.innerHTML = `${esc(name)}${extra}`;
    el.tip.style.left = x + "px"; el.tip.style.top = y + "px"; el.tip.classList.add("show");
  };
  function showStructure(info) {                          // a bone, a fascia, or a muscle no exercise trains directly
    state.sel = null; state.history = []; el.detailBack.hidden = true;
    scene.highlight({}); scene.select(null); renderLists();
    el.detailKind.textContent = info.kind === "bone" ? "Bone" : info.kind === "connective" ? "Connective tissue" : "Muscle";
    const why = info.kind === "muscle" ? "This muscle is drawn and labelled, but none of the library's exercises targets it directly, so it is never highlighted."
      : info.kind === "bone" ? "Bones are shown for orientation. Turn them on or off with the Skeleton button."
      : "Fasciae, tendons, bursae and retinacula are off by default because they cover the muscles; turn them on with the Fascia switch under the model.";
    el.detail.innerHTML = `<div class="dh"><h2>${esc(info.label)}</h2><div class="meta"><span class="chip acc">${esc(info.kind)}</span>${info.side !== "C" ? `<span class="chip">${info.side === "L" ? "left" : "right"}</span>` : ""}</div></div><p class="note">${why}</p>`;
    el.detail.scrollTop = 0; mobileShow("detail");
  }

  /* ------------------------------------------------------------------ toggles */
  $("#layers").addEventListener("click", (e) => {
    const b = e.target.closest("[data-layer]"); if (!b) return;
    const on = !b.classList.contains("on"); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
    scene.setLayer(b.dataset.layer, on);
  });
  function setSex(sex, fromBody) {
    document.querySelectorAll("#sex [data-sex]").forEach((b) => { const on = b.dataset.sex === sex; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    document.querySelectorAll("[data-bsex]").forEach((b) => b.classList.toggle("on", b.dataset.bsex === sex));
    state.body.sex = sex; if (!fromBody) applyBody();
  }
  $("#sex").addEventListener("click", (e) => { const b = e.target.closest("[data-sex]"); if (b) setSex(b.dataset.sex); });
  $("#views").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b) scene.setView(b.dataset.view); });
  $("#skinAlpha").addEventListener("input", (e) => scene.setSkinAlpha(+e.target.value));
  $("#pairSides").addEventListener("change", (e) => { state.pair = e.target.checked; scene.setPair(state.pair); });
  $("#spin").addEventListener("change", (e) => scene.setSpin(e.target.checked));
  $("#spinSpeed").addEventListener("input", (e) => { scene.setSpinSpeed(+e.target.value); UI.spinSpeed = +e.target.value; saveUI(); });
  if (UI.spinSpeed) { $("#spinSpeed").value = UI.spinSpeed; scene.setSpinSpeed(UI.spinSpeed); }
  const armsBtn = $("#armsBtn");
  function setArms(up) {
    state.armsUp = !!up; scene.setArmsUp(state.armsUp);
    armsBtn.textContent = state.armsUp ? "Arms out" : "Arms down"; armsBtn.setAttribute("aria-pressed", state.armsUp); armsBtn.classList.toggle("on", state.armsUp);
  }
  armsBtn.addEventListener("click", () => setArms(!state.armsUp));
  $("#fascia").addEventListener("change", (e) => scene.setConnective(e.target.checked));

  /* ------------------------------------------------------------------ body drawer */
  const bodyScrim = $("#bodyScrim");
  const F = { heightCm: ["#bHeight", "#bHeightR"], weightKg: ["#bWeight", "#bWeightR"], fatPct: ["#bFat", "#bFatR"], age: ["#bAge", "#bAgeR"] };
  function fillBody() {
    for (const [k, [n, r]] of Object.entries(F)) { $(n).value = state.body[k]; $(r).value = state.body[k]; }
    document.querySelectorAll("[data-bsex]").forEach((b) => b.classList.toggle("on", b.dataset.bsex === state.body.sex));
    paintMetrics();
  }
  function readBody() {
    for (const [k, [n]] of Object.entries(F)) { const v = parseFloat($(n).value); if (Number.isFinite(v)) state.body[k] = v; }
  }
  function paintMetrics() {
    const m = bodyMetrics(state.body);
    $("#bodyMetrics").innerHTML = `<span>BMI <b>${m.label.bmi}</b></span><span>lean <b>${m.label.lean}</b></span><span>fat <b>${m.label.fat}</b></span><span>FFMI <b>${m.label.ffmi}</b></span>
      `;
    $("#bodyDerived").textContent = `${state.body.heightCm} cm · ${state.body.weightKg} kg · ${state.body.fatPct}% · ${state.body.sex}`;
  }
  for (const [n, r] of Object.values(F)) {
    $(n).addEventListener("input", () => { $(r).value = $(n).value; readBody(); paintMetrics(); });
    $(r).addEventListener("input", () => { $(n).value = $(r).value; readBody(); paintMetrics(); });
  }
  bodyScrim.addEventListener("click", (e) => { const b = e.target.closest("[data-bsex]"); if (b) { setSex(b.dataset.bsex, true); paintMetrics(); } else if (e.target === bodyScrim) closeBody(); });
  function applyBody() {
    readBody(); lsSet(LS.body, state.body);
    const m = bodyMetrics(state.body);
    scene.setSex(state.body.sex); scene.setBody(m.mh, state.body);
    el.bodySummary.textContent = `${state.body.heightCm}·${state.body.weightKg}·${state.body.fatPct}%`;
    paintMetrics();
  }
  function openBody() { fillBody(); bodyScrim.classList.add("show"); $("#bHeight").focus(); }
  function closeBody() { bodyScrim.classList.remove("show"); }
  $("#bodyBtn").addEventListener("click", openBody);
  $("#bodyClose").addEventListener("click", closeBody);
  $("#bodyApply").addEventListener("click", () => { applyBody(); setSex(state.body.sex, true); closeBody(); });
  $("#bodyReset").addEventListener("click", () => { state.body = { ...BODY_DEFAULT }; fillBody(); });

  /* ------------------------------------------------------------------ about */
  const aboutScrim = $("#aboutScrim");
  $("#aboutBtn").addEventListener("click", () => { aboutScrim.classList.add("show"); });
  $("#aboutClose").addEventListener("click", () => aboutScrim.classList.remove("show"));
  aboutScrim.addEventListener("click", (e) => { if (e.target === aboutScrim) aboutScrim.classList.remove("show"); });
  function setAbout(html) { $("#aboutBody").innerHTML = `<div class="about">${html}</div>`; }

  /* ------------------------------------------------------------------ phone dock */
  const mq = window.matchMedia("(max-width: 900px)");
  function mobileShow(t) {
    if (!mq.matches) return;
    state.mtab = t; document.body.dataset.mtab = t;
    el.dock.querySelectorAll(".dk").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    requestAnimationFrame(() => scene.resize());
  }
  function applyMQ() { if (mq.matches) mobileShow(state.mtab || "body"); else { delete document.body.dataset.mtab; scene.resize(); } }
  el.dock.addEventListener("click", (e) => { const b = e.target.closest(".dk"); if (b) mobileShow(b.dataset.tab === state.mtab && b.dataset.tab !== "body" ? "body" : b.dataset.tab); });
  if (mq.addEventListener) mq.addEventListener("change", applyMQ); else mq.addListener(applyMQ);
  applyMQ();

  /* ------------------------------------------------------------------ keys */
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target.closest("input,textarea,select,[contenteditable]");
    if (e.key === "Escape") { if (bodyScrim.classList.contains("show")) return closeBody(); if (aboutScrim.classList.contains("show")) return aboutScrim.classList.remove("show"); if (typing) return e.target.blur(); return clearSelection(); }
    if (typing) return;
    if (e.key === "/") { e.preventDefault(); el.search.focus(); el.search.select(); return; }
    const k = e.key.toLowerCase();
    if (k === "1" || k === "2" || k === "3") { const b = $(`#layers [data-layer]:nth-child(${k})`); if (b) b.click(); }
    else if (k === "m") setSex("male"); else if (k === "f") setSex("female");
    else if (k === "b") openBody(); else if (k === "0") scene.setView("reset"); else if (k === "u") setArms(!state.armsUp);
    else if (k === "p") { $("#pairSides").checked = !$("#pairSides").checked; $("#pairSides").dispatchEvent(new Event("change")); }
  });

  /* ------------------------------------------------------------------ boot */
  renderLists(); setTab("muscles");
  el.bodySummary.textContent = `${state.body.heightCm}·${state.body.weightKg}·${state.body.fatPct}%`;
  setSex(state.body.sex, true);
  return {
    status, setAbout, applyBody, selectMuscle, selectExercise, clearSelection,
    get body() { return state.body; }, get bodyParams() { return bodyMetrics(state.body).mh; },
  };
}

const UI = lsGet(LS.ui, {}) || {};
function saveUI() { lsSet(LS.ui, UI); }
function lsGet(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
