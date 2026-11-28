# Muscles & Exercises: sources

The page is a port of MuscleDeck (https://github.com/offport/MuscleDeck, code MIT). `app/` is its code with the paths,
wording and colours changed for Atlas; the personal training-log feature was left out.

- `ex/<id>/1.png`, `ex/<id>/3.png` and `data/exercises.json`: Workout Guide by Bryl Lim
  (https://github.com/bryllim/workout-guide; code MIT, artwork CC BY-SA 4.0), traced from Everkinetic
  (https://github.com/everkinetic/data, CC BY-SA 4.0); recolored. `data/exercises-upstream.json` keeps the upstream
  tags and the source link for each exercise.
- `data/muscle-focus.json`: MuscleDeck's own table of estimated muscle shares per exercise, cross-checked with
  free-exercise-db (https://github.com/yuhonas/free-exercise-db, public domain). Estimates, not measurements.
- `makehuman/`: MakeHuman's hm08 base mesh and shape targets (http://www.makehumancommunity.org/, CC0 1.0), packed by
  MuscleDeck's tools. `body.bin.gz` and `targets.bin.gz` are inflated in the browser.
- The muscles and skeleton are the meshes in `../anatomy-assets/` (Z-Anatomy, CC BY-SA 4.0, derived from BodyParts3D,
  CC BY-SA 2.1 Japan); see `../anatomy-assets/ATTRIBUTION.md`.
