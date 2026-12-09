# DR4 XP metal-poor candidate viewer

Offline viewer for all 1,331 new consensus EMP candidates: all four ML models agree and no dedicated high-res follow-up exists (survey [Fe/H] from APOGEE, LAMOST, BOSS, SEGUE, H3, S5 … is allowed and shown as an alert).
Open `index.html` in Chrome or Firefox. No server or network is needed, except for the "Live" Legacy viewer and the SIMBAD links.

- **Ranked**: all 1,331 in science order. A red ✕ marks stars that cannot be observed on Dec 10.
- **Dec 10 night**: every star (183) whose full MIKE exposure (Gaia G, S/N 35 at 4000 Å) fits at airmass < 2 between the end of nautical twilight (21:34 CLST) and 01:32 CLST (04:32 UT, the handover to the second half of the night), with window and slot bars and a "now" line.
- **Metallicity estimates** panel: our models, other XP catalogs, then *Surveys* (every survey or medium-res [Fe/H]: our DR4 label table, AllTheStars training labels, VMP-cat survey columns; dashed line = APOGEE/LAMOST/GALAH grid floor at −2.5) and *Group follow-up* (VMP-cat Gemini GMOS: site, date from the file name, program, mode, Ca II K [Fe/H]).
- **Reading XP spectra**: real DR4 XP spectra of high-resolution-labeled stars.
  - *From coefficients*: how a spectrum is built from Gaia's 51 BP coefficients times fixed basis functions (GaiaXPy DR4 design matrix), term by term, for four similar giants (metal-rich, VMP, EMP, UMP), with coefficient S/N, the noise level, and a "versus metal-rich" view of where metallicity lives.
  - Parameter sequences (11–17 stars each): metallicity (giants, dwarfs), temperature, gravity, reddening, carbon, apparent magnitude, S/N.
  - Galleries: all 38 UMPs and 36 EMPs, sortable by Teff, log g, E(B−V), S/N, [Fe/H] or [C/Fe]; check boxes (All / None / any subset) choose which are drawn.
- List: the first 5 digits of the DR4 source_id (more digits where two stars would share a prefix), with G and Stage 2 [Fe/H]. The dot shows the worst alert (red, amber or green). Press `[` to hide or show the list.
- Exposure times use Gaia G: S/N(4000 Å) = 17.1 √(t/1200 s) · 10^(−0.2(G−15)), fitted on 18 MIKE stars (`scripts/mike_snr_calibration.py`). The Dec 10 ranking is recomputed with this model, so it can differ from the v2 PDF pages.
- Spectrum: drag or scroll to zoom, double-click to reset, and brush the strip below to pan.
- Keys:
  - `j`/`k` or ↓/↑: next or previous star
  - `1` `2` `3`: tabs
  - `0`: reset zoom
  - `[`: toggle the list
  - ←/→: step through a lesson
- Notes are shared. Enter your name once (required), then set a tier (A/B/C), a status (Observed/Skip) and a note. Everyone sees everyone's notes, with names and times. A tier or status is saved on click, a note when you leave the box or press Ctrl+Enter. Updates arrive every 30 s. Saves made offline are kept in the browser and sent later ("1 unsent · offline"). In the list, the tier badge is the most recent tier anyone set, ✓ means someone marked the star observed, and ✎ means it has written notes. "Export CSV" downloads everyone's current notes.
  - The notes live in a Google Sheet through a small Apps Script web app ([notes_backend.gs](notes_backend.gs), setup steps at the top of that file). Its URL goes in [notes_config.js](notes_config.js). If that is empty, notes stay in this browser only, as before.
  - Each save appends a row (time, star, name, tier, status, note), so the Sheet is also the full history. Anyone with the site URL can read and write notes; names are not verified.
- Red theme for the control room. Add `?t=23.5` to the URL to simulate the clock (hours after local midnight, CLST).

Rebuild (all stars): `CPV2_WORK=data/consensus_viewer_all venv/bin/python scripts/webapp_export.py export`. Inputs:
- `data/consensus_viewer_all/` from `CPV2_WORK=data/consensus_viewer_all scripts/consensus_pages_v2.py fetch|gather --n 2000` (the 184 PDF pages in `plots/consensus_pages_v2` are built from `data/consensus_pages_v2/` and are unchanged)
- hires spectra from `scripts/webapp_export.sbatch`
- extra UMPs from `webapp_export.py umpx`
- 30″ cutouts (0.1″/px) from `webapp_export.py cutouts30` (the sky panel shows ±15″; 3′ cutouts from `cutouts` are a cropped fallback); coefficient lesson data from `webapp_export.py coeffs`

Hosting (GitHub Pages): this folder is its own git repository. After a rebuild, run `git add -A && git commit -m update && git push` here, and the site updates in about a minute.
