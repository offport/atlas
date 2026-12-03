<p align="center">
  <img src="logo.svg" width="380" alt="Atlas — a small library of things worth understanding">
</p>

# Atlas

**A small library of things worth understanding.** Atlas is a tabbed hub of self‑contained, interactive pages — each one explores a single topic, and keeps its own look. Open one in a tab, play with it, and switch between them freely.

**Live → https://offport.github.io/atlas/**

### Topics

| | Topic | What it does |
|---|---|---|
| 🌌 | **Big Bang to Today** | Scroll from the first instant of the universe to this morning — 13.8 billion years of cosmos, Earth, life and human history on one stretched timeline. |
| 🦴 | **Human Family Tree** | Meet our ancestors and extinct cousins, from *Sahelanthropus* to *Homo sapiens*, as life‑lines on a tree of deep time. |
| 🗺️ | **Countries Atlas** | Every country on an interactive world map (Robinson projection): search and filter them, read their size, people and cities, and drag a yearly timeline to see the weather change. |
| 🪐 | **Solar System** | A real‑time 3D Solar System. Planets sit at their true positions for any date — from NASA/JPL orbital elements — with real sizes, tilts and orbits. Click one to learn about it. |
| ◍ | **Earth** | A living 3D Earth: city lights on the night side, drifting clouds and the seasons set by its real 23.44° tilt. Slice it open to a to‑scale cutaway of the crust, mantle and core, or peel back the layered atmosphere — and flip on the tectonic plates. |
| 🩻 | **Human Anatomy** | Explore the body in 3D: the full skeleton and the muscular system, every structure named and searchable. Hover to identify any bone or muscle, then lift a single one out on its own and spin it 360°. |
| 💪 | **Muscles & Exercises** | Which exercise trains which muscle. Click a muscle on a 3D body to see the exercises that work it, or pick one of 302 exercises to see its start and finish figures and every muscle it hits, with an estimated share. Toggle skin, muscles and skeleton, switch between a male and a female body, and set height, weight, body fat and age to reshape it. |
| 🧠 | **The Brain** | A real 3D brain you can turn: the prefrontal and motor cortex, the other lobes, cerebellum and brainstem on the surface, and the thalamus, hippocampus, amygdala and the rest deep inside. Tap a part to read what it handles, when you use it and what damage shows, or pick an everyday moment (catching a falling glass, a car horn, learning to ride a bike) and watch the parts light up in order. |
| ⚛ | **Periodic Table** | All 118 elements, grouped by family. Click any one to open its atom in 3D — a nucleus of protons and neutrons wrapped in its real electron shells — and spin it 360°. |
| 🎖️ | **The Two World Wars** | Both world wars side by side: why each began, who fought (tap a flag), the machines that changed warfare, a year‑by‑year timeline you can filter, the twenty years between them and what each one left behind. |
| 🪙 | **The Story of Money** | Scroll through 5,000 years of money, from barter and cowrie shells to coins, paper, the gold standard, plastic and code, with each kind compared for carrying, lasting and trust. |
| 🧩 | **16 Personality Types** | The sixteen Myers‑Briggs types: flip four switches to build a type, tap any figure to meet it, and see how common each one is. |
| 𓂀 | **The Pharaohs** | Three thousand years on the Nile: the timeline, the pharaohs, Giza and the Sphinx, with every claim tagged as confirmed, likely, hypothesis, no evidence or open. |
| ☪️ | **The Story of Islam** | A scrolling timeline from Adam to today, prophet by prophet and century by century, with every entry labelled by where the knowledge comes from. |

### Screenshots

The hub: every topic is a card, and each one opens in its own tab along the top.

<p><img src="screenshots/hub.png" width="640" alt="The Atlas hub: topic cards under a row of tabs"> <img src="screenshots/phone.png" width="213" alt="The hub at phone width"></p>

| | |
|---|---|
| <img src="screenshots/solar-system.png" alt="Solar System: the planets on their orbits for today's date"><br><sub>Solar System, with the planets where they are today</sub> | <img src="screenshots/earth.png" alt="Earth: the 3D globe with clouds and city lights"><br><sub>Earth, with clouds, city lights and the seasons</sub> |
| <img src="screenshots/countries.png" alt="Countries Atlas: the world map coloured by region beside the country list"><br><sub>Countries Atlas, searchable and filterable</sub> | <img src="screenshots/periodic.png" alt="Periodic Table: all 118 elements coloured by family"><br><sub>Periodic Table; click an element for its atom in 3D</sub> |
| <img src="screenshots/brain.png" alt="The Brain: a 3D brain with its regions coloured and listed"><br><sub>The Brain, part by part</sub> | <img src="screenshots/big-bang.png" alt="Big Bang to Today: the stretched timeline"><br><sub>Big Bang to Today, 13.8 billion years on one timeline</sub> |

### Running it

Everything is static. Serve the folder over HTTP (the Solar System’s ES‑module import and the iframes need a real origin — `file://` won’t do):

```bash
python -m http.server 8799
# then open http://127.0.0.1:8799/
```

### Built with, and thanks to

- **three.js** (MIT) for the 3D **Solar System** and **Earth** — planet, ring and moon textures from **threex.planets** by Jérôme Etienne (MIT, derived from NASA imagery), with planet positions from **JPL** Keplerian orbital elements.
- The **Periodic Table** element data (names, masses, categories, electron shells, grid positions, summaries) is from **[Bowserinator/Periodic‑Table‑JSON](https://github.com/Bowserinator/Periodic-Table-JSON)** (sourced from Wikipedia). The 3D atom is a schematic **Bohr model** (electrons shown as particles in fixed shells; real electrons occupy quantum orbitals), rendered with three.js.
- The **Human Anatomy** page's 3D meshes are from **[Z‑Anatomy](https://www.z-anatomy.com/)** (CC BY‑SA 4.0), the libre 3D atlas of anatomy, derived from **BodyParts3D** / The Database Center for Life Science (CC BY‑SA 2.1 Japan); structure names follow Terminologia Anatomica. See `anatomy-assets/ATTRIBUTION.md`. Rendered with three.js (GLTFLoader + Draco).
- **Muscles & Exercises** is a port of **[MuscleDeck](https://github.com/offport/MuscleDeck)** in the Human Anatomy page's theme, sharing its Z-Anatomy meshes. Exercises and figures: **[Workout Guide](https://github.com/bryllim/workout-guide)** by Bryl Lim (code MIT, artwork CC BY-SA 4.0), traced from **[Everkinetic](https://github.com/everkinetic/data)** (CC BY-SA 4.0). Muscle tags cross-checked with **[free-exercise-db](https://github.com/yuhonas/free-exercise-db)** (public domain). Body surface: **[MakeHuman](http://www.makehumancommunity.org/)** base mesh and shape targets (CC0). The muscle percentages are modelled estimates, not measurements. See `exercise-assets/ATTRIBUTION.md`.
- **The Brain** page's 3D meshes are from **[BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html)**, © The Database Center for Life Science, licensed under CC Attribution 4.0 International. See `brain-assets/ATTRIBUTION.md`; `brain-assets/build.py` is the script that packed them. Rendered with three.js.
- The **Earth** page's day and night (city‑lights) and cloud maps are NASA Blue Marble / Black Marble imagery via **[Solar System Scope](https://www.solarsystemscope.com/textures/)** (CC BY 4.0). Interior depths and temperatures follow **USGS** and the Preliminary Reference Earth Model (PREM); atmosphere altitudes follow **NOAA / UCAR**; tectonic‑plate boundaries are the PB2002 model (Peter Bird) via **[fraxen/tectonicplates](https://github.com/fraxen/tectonicplates)**. Day/night, the seasons and the terminator are computed from Earth's real axial tilt.
- **Countries** data from [mledoze/countries](https://github.com/mledoze/countries), the **World Bank** (populations), **GeoNames** (cities & elevation) and **Natural Earth / world‑atlas** (map geometry). Weather figures are a clearly‑labelled climate *model*, not forecasts.

Each topic page also opens on its own, straight from its file.
