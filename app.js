/* DR4 XP metal-poor candidate viewer — offline, no build step. Data: data/*.js (scripts/webapp_export.py). */
'use strict';
(function () {
  const D = window.DATA || {};
  const M = D.meta, STARS = D.stars || [], LESSONS = D.lessons || [], GAL = D.gallery || null, COEF = D.coeffs || null;
  const LAM = d3.range(M.lam[0], M.lam[1] + 0.5, 1);
  const NL = LAM.length, FULL = [M.lam[0], M.lam[1]];
  const REFS = D.refs || {};
  for (const s of STARS) if (s.refs) s.refs = s.refs.map(r => Object.assign({}, REFS[r.dr3], r));   // reference spectra are stored once
  const BYID = new Map(STARS.map(s => [s.id, s]));
  const MINUS = '−';

  // ------------------------------------------------------------------------------------------------ helpers
  const $ = (q, r = document) => r.querySelector(q);
  function h(tag, a, ...kids) {
    const el = document.createElement(tag);
    if (a) for (const [k, v] of Object.entries(a)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'tip') el.dataset.tip = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
    return el;
  }
  const ok = v => v != null && isFinite(v);
  const num = (v, n = 2) => { if (!ok(v)) return '–'; const s = Math.abs(v).toFixed(n); return (v < 0 && +s !== 0 ? MINUS : '') + s; };
  const sgn = (v, n = 2) => ok(v) ? (v < 0 && +Math.abs(v).toFixed(n) !== 0 ? MINUS : '+') + Math.abs(v).toFixed(n) : '–';
  const pct = v => ok(v) ? Math.round(v * 100) + '%' : '–';
  const pad = (v, n = 2) => String(v).padStart(n, '0');
  const hm = t => { if (!ok(t)) return '–'; let m = Math.round(t * 60); m = ((m % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
  function raHMS(ra) { const T = Math.round(ra / 15 * 360000); const H = Math.floor(T / 360000), Mi = Math.floor(T % 360000 / 6000), cs = T % 6000; return `${pad(H)}:${pad(Mi)}:${pad(Math.floor(cs / 100))}.${pad(cs % 100)}`; }
  function decDMS(d) { const T = Math.round(Math.abs(d) * 36000); const D_ = Math.floor(T / 36000), Mi = Math.floor(T % 36000 / 600), ds = T % 600; return `${d < 0 ? MINUS : '+'}${pad(D_)}:${pad(Mi)}:${pad(Math.floor(ds / 10))}.${ds % 10}`; }
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const info = (txt) => h('span', { class: 'i', tabindex: 0, tip: txt }, 'i');
  const fehOf = s => s.est[1].v;           // Stage 2 stack [Fe/H]: the list's point value
  const short = s => s.short || s.id.slice(0, 5);   // first 5 digits of the DR4 source_id, more only where needed to be unique
  const ext = (href, txt, tip) => h('a', { class: 'link ext', href, target: '_blank', rel: 'noopener', tip }, txt, ' ↗');
  const simbadURL = id => `https://simbad.cfa.harvard.edu/simbad/sim-id?Ident=${encodeURIComponent('Gaia DR3 ' + id)}`;
  const legacyURL = s => `https://www.legacysurvey.org/viewer?ra=${s.ra}&dec=${s.dec}&layer=ls-dr10&zoom=16&mark=${s.ra},${s.dec}`;
  let uid = 0;

  // ------------------------------------------------------------------------------------------------ tooltip
  const TIP = $('#tip');
  function tipShow(html, x, y) {
    TIP.innerHTML = html; TIP.style.display = 'block';
    const r = TIP.getBoundingClientRect();
    let L = x + 14, T = y + 14;
    if (L + r.width > innerWidth - 8) L = x - 14 - r.width;
    if (T + r.height > innerHeight - 8) T = y - 10 - r.height;
    TIP.style.left = Math.max(8, L) + 'px'; TIP.style.top = Math.max(8, T) + 'px';
  }
  const tipHide = () => { TIP.style.display = 'none'; };
  function tipFor(e) { const t = e.target.closest && e.target.closest('[data-tip]'); if (!t) return; const r = t.getBoundingClientRect(); tipShow(t.dataset.tip, r.left - 4, r.bottom - 8); }
  document.addEventListener('mouseover', tipFor);
  document.addEventListener('focusin', tipFor);
  document.addEventListener('mouseout', e => { if (e.target.closest && e.target.closest('[data-tip]')) tipHide(); });
  document.addEventListener('focusout', tipHide);

  // ------------------------------------------------------------------------------------------------ night / airmass
  // Computed in the browser from the night settings (date, start, length, S/N target). Sun and sidereal time use
  // low-precision formulas (vs astropy for Dec 10: sun altitude within 0.01°, LST within 1 s).
  const RAD = Math.PI / 180, SITE = { lat: M.night.lat, lon: M.night.lon };
  const PHI = SITE.lat * RAD;
  const N = { x_max: 1.5, dt: 2 / 60, lst: [], sun: [] };
  let HG = [], NG = 0;
  // start: 'twi' | 'mid' | h after local midnight; len: 'mid' | 'twi' | hours; end (h, optional) overrides len.
  // Default = Dec 10 allocation: nautical twilight to 01:32 CLST (Carnegie's 04:32 UT handover, 4 min before the twilight midpoint).
  const NDEF = { date: M.night.date, start: 'twi', len: 'mid', end: M.night.t_end, snr: M.snr_target };
  const NS = (() => { try { return Object.assign({}, NDEF, JSON.parse(localStorage.getItem('mpv.night.v1') || '{}')); } catch (e) { return Object.assign({}, NDEF); } })();
  function chileOffset(y, m, d) {        // continental Chile: UTC−3 from the first Sunday of September to the first Sunday of April
    const firstSun = mo => 1 + (7 - new Date(Date.UTC(y, mo - 1, 1)).getUTCDay()) % 7;
    const v = m * 100 + d;
    return v >= 900 + firstSun(9) || v < 400 + firstSun(4) ? -3 : -4;
  }
  function sunLst(ms) {                  // [sun altitude (deg), local sidereal time (deg)] at Las Campanas
    const n = ms / 864e5 + 2440587.5 - 2451545.0;
    const L = 280.460 + 0.9856474 * n, g = (357.528 + 0.9856003 * n) * RAD;
    const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD, eps = (23.439 - 4e-7 * n) * RAD;
    const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) / RAD, dec = Math.asin(Math.sin(eps) * Math.sin(lam));
    const lst = (((280.46061837 + 360.98564736629 * n + SITE.lon) % 360) + 360) % 360;
    return [Math.asin(Math.sin(PHI) * Math.sin(dec) + Math.cos(PHI) * Math.cos(dec) * Math.cos((lst - ra) * RAD)) / RAD, lst];
  }
  function computeNight() {
    const [y, mo, d] = NS.date.split('-').map(Number);
    N.date = NS.date; N.utc_off = chileOffset(y, mo, d); N.tz = N.utc_off === -3 ? 'CLST' : 'CLT';
    N.T0 = Date.UTC(y, mo - 1, d) - N.utc_off * 3.6e6;                   // local midnight starting the night, in UTC ms
    const dt = N.dt, at = t => sunLst(N.T0 + t * 3.6e6);
    const hh = d3.range(14, 34 + dt / 2, dt), sun = hh.map(t => at(t)[0]);
    const cross = (lev, down) => {                                       // first crossing of the sun altitude through lev
      for (let i = 1; i < hh.length; i++) if (down ? sun[i - 1] >= lev && sun[i] < lev : sun[i - 1] < lev && sun[i] >= lev)
        return hh[i - 1] + dt * (sun[i - 1] - lev) / (sun[i - 1] - sun[i]);
      return down ? 18 : 30;
    };
    N.set = cross(-0.83, true); N.rise = cross(-0.83, false);
    N.tw = [cross(-12, true), cross(-12, false)]; N.mid = (N.tw[0] + N.tw[1]) / 2;
    N.t_start = NS.start === 'mid' ? N.mid : typeof NS.start === 'number' ? NS.start : N.tw[0];
    N.t_end = ok(NS.end) ? NS.end : NS.len === 'mid' ? N.mid : NS.len === 'twi' ? N.tw[1] : N.t_start + Math.max(0, +NS.len || 0);
    if (N.t_end < N.t_start) N.t_end = N.t_start;
    N.snr = Math.max(1, +NS.snr || NDEF.snr);
    const h0 = Math.floor(Math.min(N.set - 0.25, N.t_start) * 2) / 2, h1 = Math.min(h0 + 24, Math.ceil(Math.max(N.rise + 0.25, N.t_end) * 2) / 2);
    HG = d3.range(Math.round((h1 - h0) / dt) + 1).map(i => h0 + i * dt); NG = HG.length;
    const sl = HG.map(at); N.sun = sl.map(v => v[0]); N.lst = sl.map(v => v[1]);
  }
  function airmass(ra, dec) {
    const d = dec * RAD;
    return N.lst.map(l => { const sa = Math.sin(PHI) * Math.sin(d) + Math.cos(PHI) * Math.cos(d) * Math.cos((l - ra) * RAD); return sa > 0.05 ? 1 / sa : Infinity; });
  }
  function mikePlan(G, snr) {            // as emp_candidates_v2.mike_plan: exposures ≤ 1200 s, ≥ 300 s, in 50 s steps
    const A = M.mike_a, t = 1200 * (snr / A) ** 2 * 10 ** (0.4 * (G - 15));
    const n = Math.max(1, Math.ceil(t / 1200)), texp = Math.max(300, Math.ceil(t / n / 50) * 50), tot = n * texp;
    return { n, texp, snr: Math.round(A * Math.sqrt(tot / 1200) * 10 ** (-0.2 * (G - 15))), wall_h: (tot / 60 + 3 + (n - 1)) / 60 };
  }
  function obsOf(s) {                    // longest stretch at X < x_max inside the window; fits; best slot (lowest mean airmass)
    const X = airmass(s.ra, s.dec), dt = N.dt, t0 = N.t_start, t1 = N.t_end;
    let best = 0, w0 = null, w1 = null, run0 = -1;
    for (let j = 0; j <= NG; j++) {
      const o = j < NG && HG[j] >= t0 - 1e-6 && HG[j] <= t1 + 1e-6 && X[j] < N.x_max;
      if (o && run0 < 0) run0 = j;
      else if (!o && run0 >= 0) { if (j - run0 > best) { best = j - run0; w0 = HG[run0]; w1 = Math.min(HG[j - 1] + dt, t1); } run0 = -1; }
    }
    const plan = ok(s.G) ? mikePlan(s.G, N.snr) : null, wall = plan ? plan.wall_h : NaN;
    const win = best ? Math.max(0, w1 - w0) : 0, fits = ok(wall) && win >= wall;
    let slot = [null, null], sx = null;
    if (fits) {
      const n = Math.max(1, Math.ceil(wall / dt)), P = [0];
      for (let j = 0; j < NG; j++) P.push(P[j] + Math.min(X[j], 99));
      for (let j = 0; j < NG; j++) {
        if (HG[j] < w0 - 1e-6 || HG[j] + wall > w1 + 1e-6) continue;
        const mx = (P[Math.min(NG, j + n)] - P[j]) / (Math.min(NG, j + n) - j);
        if (sx == null || mx < sx) { sx = mx; slot = [HG[j], HG[j] + wall]; }
      }
    }
    const ha0 = (((N.lst[0] - s.ra + 180) % 360) + 360) % 360 - 180;     // deg; transit when HA = 0
    let tr = HG[0] - ha0 / 15 / 1.0027379;
    while (tr < N.mid - 12) tr += 23.9345; while (tr > N.mid + 12) tr -= 23.9345;
    return { fits, win: [w0, w1], win_h: win, slot, slot_X: sx, transit: tr, wall_h: wall, plan };
  }
  const nightDay = (k = 0) => { const [y, mo, d] = N.date.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, d + k)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); };
  const nightName = () => nightDay(0);
  const nightSpan = () => { const a = nightDay(0), b = nightDay(1); return a.split(' ')[0] === b.split(' ')[0] ? `${a}–${b.split(' ')[1]}` : `${a}–${b}`; };
  const T_OVR = new URLSearchParams(location.search).get('t');          // ?t=23.5 simulates the clock (h after local midnight)
  const nowH = () => T_OVR != null ? +T_OVR : (Date.now() - N.T0) / 3.6e6;
  const inNight = t => t >= HG[0] && t <= HG[NG - 1];
  const utOf = t => t - N.utc_off;
  function clock() {
    const t = nowH();
    $('#clock').innerHTML = `${N.tz} <b>${hm(t)}</b> &nbsp;UT <b>${hm(utOf(t))}</b>` + (T_OVR != null ? ' &nbsp;(simulated)' : '');
  }
  computeNight();

  // ------------------------------------------------------------------------------------------------ state + notes
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  // ---- team notes: an append-only log, one row per save; a person's latest row for a star is their note.
  // With window.NOTES_URL (notes_config.js) rows sync to a Google Sheet (notes_backend.gs); without it they stay in this browser.
  const NOTES_URL = String(window.NOTES_URL || '').trim();
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TEAM = { rows: store.get('mpv.team.v1', []), out: store.get('mpv.outbox.v1', []), since: store.get('mpv.team.since', 0), ok: null, err: null, busy: false };
  let NAME = store.get('mpv.name', '');
  let PER = new Map(), BYSTAR = new Map(), GROUP = new Map();
  const nkey = n => String(n).trim().toLowerCase();
  const rowT = r => r.ts || r.ct || 0;
  const noteId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  function persistTeam() { store.set('mpv.team.v1', TEAM.rows); store.set('mpv.outbox.v1', TEAM.out); store.set('mpv.team.since', TEAM.since); }
  function rebuildTeam() {
    PER = new Map(); BYSTAR = new Map(); GROUP = new Map();
    const pend = new Set(TEAM.out.map(r => r.cid));
    for (const r of TEAM.rows.concat(TEAM.out)) {
      const k = r.id + '|' + nkey(r.name), p = PER.get(k);
      if (!p || rowT(r) >= rowT(p)) PER.set(k, Object.assign({}, r, { pending: pend.has(r.cid) }));
    }
    for (const r of PER.values()) {
      if (!r.tier && !r.status && !r.note) continue;                   // cleared
      if (!BYSTAR.has(r.id)) BYSTAR.set(r.id, []);
      BYSTAR.get(r.id).push(r);
    }
    for (const [id, L] of BYSTAR) {
      L.sort((a, b) => rowT(b) - rowT(a));
      const tr = L.find(r => r.tier);
      GROUP.set(id, { tier: tr ? tr.tier : null, tierBy: tr ? tr.name : null, obs: L.filter(r => r.status === 'observed').map(r => r.name),
        skip: L.filter(r => r.status === 'skip').map(r => r.name), nnote: L.filter(r => r.note).length });
    }
  }
  const myNote = id => (NAME ? PER.get(id + '|' + nkey(NAME)) : null) || {};
  function saveNote(id, patch) {
    if (!NAME) return false;
    const cur = myNote(id);
    const r = Object.assign({ tier: cur.tier || '', status: cur.status || '', note: cur.note || '' }, patch, { id, name: NAME, cid: noteId(), ct: Date.now() });
    for (const k of ['tier', 'status', 'note']) r[k] = r[k] || '';
    if (NOTES_URL) TEAM.out.push(r); else TEAM.rows.push(Object.assign(r, { ts: r.ct }));
    persistTeam(); rebuildTeam(); teamChanged(); syncTeam();
    return true;
  }
  function migrateOld() {                                               // notes from the browser-only version -> this person's rows
    const old = store.get('mpv.notes.v1', null);
    if (!NAME || !old || store.get('mpv.notes.v1.migrated', false)) return;
    for (const [id, n] of Object.entries(old)) {
      const tier = n.tier || (n.status === 'priority' ? 'A' : ''), status = ['observed', 'skip'].includes(n.status) ? n.status : '';
      if (BYID.has(id) && (tier || status || n.note)) saveNote(id, { tier, status, note: n.note || '' });
    }
    store.set('mpv.notes.v1.migrated', true);
  }
  async function syncTeam() {
    if (!NOTES_URL || TEAM.busy) return;
    TEAM.busy = true;
    const n0 = TEAM.rows.length;
    try {
      while (TEAM.out.length) {
        const r = TEAM.out[0];
        const res = await fetch(NOTES_URL, { method: 'POST', body: JSON.stringify({ id: r.id, name: r.name, tier: r.tier, status: r.status, note: r.note, cid: r.cid }) });
        const j = await res.json();
        TEAM.out.shift();
        if (j.ok) TEAM.rows.push(Object.assign(r, { ts: j.ts })); else TEAM.err = `Rejected by the notes server: ${j.error}`;
        persistTeam();
      }
      const res = await fetch(`${NOTES_URL}?since=${Math.max(0, TEAM.since - 120000)}`);
      const j = await res.json();
      const have = new Set(TEAM.rows.map(r => r.cid));
      for (const r of j.rows || []) if (!have.has(r.cid)) { TEAM.rows.push(r); have.add(r.cid); }
      TEAM.since = Math.max(TEAM.since, j.now || 0);
      persistTeam(); TEAM.ok = Date.now();
      if (!/^Rejected/.test(TEAM.err || '')) TEAM.err = null;
    } catch (e) { TEAM.err = 'offline'; }
    TEAM.busy = false;
    rebuildTeam(); teamChanged(TEAM.rows.length !== n0);
  }
  function teamChanged(listToo = true) {
    if (listToo && renderStarTab.fill && S.tab !== 'learn') renderStarTab.fill();
    if (renderSide.team) renderSide.team();
  }
  function syncText() {
    if (!NOTES_URL) return 'this browser only';
    const n = TEAM.out.length;
    if (n) return `${n} unsent${TEAM.err === 'offline' ? ' · offline' : ''}`;
    if (TEAM.err) return TEAM.err === 'offline' ? 'offline' : 'error';
    return TEAM.ok ? `synced ${new Date(TEAM.ok).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}` : 'connecting…';
  }
  function whenText(t) {
    const d = new Date(t), now = new Date();
    const hmTxt = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    return d.toDateString() === now.toDateString() ? hmTxt : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${hmTxt}`;
  }
  const RANKED = STARS.slice().sort((a, b) => a.sci - b.sci);
  let DEC10 = [];
  function recompute() {                 // per-star observability + night ranks for the current settings
    computeNight();
    for (const s of STARS) s.obs = obsOf(s);
    let k = 0; for (const s of RANKED) s.d10 = s.obs.fits ? ++k : null;
    DEC10 = RANKED.filter(s => s.obs.fits);
  }
  recompute();
  const SCI_TABS = ['kiel', 'knn', 'cmd', 'toomre'];
  const S = Object.assign({ tab: 'ranked', sel: { ranked: RANKED[0].id, dec10: (DEC10[0] || RANKED[0]).id },
    lesson: 'anatomy', view: [350, 560], ctx: 'kiel', tf: ['A', 'B', 'C', '-'], collapsed: false,
    gal: { by: 'teff', mode: 'grid', range: 'blue', sel: {} } }, store.get('mpv.state.v2', {}));
  if (!SCI_TABS.includes(S.ctx)) S.ctx = 'kiel';
  S.gal = Object.assign({ by: 'teff', mode: 'grid', range: 'blue' }, S.gal); S.gal.sel = S.gal.sel || {}; S.gal.off = S.gal.off || {};
  S.q = ''; S.live = false; S.hidden = []; S.member = {};
  const saveState = () => store.set('mpv.state.v2', { tab: S.tab, sel: S.sel, lesson: S.lesson, view: S.view, ctx: S.ctx, tf: S.tf, collapsed: S.collapsed, gal: S.gal });

  function exportNotes() {
    const rows = [['dr4_source_id', 'short_id', 'sci_rank', `night_rank_${N.date}`, 'ra', 'dec', 'G', 'name', 'tier', 'status', 'note', 'updated_utc']];
    for (const s of RANKED) for (const n of BYSTAR.get(s.id) || [])
      rows.push([s.id, short(s), s.sci, s.d10 ?? '', s.ra, s.dec, s.G ?? '', n.name, n.tier || '', n.status || '', (n.note || '').replace(/\s+/g, ' '), new Date(rowT(n)).toISOString()]);
    const csv = rows.map(r => r.map(v => /[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `consensus_notes_${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a); a.click(); a.remove();
  }
  function copyText(txt, btn) {
    const done = () => { if (btn) { const o = btn.textContent; btn.textContent = 'copied'; setTimeout(() => { btn.textContent = o; }, 1200); } };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(done, () => fallback());
    else fallback();
    function fallback() { const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = txt; document.body.append(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ } t.remove(); }
  }

  // ------------------------------------------------------------------------------------------------ alerts
  const RELN = {
    'XP S/N (DR4)': 'XP signal-to-noise', 'C* (BP/RP excess, DR4 fit)': 'Carbon-star test', RUWE: 'Astrometry (RUWE)',
    ipd_frac_multi_peak: 'Double image (IPD)', 'contaminant (stage 0)': 'Hot star / contaminant',
    'DR4 DSC P(QSO)': 'Quasar probability', 'E(B−V) SFD': 'Reddening E(B−V)', 'stars like this (<−3)': 'Similar stars below −3',
    'neighbors < 5″': 'Crowding (within 5″)', 'other catalogs': 'Other catalogs', 'CaHK DR4 (5th vote)': 'CaHK photometry',
    'CMD vs model log g': 'CMD vs log g',
  };
  const RELT = {
    'XP S/N (DR4)': 'Mean signal-to-noise of the DR4 XP spectrum. Below about 50 the blue end is noisy.',
    'C* (BP/RP excess, DR4 fit)': 'Carbon stars show an unusual BP/RP flux excess for their color. A flag means a likely carbon star, which can mimic a metal-poor one.',
    RUWE: 'Renormalized unit weight error of the astrometric fit. Above 1.4 suggests an unresolved binary.',
    ipd_frac_multi_peak: 'Fraction of Gaia scans that saw a double-peaked image: a close companion.',
    'contaminant (stage 0)': 'Stage 0 hot-star probability. Hot stars have weak metal lines and can look metal-poor.',
    'DR4 DSC P(QSO)': 'Gaia DSC probability that the source is a quasar.',
    'E(B−V) SFD': 'SFD dust reddening. Dust tilts the spectrum, and an error in it shifts the inferred [Fe/H]. Amber above 0.15, red above 0.4.',
    'stars like this (<−3)': 'Fraction of the 30 most similar labeled stars that have [Fe/H] < −3.',
    'neighbors < 5″': 'Gaia sources within 5″. A bright neighbor can contaminate the XP spectrum and the slit.',
    'other catalogs': 'How many other XP catalogs (AllTheStars, v2, H25, Andrae, SHBoost) put the star below −3. Red: at least one puts it above −2.',
    'CaHK DR4 (5th vote)': 'Narrow-band CaHK metallicity from the DR4 XP spectrum. "Agrees" means it is also below −3.',
    'CMD vs model log g': 'Absolute magnitude from the distance, compared with the one implied by the model log g. A large mismatch means a wrong log g or distance.',
  };
  const simbadFlag = s => !!s.simbad && (s.simbad.nref >= 2 || !['Pe*', '*', 'PM*'].includes(s.simbad.otype));
  function alertsOf(s) {
    const a = [];
    for (const r of s.rel) if (r.st === 'bad' || r.st === 'warn') a.push({ st: r.st, k: RELN[r.k] || r.k, v: r.v, tip: RELT[r.k] });
    if (s.survey_feh && s.survey_feh.length) a.push({ st: 'warn', k: 'Survey [Fe/H]', v: s.survey_feh.map(d => `${d.src} ${sgn(d.v)}`).join(', '), tip: 'A survey or medium-resolution spectrum exists; values are listed in the metallicity estimates panel. APOGEE, LAMOST and GALAH grids stop near −2.5, so a value there is a floor, not a measurement.' });
    if (s.gemini) a.push({ st: 'warn', k: 'Group follow-up', v: s.gemini.observed ? `${s.gemini.where || 'Gemini'}${s.gemini.date ? ', ' + s.gemini.date : ''}` : `listed for ${s.gemini.status}`, tip: 'In VMP-cat the group has observed this star at Gemini (medium resolution) or listed it for a Gemini program (pw2025A = poor-weather 2025A list). Ask Guilherme for the spectrum before using MIKE time on it.' });
    if (simbadFlag(s)) a.push({ st: 'warn', k: 'In SIMBAD', v: `${s.simbad.nref} refs`, tip: `${s.simbad.id} (${s.simbad.otype}). Check the literature before observing.` });
    return a.sort((p, q) => (p.st === 'bad' ? 0 : 1) - (q.st === 'bad' ? 0 : 1));
  }
  const levelOf = a => a.some(x => x.st === 'bad') ? 'bad' : a.length ? 'warn' : 'good';
  const ALERTS = new Map(STARS.map(s => [s.id, alertsOf(s)]));
  const noObsText = s => N.t_end <= N.t_start ? 'The observing window is empty.' : s.obs.win_h > 0 ? `Needs ${num(s.obs.wall_h, 1)} h at airmass < ${N.x_max}; the longest window is ${num(s.obs.win_h, 1)} h.` : `Never below airmass ${N.x_max} between ${hm(N.t_start)} and ${hm(N.t_end)}.`;

  // ------------------------------------------------------------------------------------------------ spectrum chart
  const BANDS_STAR = [[385, 405, 'Ca II H&K'], [425, 435, 'CH G band'], [481, 491, 'Hβ'], [500, 550, 'normalization', 2]];
  const PRESETS = [['Blue end', [350, 560]], ['H&K', [376, 412]], ['G band', [416, 444]], ['Hβ', [470, 502]], ['Full', FULL.slice()]];

  class SpecChart {
    constructor(el, o) {
      this.el = el; this.o = Object.assign({ h: 300, rh: 84, def: [350, 560], ylab: 'Flux / median 500–550 nm' }, o);
      this.view = (this.o.view || this.o.def).slice();
      this.series = []; this.resid = null; this.bands = [];
      this.cid = 'clip' + (++uid);
      this.top = d3.select(el).append('svg');
      this.bot = d3.select(el).append('svg');
      this.ro = new ResizeObserver(() => { if (this.el.clientWidth !== this.W) this.layout(); });
      this.ro.observe(el);
    }
    set(d) { this.series = d.series; this.resid = d.resid || null; this.bands = d.bands || []; this.layout(); }
    layout() { this.W = this.el.clientWidth; if (!this.W) return; this.drawOverview(); this.draw(); }
    setView(v, fromBrush) {
      let [a, b] = v; const span = FULL[1] - FULL[0];
      let w = Math.min(Math.max(b - a, 8), span);
      const c = (a + b) / 2; a = c - w / 2; b = c + w / 2;
      if (a < FULL[0]) { b += FULL[0] - a; a = FULL[0]; }
      if (b > FULL[1]) { a -= b - FULL[1]; b = FULL[1]; }
      this.view = [a, b];
      this.draw();
      if (!fromBrush) this.syncBrush();
      if (this.o.onView) this.o.onView(this.view);
    }
    draw() {
      const W = this.W, m = { l: 50, r: 132, t: 20 }, hM = this.o.h, hR = this.resid ? this.o.rh : 0, gap = 12, xb = 34;
      const xl = d3.scaleLinear().domain(this.view).range([m.l, W - m.r]);
      const blabs = [], ends = [-1e9, -1e9];
      for (const bd of this.bands) {
        const [a, b, lab] = bd;
        if (!lab || b < this.view[0] || a > this.view[1]) continue;
        const cx = (Math.max(xl(a), m.l) + Math.min(xl(b), W - m.r)) / 2, hw = lab.length * 3.1 + 3;
        const row = cx - hw > ends[0] ? 0 : cx - hw > ends[1] ? 1 : -1;
        if (row < 0) continue;
        ends[row] = cx + hw; blabs.push({ cx, lab, row });
      }
      if (blabs.some(l => l.row === 1)) m.t = 34;
      const H = m.t + hM + (hR ? gap + hR : 0) + xb;
      const svg = this.top.attr('width', W).attr('height', H);
      svg.selectAll('*').remove();
      const x = d3.scaleLinear().domain(this.view).range([m.l, W - m.r]);
      this.x = x;
      const vis = this.series.filter(s => !s.hidden);
      const i0 = Math.max(0, Math.floor(this.view[0] - LAM[0])), i1 = Math.min(NL - 1, Math.ceil(this.view[1] - LAM[0]));
      let lo = Infinity, hi = -Infinity;
      for (const s of vis) for (let i = i0; i <= i1; i++) {
        const f = s.f[i]; if (f == null) continue;
        const e = s.band && s.e ? (s.e[i] || 0) : 0;
        lo = Math.min(lo, f - e); hi = Math.max(hi, f + e);
      }
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      const pd = Math.max((hi - lo) * 0.06, 0.01);
      const y = d3.scaleLinear().domain([lo - pd, hi + pd * 1.8]).range([m.t + hM, m.t]);
      const defs = svg.append('defs');
      defs.append('clipPath').attr('id', this.cid).append('rect').attr('x', m.l).attr('y', 0).attr('width', W - m.l - m.r).attr('height', H);
      const clip = `url(#${this.cid})`;
      const yBot = m.t + hM + (hR ? gap + hR : 0);
      const gb = svg.append('g').attr('clip-path', clip);
      for (const [a, b, , lvl] of this.bands) {
        if (b < this.view[0] || a > this.view[1]) continue;
        gb.append('rect').attr('x', x(a)).attr('width', Math.max(0, x(b) - x(a))).attr('y', m.t).attr('height', yBot - m.t)
          .attr('fill', lvl === 2 ? css('--band2') : css('--band'));
      }
      for (const l of blabs) svg.append('text').attr('x', l.cx).attr('y', m.t - 6 - 13 * l.row).attr('text-anchor', 'middle').style('fill', css('--ink3')).text(l.lab);
      for (const t of y.ticks(5)) {
        svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', css('--grid'));
        svg.append('text').attr('x', m.l - 8).attr('y', y(t) + 4).attr('text-anchor', 'end').text(num(t, 1));
      }
      svg.append('text').attr('transform', `translate(13,${m.t + hM / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(this.o.ylab);
      const g = svg.append('g').attr('clip-path', clip);
      const line = d3.line().defined(v => v != null).x((v, i) => x(LAM[i])).y(v => y(v));
      for (const s of vis) {
        if (s.band && s.e) {
          const ar = d3.area().defined((v, i) => v != null && s.e[i] != null).x((v, i) => x(LAM[i]))
            .y0((v, i) => y(v - s.e[i])).y1((v, i) => y(v + s.e[i]));
          g.append('path').attr('d', ar(s.f)).attr('fill', css('--sigma'));
        }
        g.append('path').attr('d', line(s.f)).attr('fill', 'none').attr('stroke', s.color).attr('stroke-width', s.w || 1.6)
          .attr('stroke-linejoin', 'round').attr('stroke-opacity', s.op || 1).attr('stroke-dasharray', s.dash || null);
      }
      const labs = [];
      for (const s of vis) {
        if (!s.label) continue;
        let j = i1; while (j >= i0 && s.f[j] == null) j--;
        if (j < i0) continue;
        labs.push({ s, y0: y(s.f[j]), y: y(s.f[j]) });
      }
      labs.sort((a, b) => a.y - b.y);
      for (let k = 1; k < labs.length; k++) labs[k].y = Math.max(labs[k].y, labs[k - 1].y + 13);
      const over = labs.length ? labs[labs.length - 1].y - (m.t + hM) : 0;
      if (over > 0) for (const l of labs) l.y -= over;
      for (let k = 0; k < labs.length; k++) if (labs[k].y < m.t) labs[k].y = m.t + k * 13;
      for (const l of labs) {
        const xe = W - m.r;
        svg.append('path').attr('d', `M${xe + 2},${l.y0}L${xe + 8},${l.y}L${xe + 16},${l.y}`).attr('fill', 'none')
          .attr('stroke', l.s.color).attr('stroke-width', Math.min(l.s.w || 1.6, 2)).attr('stroke-opacity', l.s.op || 1);
        svg.append('text').attr('x', xe + 20).attr('y', l.y + 4).style('fill', l.s.strong ? css('--ink') : css('--ink2')).text(l.s.label);
      }
      let yr = null;
      if (hR) {
        const t0 = m.t + hM + gap;
        let dom = this.resid.domain;
        if (!dom) {
          let mx = 0;
          for (const r of this.resid.series) for (let i = i0; i <= i1; i++) if (r.f[i] != null) mx = Math.max(mx, Math.abs(r.f[i]));
          mx = Math.max(mx * 1.15, this.resid.min || 0.05); dom = [-mx, mx];
        }
        yr = d3.scaleLinear().domain(dom).range([t0 + hR, t0]);
        if (this.resid.band) svg.append('rect').attr('x', m.l).attr('width', W - m.l - m.r).attr('y', yr(this.resid.band))
          .attr('height', yr(-this.resid.band) - yr(this.resid.band)).attr('fill', css('--band'));
        svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', yr(0)).attr('y2', yr(0)).attr('stroke', css('--axis'));
        const rt = this.resid.ticks || yr.ticks(3);
        for (const t of rt) svg.append('text').attr('x', m.l - 8).attr('y', yr(t) + 4).attr('text-anchor', 'end').text(num(t, Math.abs(t) < 1 && t !== 0 ? 2 : 0));
        svg.append('text').attr('transform', `translate(13,${t0 + hR / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(this.resid.label);
        const gr = svg.append('g').attr('clip-path', clip);
        const lr = d3.line().defined(v => v != null).x((v, i) => x(LAM[i])).y(v => yr(Math.max(dom[0], Math.min(dom[1], v))));
        for (const r of this.resid.series) gr.append('path').attr('d', lr(r.f)).attr('fill', 'none').attr('stroke', r.color).attr('stroke-width', r.w || 1.4);
        const rl = [];
        for (const r of this.resid.series) if (r.label) {
          let j = i1; while (j >= i0 && r.f[j] == null) j--;
          if (j >= i0) rl.push({ r, y: yr(Math.max(dom[0], Math.min(dom[1], r.f[j]))) });
        }
        rl.sort((a, b) => a.y - b.y);
        for (let k = 1; k < rl.length; k++) rl[k].y = Math.max(rl[k].y, rl[k - 1].y + 13);
        for (const l of rl) {
          svg.append('path').attr('d', `M${W - m.r + 4},${l.y}L${W - m.r + 16},${l.y}`).attr('stroke', l.r.color).attr('stroke-width', 1.4);
          svg.append('text').attr('x', W - m.r + 20).attr('y', l.y + 4).text(l.r.label);
        }
      }
      const ax = svg.append('g').attr('transform', `translate(0,${yBot})`).call(d3.axisBottom(x).ticks(Math.max(4, Math.round((W - m.l - m.r) / 80))).tickSize(4).tickPadding(4));
      ax.select('.domain').attr('stroke', css('--axis'));
      ax.selectAll('line').attr('stroke', css('--axis'));
      ax.selectAll('text').style('fill', css('--ink2')).style('font-size', '11px');
      svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', yBot + 30).attr('text-anchor', 'middle').text('Wavelength (nm)');
      const vl = svg.append('line').attr('class', 'xh').attr('y1', m.t).attr('y2', yBot).style('display', 'none');
      const zs = svg.append('rect').attr('class', 'zsel').attr('y', m.t).attr('height', yBot - m.t).style('display', 'none');
      const ov = svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', yBot - m.t)
        .attr('fill', 'transparent').style('cursor', 'crosshair');
      let drag = null;
      ov.on('pointerdown', e => { drag = { x0: d3.pointer(e)[0] }; ov.node().setPointerCapture(e.pointerId); });
      ov.on('pointermove', e => {
        const [px] = d3.pointer(e);
        if (drag && Math.abs(px - drag.x0) > 3) {
          zs.style('display', null).attr('x', Math.min(px, drag.x0)).attr('width', Math.abs(px - drag.x0));
          vl.style('display', 'none'); tipHide(); return;
        }
        this.hover(px, e, vl, vis);
      });
      ov.on('pointerup', e => {
        if (!drag) return;
        const px = d3.pointer(e)[0], a = Math.min(px, drag.x0), b = Math.max(px, drag.x0);
        drag = null; zs.style('display', 'none');
        if (b - a > 8) { tipHide(); this.setView([x.invert(a), x.invert(b)]); }
      });
      ov.on('pointerleave', () => { if (!drag) { vl.style('display', 'none'); tipHide(); } });
      ov.on('dblclick', () => this.setView(this.o.def));
      ov.on('wheel', e => {
        e.preventDefault();
        const c = x.invert(d3.pointer(e)[0]), f = e.deltaY > 0 ? 1.18 : 1 / 1.18;
        this.setView([c - (c - this.view[0]) * f, c + (this.view[1] - c) * f]);
      }, { passive: false });
    }
    hover(px, e, vl, vis) {
      const lam = Math.round(this.x.invert(px)), i = lam - LAM[0];
      if (i < 0 || i >= NL) return;
      vl.attr('x1', this.x(lam)).attr('x2', this.x(lam)).style('display', null);
      let rows = '';
      const list = vis.slice().reverse().filter(s => s.f[i] != null && !s.noTip);
      const many = list.length > 12;
      for (const s of many ? list.filter(s => s.strong) : list)
        rows += `<i style="--c:${s.color}"></i><span>${s.tip || s.label || ''}</span><span>${num(s.f[i], 3)}${s.band && s.e && s.e[i] != null ? ' ± ' + num(s.e[i], 3) : ''}</span>`;
      if (this.resid) for (const r of this.resid.series) if (r.f[i] != null)
        rows += `<i style="--c:${r.color}"></i><span>${r.tip || r.label}</span><span>${num(r.f[i], this.resid.dp ?? 1)}</span>`;
      tipShow(`<div class="tt-h">${lam} nm</div><div class="tt">${rows}</div>`, e.clientX, e.clientY);
    }
    drawOverview() {
      const W = this.W, m = { l: 50, r: 132 }, hh = 30;
      const svg = this.bot.attr('width', W).attr('height', hh + 20);
      svg.selectAll('*').remove();
      const x = d3.scaleLinear().domain(FULL).range([m.l, W - m.r]);
      this.xo = x;
      const p = this.series.find(s => s.primary) || this.series[this.series.length - 1];
      for (const [a, b, , lvl] of this.bands) svg.append('rect').attr('x', x(a)).attr('width', x(b) - x(a)).attr('y', 0).attr('height', hh).attr('fill', lvl === 2 ? css('--band2') : css('--band'));
      if (p) {
        const vals = p.f.filter(v => v != null);
        const y = d3.scaleLinear().domain(d3.extent(vals)).range([hh - 3, 3]);
        svg.append('path').attr('d', d3.line().defined(v => v != null).x((v, i) => x(LAM[i])).y(v => y(v))(p.f))
          .attr('fill', 'none').attr('stroke', css('--ink3')).attr('stroke-width', 1);
      }
      svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', hh).attr('y2', hh).attr('stroke', css('--axis'));
      const ax = svg.append('g').attr('transform', `translate(0,${hh})`).call(d3.axisBottom(x).ticks(8).tickSize(3).tickPadding(3));
      ax.select('.domain').remove();
      ax.selectAll('line').attr('stroke', css('--axis'));
      ax.selectAll('text').style('fill', css('--ink3')).style('font-size', '10px');
      this.brush = d3.brushX().extent([[m.l, 0], [W - m.r, hh]]).handleSize(8)
        .on('brush end', ev => {
          if (!ev.sourceEvent) return;
          if (!ev.selection) { this.syncBrush(); return; }
          this.setView(ev.selection.map(x.invert), true);
        });
      this.bg = svg.append('g').attr('class', 'brush').call(this.brush);
      this.syncBrush();
    }
    syncBrush() { if (this.bg) this.bg.call(this.brush.move, this.view.map(this.xo)); }
  }

  // ------------------------------------------------------------------------------------------------ small charts
  function frame(el, H, m) {
    const W = el.clientWidth || 300;
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).style('position', 'relative').style('display', 'block');
    return { svg, W, H, m };
  }
  function axes(svg, x, y, W, H, m, o = {}) {
    for (const t of y.ticks(o.ny || 4)) {
      svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', css('--grid'));
      svg.append('text').attr('x', m.l - 6).attr('y', y(t) + 4).attr('text-anchor', 'end').text(o.fy ? o.fy(t) : num(t, o.dy ?? 1));
    }
    const ax = svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(o.nx || 5).tickSize(3).tickPadding(3).tickFormat(o.fx || (t => num(t, o.dx ?? 0))));
    ax.select('.domain').attr('stroke', css('--axis'));
    ax.selectAll('line').attr('stroke', css('--axis'));
    ax.selectAll('text').style('fill', css('--ink2')).style('font-size', '11px');
    if (o.xl) svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 2).attr('text-anchor', 'middle').text(o.xl);
    if (o.yl) svg.append('text').attr('transform', `translate(10,${(m.t + H - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(o.yl);
  }
  function starMark(svg, X, Y, size = 150, fill = css('--ink')) {
    svg.append('path').attr('d', d3.symbol(d3.symbolStar, size)()).attr('transform', `translate(${X},${Y})`)
      .attr('fill', fill).attr('stroke', css('--bg')).attr('stroke-width', 2).attr('paint-order', 'stroke');
  }
  function canvasLayer(el, W, H) {
    const c = h('canvas', { style: `position:absolute;left:0;top:0;width:${W}px;height:${H}px` });
    const r = devicePixelRatio || 1; c.width = W * r; c.height = H * r;
    const ctx = c.getContext('2d'); ctx.scale(r, r);
    el.style.position = 'relative'; el.prepend(c);
    return ctx;
  }
  function inLegend(svg, x, y, items) {        // items: [draw(g), label]
    const g = svg.append('g').attr('transform', `translate(${x},${y})`);
    let dx = 0;
    for (const [draw, lab] of items) {
      const gi = g.append('g').attr('transform', `translate(${dx},0)`);
      draw(gi); gi.append('text').attr('x', 10).attr('y', 4).text(lab);
      dx += 18 + lab.length * 6.1;
    }
    return g;
  }

  function drawAirmass(el, s, H0) {
    el.innerHTML = '';
    const m = { l: 34, r: 44, t: 12, b: 30 };
    const { svg, W, H } = frame(el, H0 || 220, m);
    const x = d3.scaleLinear().domain([HG[0], HG[NG - 1]]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([3, 1]).range([H - m.b, m.t]);
    const X = airmass(s.ra, s.dec);
    const pl = css('--plane');
    svg.append('rect').attr('x', x(HG[0])).attr('width', x(N.t_start) - x(HG[0])).attr('y', m.t).attr('height', H - m.b - m.t).attr('fill', pl);
    svg.append('rect').attr('x', x(N.t_end)).attr('width', x(HG[NG - 1]) - x(N.t_end)).attr('y', m.t).attr('height', H - m.b - m.t).attr('fill', pl);
    if (s.obs.fits) svg.append('rect').attr('x', x(s.obs.slot[0])).attr('width', x(s.obs.slot[1]) - x(s.obs.slot[0])).attr('y', m.t).attr('height', H - m.b - m.t).attr('fill', css('--win'));
    axes(svg, x, y, W, H, m, { ny: 4, fy: t => t.toFixed(1), nx: 6, fx: t => pad(Math.round(t) % 24), xl: `Local time (${N.tz}), night of ${nightSpan()}` });
    svg.append('line').attr('x1', W - m.r).attr('x2', W - m.r).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', css('--axis'));
    for (const ev of [20, 30, 40, 60, 90]) {             // right axis: elevation, X = 1 / sin(el) (as airmass())
      const yy = y(1 / Math.sin(ev * RAD));
      svg.append('line').attr('x1', W - m.r).attr('x2', W - m.r + 3).attr('y1', yy).attr('y2', yy).attr('stroke', css('--axis'));
      svg.append('text').attr('x', W - m.r + 6).attr('y', yy + 4).text(`${ev}°`);
    }
    svg.append('text').attr('transform', `translate(${W - 6},${(m.t + H - m.b) / 2}) rotate(90)`).attr('text-anchor', 'middle').text('Elevation');
    for (const tw of N.tw) svg.append('line').attr('x1', x(tw)).attr('x2', x(tw)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', css('--axis')).attr('stroke-dasharray', '1 3');
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(N.x_max)).attr('y2', y(N.x_max)).attr('stroke', s.obs.fits ? css('--axis') : css('--bad')).attr('stroke-dasharray', s.obs.fits ? null : '4 3');
    const pts = HG.map((t, i) => [t, X[i]]);
    const ln = d3.line().defined(p => p[1] < 3.05).x(p => x(p[0])).y(p => y(Math.min(p[1], 3.05)));
    svg.append('path').attr('d', ln(pts)).attr('fill', 'none').attr('stroke', css('--ink3')).attr('stroke-width', 1.2);
    const lg = d3.line().defined(p => p[1] < N.x_max && p[0] >= N.t_start && p[0] <= N.t_end).x(p => x(p[0])).y(p => y(p[1]));
    svg.append('path').attr('d', lg(pts)).attr('fill', 'none').attr('stroke', css('--ink')).attr('stroke-width', 2.2);
    if (s.obs.fits) svg.append('rect').attr('x', x(s.obs.slot[0])).attr('width', x(s.obs.slot[1]) - x(s.obs.slot[0])).attr('y', H - m.b - 4).attr('height', 4).attr('fill', css('--slot'));
    const t = nowH();
    if (inNight(t)) {
      svg.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', css('--now')).attr('stroke-width', 1.5);
      svg.append('text').attr('x', x(t) + 4).attr('y', m.t + 10).style('fill', css('--now')).text('now');
    }
    svg.append('text').attr('x', W - m.r - 4).attr('y', y(N.x_max) - 5).attr('text-anchor', 'end').style('fill', s.obs.fits ? css('--ink3') : css('--bad')).text(`airmass ${N.x_max}`);
    const vl = svg.append('line').attr('class', 'xh').attr('y1', m.t).attr('y2', H - m.b).attr('stroke', css('--ink3')).style('display', 'none');
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.b - m.t).attr('fill', 'transparent')
      .on('pointermove', e => {
        const tt = x.invert(d3.pointer(e)[0]); const i = Math.max(0, Math.min(NG - 1, Math.round((tt - HG[0]) / N.dt)));
        vl.attr('x1', x(HG[i])).attr('x2', x(HG[i])).style('display', null);
        const xa = X[i], alt = isFinite(xa) ? Math.asin(1 / xa) * 180 / Math.PI : NaN;
        const inA = HG[i] >= N.t_start && HG[i] <= N.t_end;
        tipShow(`<div class="tt-h">${N.tz} ${hm(HG[i])} · UT ${hm(utOf(HG[i]))}</div>${isFinite(xa) ? `Airmass <b>${xa.toFixed(2)}</b> · elevation ${alt.toFixed(0)}°` : 'below 3° elevation'}${inA ? '' : '<br><span style="color:var(--ink3)">outside the observing window</span>'}`, e.clientX, e.clientY);
      })
      .on('pointerleave', () => { vl.style('display', 'none'); tipHide(); });
  }

  function microTimeline(s) {
    const W = 132, H = 10;
    const x = d3.scaleLinear().domain([N.t_start, N.t_end]).range([1, W - 1]).clamp(true);
    const svg = d3.create('svg').attr('width', W).attr('height', H).attr('class', 'mt');
    svg.append('line').attr('x1', 1).attr('x2', W - 1).attr('y1', H / 2).attr('y2', H / 2).attr('stroke', css('--grid')).attr('stroke-width', 2);
    const o = s.obs;
    if (o.win[0] != null) svg.append('rect').attr('x', x(o.win[0])).attr('width', Math.max(1, x(o.win[1]) - x(o.win[0]))).attr('y', H / 2 - 3).attr('height', 6).attr('rx', 1).attr('fill', css('--win'));
    if (o.fits) svg.append('rect').attr('x', x(o.slot[0])).attr('width', Math.max(2, x(o.slot[1]) - x(o.slot[0]))).attr('y', H / 2 - 3).attr('height', 6).attr('rx', 1).attr('fill', css('--slot'));
    const t = nowH();
    if (t >= N.t_start && t <= N.t_end) svg.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', 0).attr('y2', H).attr('stroke', css('--now')).attr('stroke-width', 1.5);
    return svg.node();
  }

  // metallicity estimates: probability ladder (Stage 1, TabICL) + one row per estimate, on a shared [Fe/H] axis
  const MODEL_VAR = { 'Stage 1': '--m1', 'Stage 2 stack': '--m1', 'Stage 2 base': '--m1', TabICL: '--m2', 'Carbon NN': '--m3', 'CaHK DR4': '--m4' };
  const EST_NAME = { 'Stage 2 stack': 'Stage 2 (stacked)', 'Stage 2 base': 'Stage 2 (base)', 'Carbon NN': 'Carbon network', 'Limberg (VMP-cat)': 'Limberg (VMP-cat)' };
  function drawEst(el, s) {
    el.innerHTML = '';
    const P = s.P;
    const lad = [{ k: 'Stage 1', v: '--m1', thr: P.thr, p: P.s1 }, { k: 'TabICL', v: '--m2', thr: P.tfm_thr, p: P.tfm }];
    const rows = [{ head: 'Our models' }, ...s.est.filter(e => e.grp === 'ours')];
    const oth = s.est.filter(e => e.grp === 'other' && !(e.k === 'Beatriz Ca-K' && s.gemini && ok(s.gemini.feh_cak)));   // shown under Group follow-up
    const shown = oth.filter(e => ok(e.v) || (e.note && e.k !== 'Limberg (VMP-cat)'));
    rows.push({ head: 'Other catalogs' }, ...shown);
    const miss = oth.filter(e => !shown.includes(e)).map(e => e.k.replace(' (VMP-cat)', ''));
    if (miss.length) rows.push({ miss: 'Not in ' + miss.join(', ') });
    if (s.survey_feh && s.survey_feh.length) {
      rows.push({ head: 'Surveys', tip: 'Survey or medium-resolution spectra of this star (hover a name for where it comes from). APOGEE, LAMOST and GALAH grids stop near [Fe/H] −2.5 (dashed line), so their values there are floors, not measurements; MINESweeper (BOSS, SEGUE), H3, S5 and medium-resolution follow-up go lower.' });
      for (const d of s.survey_feh) rows.push({ k: d.src, v: d.v, grp: 'survey', via: d.via });
    }
    const gm = s.gemini;
    if (gm) {
      rows.push({ head: 'Group follow-up', tip: 'From VMP-cat (Guilherme Limberg’s group master catalog). Medium-resolution Gemini GMOS spectra; Ca II K [Fe/H] by Beatriz when measured.' });
      rows.push({ text: (gm.observed ? `Observed at ${gm.where || 'Gemini'}` + (gm.date ? ` on ${gm.date}` : '') : `Listed for ${gm.status || 'a Gemini program'}, no spectrum yet`), strong: true });
      const det = [gm.prog, gm.mode ? gm.mode.replace(/_/g, ' ') + ' mode' : null, gm.file, gm.comment].filter(Boolean).join(' · ');
      if (det) rows.push({ text: det });
      if (ok(gm.feh_cak)) rows.push({ k: 'Ca II K (Gemini)', v: gm.feh_cak, grp: 'group', via: 'Ca II K index [Fe/H] from the Gemini spectrum (Beatriz, in VMP-cat)' });
    }
    const rh = 23, lh = 26, m = { l: 118, r: 42, t: 22, b: 36 }, XR = -1;
    const yL = m.t + 18, yR = yL + lad.length * lh + 22;
    const H = yR + rows.length * rh + m.b + 6;
    const { svg, W } = frame(el, H, m);
    const x = d3.scaleLinear().domain([-5, XR]).range([m.l, W - m.r]);
    // class regions
    for (const [a, b, lab] of [[-5, -4, 'UMP'], [-4, -3, 'EMP'], [-3, -2, 'VMP']])
      svg.append('text').attr('x', (x(a) + x(b)) / 2).attr('y', 11).attr('text-anchor', 'middle').style('fill', css('--ink3')).style('font-size', '10.5px').style('letter-spacing', '.04em').text(lab);
    for (const r of s.refs || []) if (ok(r.feh)) {          // reference spectra, same colors as in the spectrum panel
      const X = x(Math.max(-4.95, r.feh));
      svg.append('path').attr('d', `M${X - 5},${m.t - 9}L${X + 5},${m.t - 9}L${X},${m.t - 2}Z`).attr('fill', REF_C(r.rung))
        .attr('data-tip', `Reference spectrum: ${r.name}, [Fe/H] ${num(r.feh)}`);
    }
    for (const t of [-4.5, -4, -3.5, -3, -2.5, -2, -1.5]) svg.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t - 4).attr('y2', H - m.b)
      .attr('stroke', t === -3 || t === -4 || t === -2 ? css('--axis') : css('--grid'));
    const iS = rows.findIndex(r => r.head === 'Surveys');
    if (iS >= 0 && s.survey_feh.some(d => /APOGEE|LAMOST|GALAH/.test(d.src))) {
      const ya = yR + iS * rh + 4, yb = yR + (iS + 1 + s.survey_feh.length) * rh;
      svg.append('line').attr('x1', x(-2.5)).attr('x2', x(-2.5)).attr('y1', ya).attr('y2', yb).attr('stroke', css('--ink3')).attr('stroke-dasharray', '3 3');
      svg.append('text').attr('x', x(-2.5) + 4).attr('y', ya + 10).style('fill', css('--ink3')).style('font-size', '10px').text('grid floor');
    }
    const ax = svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues([-5, -4, -3, -2, -1]).tickSize(3).tickFormat(t => num(t, 0)));
    ax.select('.domain').attr('stroke', css('--axis')); ax.selectAll('line').attr('stroke', css('--axis')); ax.selectAll('text').style('fill', css('--ink2'));
    svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 3).attr('text-anchor', 'middle').text('[Fe/H]');
    // ladder
    svg.append('text').attr('x', 0).attr('y', yL - 6).style('fill', css('--ink')).style('font-weight', 600).style('font-size', '12px').text('P([Fe/H] < x), %');
    const q = d3.interpolateLab(css('--q0'), css('--q1'));
    lad.forEach((L, k) => {
      const yy = yL + k * lh;
      svg.append('circle').attr('cx', 12).attr('cy', yy + lh / 2 - 1).attr('r', 4).attr('fill', css(L.v));
      svg.append('text').attr('x', 22).attr('y', yy + lh / 2 + 3).style('fill', css('--ink')).text(L.k);
      L.thr.forEach((t, i) => {
        const p = L.p[i]; if (!ok(p)) return;
        const x0 = x(t - 0.25) + 1.5, w = x(t + 0.25) - x(t - 0.25) - 3, c = q(p);
        const g = svg.append('g').attr('data-tip', `${L.k}: P([Fe/H] < ${num(t, 1)}) = ${pct(p)}`);
        g.append('rect').attr('x', x0).attr('y', yy + 2).attr('width', w).attr('height', lh - 5).attr('rx', 3).attr('fill', c);
        g.append('text').attr('x', x0 + w / 2).attr('y', yy + lh / 2 + 2.5).attr('text-anchor', 'middle')
          .style('fill', d3.lab(c).l > 62 ? '#191919' : '#ffffff').style('font-size', '11px').style('font-weight', 600).text(Math.round(p * 100));
      });
    });
    // estimate rows
    rows.forEach((r, k) => {
      const yy = yR + k * rh + rh / 2;
      if (r.miss) { svg.append('text').attr('x', 12).attr('y', yy + 4).style('fill', css('--ink3')).text(r.miss); return; }
      if (r.text) { svg.append('text').attr('x', 12).attr('y', yy + 4).style('fill', r.strong ? css('--ink') : css('--ink2')).text(r.text); return; }
      if (r.head) { const t = svg.append('text').attr('x', 0).attr('y', yy + 5).style('fill', css('--ink')).style('font-weight', 600).style('font-size', '12px').text(r.head); if (r.tip) t.attr('data-tip', r.tip).style('cursor', 'help'); return; }
      const ours = r.grp === 'ours', col = ours ? css(MODEL_VAR[r.k] || '--ink2') : r.grp === 'group' ? css('--ink') : css('--ink3');
      if (r.grp === 'survey' || r.grp === 'group') {        // measured from a spectrum: square marker
        const tl = svg.append('text').attr('x', 12).attr('y', yy + 4).style('fill', css('--ink2')).text(r.k);
        if (r.via) tl.attr('data-tip', r.via).style('cursor', 'help');
        if (ok(r.v)) {
          const X = x(Math.max(-4.95, Math.min(XR - 0.05, r.v)));
          svg.append('rect').attr('x', X - 4.5).attr('y', yy - 4.5).attr('width', 9).attr('height', 9).attr('fill', r.grp === 'group' ? col : css('--bg')).attr('stroke', col).attr('stroke-width', 1.8);
          svg.append('text').attr('x', W - 2).attr('y', yy + 4).attr('text-anchor', 'end').style('fill', css('--ink')).style('font-weight', r.grp === 'group' ? 600 : 400).text(num(r.v));
        }
        return;
      }
      svg.append('text').attr('x', 12).attr('y', yy + 4).style('fill', ours ? css('--ink') : css('--ink2')).text(EST_NAME[r.k] || r.k);
      if (ok(r.v)) {
        if (ok(r.lo) && ok(r.hi)) svg.append('line').attr('x1', x(Math.max(-5, r.lo))).attr('x2', x(Math.min(XR, r.hi))).attr('y1', yy).attr('y2', yy).attr('stroke', col).attr('stroke-width', 2.2).attr('stroke-linecap', 'round').attr('stroke-opacity', .45);
        svg.append('circle').attr('cx', x(Math.max(-4.95, Math.min(XR - 0.05, r.v)))).attr('cy', yy).attr('r', ours ? 5 : 4).attr('fill', col).attr('stroke', css('--bg')).attr('stroke-width', 2).attr('paint-order', 'stroke');
        svg.append('text').attr('x', W - 2).attr('y', yy + 4).attr('text-anchor', 'end').style('fill', css('--ink')).style('font-weight', ours ? 600 : 400).text((r.floor ? '≤' : '') + num(r.v));
      } else {
        svg.append('text').attr('x', x(-5) + 4).attr('y', yy + 4).style('fill', css('--ink3')).style('font-style', 'italic').text(r.note || 'not available');
      }
      if (ok(r.v) && r.note) svg.append('title').text(r.note);
    });
    return H;
  }

  function drawKnn(el, s, H0) {
    el.innerHTML = '';
    if (!s.knn) { el.append(h('div', { class: 'empty' }, 'No labeled neighbors')); return; }
    const m = { l: 34, r: 8, t: 30, b: 32 };
    const { svg, W, H } = frame(el, H0, m);
    const bins = d3.range(-4.75, 0.001, 0.25);
    const cnt = bins.slice(0, -1).map((b, k) => {
      let a = 0, c = 0;
      s.knn.feh.forEach((v, i) => { if (v >= b && v < bins[k + 1]) { if (s.knn.hires[i]) a++; else c++; } });
      return { b, a, c };
    });
    const x = d3.scaleLinear().domain([-4.75, -0.5]).range([m.l, W - m.r]);
    const ymax = Math.max(4, d3.max(cnt, d => d.a + d.c));
    const y = d3.scaleLinear().domain([0, ymax]).range([H - m.b, m.t]).nice();
    axes(svg, x, y, W, H, m, { ny: 3, dy: 0, nx: 5, xl: 'Label [Fe/H] of the 30 most similar labeled stars' });
    const bw = x(-4.5) - x(-4.75);
    for (const d of cnt) {
      const x0 = x(d.b) + 1, w = Math.max(1, bw - 2);
      if (d.a) svg.append('rect').attr('x', x0).attr('width', w).attr('y', y(d.a)).attr('height', y(0) - y(d.a)).attr('fill', css('--g1'));
      if (d.c) svg.append('rect').attr('x', x0).attr('width', w).attr('y', y(d.a + d.c)).attr('height', Math.max(0, y(d.a) - y(d.a + d.c) - 2)).attr('fill', css('--g0'));
    }
    for (const t of [-3]) svg.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', css('--ink2')).attr('stroke-width', 1);
    const nh = s.knn.hires.filter(Boolean).length;
    inLegend(svg, m.l, 12, [[g => g.append('rect').attr('width', 9).attr('height', 9).attr('y', -4).attr('fill', css('--g1')), `High-res label (${nh})`],
      [g => g.append('rect').attr('width', 9).attr('height', 9).attr('y', -4).attr('fill', css('--g0')), `Survey label (${30 - nh})`]]);
    svg.append('text').attr('x', W - m.r).attr('y', m.t + 12).attr('text-anchor', 'end').style('fill', css('--ink')).style('font-weight', 600).text(`${pct(s.knn.frac3)} below −3`);
    if (s.knn.far) svg.append('text').attr('x', W - m.r).attr('y', m.t + 27).attr('text-anchor', 'end').text('no close analogs');
  }

  function drawKiel(el, s, H0) {
    el.innerHTML = '';
    const m = { l: 46, r: 8, t: 42, b: 32 };
    const { svg, W, H } = frame(el, H0, m);
    const T = s.teff, L = s.logg, aT = s.kiel.ats[0], aL = s.kiel.ats[1], hasA = ok(aT) && ok(aL);
    const tlo = Math.min(T, hasA ? aT : T) - 700, thi = Math.max(T, hasA ? aT : T) + 700;
    const glo = Math.min(L, hasA ? aL : L) - 0.8, ghi = Math.max(L, hasA ? aL : L) + 0.8;
    const x = d3.scaleLinear().domain([thi, tlo]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([glo, ghi]).range([m.t, H - m.b]);
    const ctx = canvasLayer(el, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(m.l, m.t, W - m.l - m.r, H - m.t - m.b); ctx.clip();
    const K = M.kiel, inb = (a, b) => a > tlo && a < thi && b > glo && b < ghi;
    ctx.fillStyle = css('--ctx');
    for (let i = 0; i < K.mr[0].length; i++) { const a = K.mr[0][i], b = K.mr[1][i]; if (inb(a, b)) ctx.fillRect(x(a) - 1, y(b) - 1, 2, 2); }
    const cs = d3.scaleLinear().domain([-3.5, -1.5]).range([css('--r2'), css('--r0')]).clamp(true);
    ctx.globalAlpha = 0.6;
    for (let i = 0; i < K.mp[0].length; i++) { const a = K.mp[0][i], b = K.mp[1][i]; if (inb(a, b)) { ctx.fillStyle = cs(K.mp[2][i]); ctx.fillRect(x(a) - 1.25, y(b) - 1.25, 2.5, 2.5); } }
    ctx.restore();
    axes(svg, x, y, W, H, m, { ny: 4, dy: 1, nx: 4, xl: 'Teff (K)', yl: 'log g' });
    const cp = svg.append('clipPath').attr('id', 'kc' + (++uid)); cp.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b);
    const g = svg.append('g').attr('clip-path', `url(#kc${uid})`);
    for (const iso of M.iso) {
      const P = iso.teff.map((t, i) => [t, iso.logg[i]]);
      g.append('path').attr('d', d3.line().x(p => x(p[0])).y(p => y(p[1]))(P.slice(0, iso.tip + 1))).attr('fill', 'none').attr('stroke', css('--ink2')).attr('stroke-width', 1).attr('stroke-dasharray', iso.feh < -3 ? null : '4 3');
    }
    if (hasA) {
      g.append('line').attr('x1', x(T)).attr('y1', y(L)).attr('x2', x(aT)).attr('y2', y(aL)).attr('stroke', css('--m2')).attr('stroke-width', 1).attr('stroke-dasharray', '2 2');
      g.append('rect').attr('x', x(aT) - 5).attr('y', y(aL) - 5).attr('width', 10).attr('height', 10).attr('fill', css('--bg')).attr('stroke', css('--m2')).attr('stroke-width', 2);
    }
    starMark(svg, x(T), y(L), 190);
    inLegend(svg, m.l, 10, [[g2 => g2.append('path').attr('d', d3.symbol(d3.symbolStar, 70)()).attr('transform', 'translate(3,0)').attr('fill', css('--ink')), `Stage 0 (${num(T, 0)} K, ${num(L, 1)})`]]);
    inLegend(svg, m.l, 25, [[g2 => g2.append('rect').attr('x', -1).attr('y', -4).attr('width', 8).attr('height', 8).attr('fill', 'none').attr('stroke', css('--m2')).attr('stroke-width', 2), hasA ? `AllTheStars v0.2B (${num(aT, 0)} K, ${num(aL, 1)})` : 'AllTheStars v0.2B: none']]);
  }

  function drawCMD(el, s, H0) {
    el.innerHTML = '';
    const c = s.cmd;
    if (!c) { el.append(h('div', { class: 'empty' }, 'No distance (DR4 parallax S/N < 5 and no Bailer-Jones)')); return; }
    const m = { l: 46, r: 8, t: 28, b: 32 };
    const { svg, W, H } = frame(el, H0, m);
    const lo = Math.min(c.mg, c.mg_pred ?? c.mg), hi = Math.max(c.mg, c.mg_pred ?? c.mg);
    const x = d3.scaleLinear().domain([Math.max(0.3, c.c0 - 0.6), Math.max(c.c0, s.bprp ?? c.c0) + 0.5]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([lo - 2, hi + 2]).range([m.t, H - m.b]);
    axes(svg, x, y, W, H, m, { ny: 4, dy: 0, nx: 4, dx: 1, xl: 'BP−RP (dereddened)', yl: 'M_G' });
    const cp = 'cc' + (++uid);
    svg.append('clipPath').attr('id', cp).append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b);
    const g = svg.append('g').attr('clip-path', `url(#${cp})`);
    for (const iso of M.iso) {
      const P = iso.c0.map((t, i) => [t, iso.mg[i]]).filter(p => p[0] != null);
      g.append('path').attr('d', d3.line().x(p => x(p[0])).y(p => y(p[1]))(P.slice(0, iso.tip + 1))).attr('fill', 'none').attr('stroke', css('--ink2')).attr('stroke-width', 1).attr('stroke-dasharray', iso.feh < -3 ? null : '4 3');
    }
    // BP−RP highlight: guide to the axis, observed color, reddening arrow
    const acc = css('--m1');
    g.append('line').attr('x1', x(c.c0)).attr('x2', x(c.c0)).attr('y1', y(c.mg)).attr('y2', H - m.b).attr('stroke', acc).attr('stroke-width', 1).attr('stroke-dasharray', '3 3');
    if (ok(s.bprp) && Math.abs(s.bprp - c.c0) > 0.01) {
      g.append('line').attr('x1', x(s.bprp)).attr('x2', x(c.c0) + 6).attr('y1', y(c.mg)).attr('y2', y(c.mg)).attr('stroke', acc).attr('stroke-width', 1.2).attr('marker-end', null);
      g.append('path').attr('d', `M${x(c.c0) + 6},${y(c.mg) - 3.5}L${x(c.c0) + 1},${y(c.mg)}L${x(c.c0) + 6},${y(c.mg) + 3.5}Z`).attr('fill', acc);
      g.append('circle').attr('cx', x(s.bprp)).attr('cy', y(c.mg)).attr('r', 3.5).attr('fill', css('--bg')).attr('stroke', acc).attr('stroke-width', 1.5);
    }
    if (ok(c.mg_lo) && ok(c.mg_hi)) g.append('line').attr('x1', x(c.c0)).attr('x2', x(c.c0)).attr('y1', y(c.mg_lo)).attr('y2', y(c.mg_hi)).attr('stroke', css('--ink')).attr('stroke-width', 1.4);
    if (ok(c.mg_pred)) {
      g.append('line').attr('x1', x(c.c0)).attr('x2', x(c.c0)).attr('y1', y(c.mg)).attr('y2', y(c.mg_pred)).attr('stroke', css('--ink3')).attr('stroke-dasharray', '2 2');
      g.append('circle').attr('cx', x(c.c0)).attr('cy', y(c.mg_pred)).attr('r', 5).attr('fill', css('--bg')).attr('stroke', css('--ink2')).attr('stroke-width', 1.6);
    }
    starMark(svg, x(c.c0), y(c.mg));
    // value pill on the x axis
    const lab = `${num(c.c0)}`, pw = lab.length * 7 + 12, px = Math.max(m.l, Math.min(W - m.r - pw, x(c.c0) - pw / 2));
    svg.append('rect').attr('x', px).attr('y', H - m.b + 2).attr('width', pw).attr('height', 16).attr('rx', 3).attr('fill', acc);
    svg.append('text').attr('x', px + pw / 2).attr('y', H - m.b + 14).attr('text-anchor', 'middle').style('fill', '#fff').style('font-weight', 600).text(lab);
    svg.append('text').attr('x', m.l).attr('y', 12).style('fill', css('--ink')).html(`BP−RP <tspan font-weight="600">${num(s.bprp)}</tspan> observed → <tspan font-weight="600">${num(c.c0)}</tspan> dereddened`);
    svg.append('text').attr('x', W - m.r - 2).attr('y', m.t + 12).attr('text-anchor', 'end').text(`d ${num(c.d_kpc)} kpc · ΔM_G ${sgn(c.dmg)}`);
    svg.append('text').attr('x', W - m.r - 2).attr('y', m.t + 26).attr('text-anchor', 'end').text(c.prior ? 'distance prior-dominated' : c.src);
  }

  function drawToomre(el, s, H0) {
    el.innerHTML = '';
    const k = s.kin;
    if (!k) { el.append(h('div', { class: 'empty' }, 'No distance or proper motion')); return; }
    const m = { l: 46, r: 8, t: 28, b: 32 };
    const { svg, W, H } = frame(el, H0, m);
    const x = d3.scaleLinear().domain([-450, 450]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, 500]).range([H - m.b, m.t]);
    if (M.toomre) {
      const ctx = canvasLayer(el, W, H); ctx.fillStyle = css('--ctx');
      for (let i = 0; i < M.toomre[0].length; i++) { const a = M.toomre[0][i], b = M.toomre[1][i]; if (Math.abs(a) < 450 && b < 500) ctx.fillRect(x(a) - 1, y(b) - 1, 2, 2); }
    }
    axes(svg, x, y, W, H, m, { ny: 4, dy: 0, nx: 5, xl: 'v_φ (km/s, prograde > 0)', yl: '√(v_R² + v_z²)' });
    for (const r of [100, 180]) {
      const P = d3.range(0, Math.PI + 0.01, 0.05).map(t => [M.v_lsr + r * Math.cos(t), r * Math.sin(t)]);
      svg.append('path').attr('d', d3.line().x(p => x(p[0])).y(p => y(p[1]))(P.filter(p => p[0] < 450))).attr('fill', 'none').attr('stroke', css('--axis'));
    }
    svg.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', css('--axis'));
    if (k.kind === 'mc') {
      k.vT.slice(1).forEach((v, i) => { if (ok(v)) svg.append('circle').attr('cx', x(v)).attr('cy', y(k.vp[i + 1])).attr('r', 1.6).attr('fill', css('--m1')).attr('fill-opacity', .45); });
      starMark(svg, x(k.vT[0]), y(k.vp[0]));
    } else {
      const P = k.vT.map((v, i) => [v, k.vp[i]]);
      svg.append('path').attr('d', d3.line().x(p => x(p[0])).y(p => y(p[1]))(P)).attr('fill', 'none').attr('stroke', css('--ink')).attr('stroke-width', 1.2);
      k.rv.forEach((rv, i) => { if (rv === -300 || rv === 0 || rv === 300) { svg.append('circle').attr('cx', x(k.vT[i])).attr('cy', y(k.vp[i])).attr('r', 3).attr('fill', css('--bg')).attr('stroke', css('--ink')); svg.append('text').attr('x', x(k.vT[i])).attr('y', y(k.vp[i]) - 6).attr('text-anchor', 'middle').text(`${rv > 0 ? '+' : ''}${rv}`); } });
    }
    svg.append('text').attr('x', m.l).attr('y', 12).style('fill', css('--ink')).style('font-weight', 600).text(k.prior ? 'Distance prior-dominated' : k.cls[0].toUpperCase() + k.cls.slice(1));
    if (k.kind === 'mc' && k.zmax) svg.append('text').attr('x', W - m.r - 2).attr('y', m.t + 12).attr('text-anchor', 'end').text(`z_max ${num(k.zmax[0], 1)}–${num(k.zmax[1], 1)} kpc · e ${num(k.ecc[0])}–${num(k.ecc[1])}`);
    if (k.kind !== 'mc') svg.append('text').attr('x', W - m.r - 2).attr('y', m.t + 12).attr('text-anchor', 'end').text('no DR4 RV: curve spans RV (km/s)');
  }

  const SKY_FOV = 30;                        // arcsec shown (±15″); the image is cropped if the cutout is larger
  function drawSky(el, s) {
    el.innerHTML = '';
    const box = h('div', { class: 'sky' });
    el.append(box);
    if (S.live) {
      // the Legacy viewer has no embed mode: render it 1500 px square and show only the middle, so its corner
      // controls fall outside the box; Leaflet keeps the target at the center. zoom 16 ≈ 0.08″/px.
      if (!navigator.onLine) box.append(h('div', { class: 'none' }, 'Offline. The live viewer needs a network connection.'));
      else box.append(h('iframe', { src: `https://www.legacysurvey.org/viewer?ra=${s.ra}&dec=${s.dec}&layer=ls-dr10&zoom=16&mark=${s.ra},${s.dec}`, title: 'Legacy Survey viewer', scrolling: 'no' }));
      return;
    }
    if (!s.cut) { box.append(h('div', { class: 'none' }, 'No Legacy Survey DR9/DR10 imaging here.')); return; }
    const k = s.cut.fov / SKY_FOV;
    box.append(h('img', { src: s.cut.src, alt: 'Legacy Survey cutout', style: `width:${k * 100}%;height:${k * 100}%;left:${-(k - 1) * 50}%;top:${-(k - 1) * 50}%` }));
    const sz = 100, sc = sz / SKY_FOV;
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${sz} ${sz}`);
    const c = sz / 2, g = 3.2, L = 7;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]])
      svg.append('line').attr('x1', c + dx * g).attr('y1', c + dy * g).attr('x2', c + dx * (g + L)).attr('y2', c + dy * (g + L)).attr('stroke', '#fff').attr('stroke-width', .5);
    for (const n of s.nbrs) {
      if (n.dg >= 6) continue;
      const X = c - n.dx * sc, Y = c - n.dy * sc;
      if (X < 3 || X > sz - 3 || Y < 3 || Y > sz - 3) continue;
      svg.append('circle').attr('cx', X).attr('cy', Y).attr('r', 3).attr('fill', 'none').attr('stroke', '#ffd166').attr('stroke-width', .45);
      svg.append('text').attr('x', X).attr('y', Y + 6.6).attr('text-anchor', 'middle').style('font-size', '3.2px').style('fill', '#ffd166').text(sgn(n.dg, 1));
    }
    const bar = 5 * sc;
    svg.append('line').attr('x1', sz - 4 - bar).attr('x2', sz - 4).attr('y1', sz - 5).attr('y2', sz - 5).attr('stroke', '#fff').attr('stroke-width', .5);
    svg.append('text').attr('x', sz - 4 - bar / 2).attr('y', sz - 6.5).attr('text-anchor', 'middle').style('font-size', '3.2px').text('5″');
    svg.append('text').attr('x', 3.5).attr('y', 7).style('font-size', '3.6px').text('N ↑   E ←');
  }

  // ------------------------------------------------------------------------------------------------ star view
  const REF_C = k => css(['--rf0', '--rf1', '--rf2'][k]);
  const TXT = {
    spec: 'Gaia DR4 XP spectrum sampled with GaiaXPy, normalized to the median flux at 500–550 nm. Shaded: ±1σ (diagonal errors only; neighboring wavelengths are strongly correlated). Colored lines: high-resolution reference stars (not carbon-enhanced) with similar Teff, log g and E(B−V). The lower panel shows (star − reference)/σ for the two references that bracket the model [Fe/H]. Drag or scroll to zoom; double-click to reset.',
    sky: 'Legacy Survey DR10 (DR9 if no DR10) g, r, z image, 30″ × 30″ (±15″), north up, east left. The MIKE slit is 0.7″ wide and 5″ long. Yellow circles: Gaia DR4 sources with ΔG < 6 (label = ΔG). "Live" loads the interactive Legacy viewer at the same scale (needs network; scroll to zoom, drag to pan).',
    get tonight() { return `Airmass (left) and elevation (right) at Las Campanas on the night of ${nightSpan()}. Gray: outside the observing window (${hm(N.t_start)}–${hm(N.t_end)} ${N.tz}; change it with the night button at the top right). Dotted: nautical twilight. Thick line: airmass < ${N.x_max} inside the window. Blue: best slot for the full MIKE exposure at S/N ${N.snr}. Red line: now. Add ?t=23.5 to the URL to simulate the clock.`; },
    est: 'Top: probability that [Fe/H] is below each threshold, from Stage 1 (one classifier per threshold) and TabICL. Rows: point estimates with 16–84% or ±1σ bars. Our models were never trained on these stars. "≤" marks a value at a model floor.',
    knn: 'The 30 labeled stars most similar to this one in Stage 1 P(<−3), Teff, log g, G and E(B−V), with out-of-fold scores. The fraction below −3 is an empirical purity estimate for stars that look like this one.',
    kiel: 'Background: labeled training stars (gray: [Fe/H] > −1.5; blue, darker = lower [Fe/H], down to −3.5). Star: Stage 0 Teff and log g from the XP spectrum. Square: AllTheStars v0.2B. Lines: BaSTI 12 Gyr isochrones at [Fe/H] −3.2 (solid) and −2.5 (dashed).',
    cmd: 'Color–magnitude diagram. Star: dereddened BP−RP and absolute magnitude (DR4 parallax if S/N > 5, else Bailer-Jones distance). Open blue circle: observed BP−RP before the reddening correction. Open gray circle: M_G implied by the model log g for a 0.8 M☉ star. A large ΔM_G flags a wrong log g or distance. Isochrones as in the Kiel panel.',
    toomre: 'Toomre diagram (McMillan17 potential). Dots: Monte Carlo over distance, proper motion and DR4 RV. Without an RV, the curve tracks RV from −400 to +400 km/s. Background: DR3 Stage 1 EMP stars with Gaia RVs. Arcs: 100 and 180 km/s from the local standard of rest.',
    get exp() { return `Exposure for S/N ${N.snr} per pixel at 4000 Å from Gaia G: S/N = ${M.mike_a} √(t / 1200 s) · 10^(−0.2 (G − 15)), fitted on 18 MIKE stars (0.7″ slit, 2×2 binning, slow readout); scatter about ±25%. Wall time adds ~3 min acquisition and 1 min per extra readout. Set the S/N target with the night button at the top right.`; },
  };

  let chart = null;
  function renderStarTab() {
    const mode = S.tab, list = mode === 'dec10' ? DEC10 : RANKED;
    if (!list.length) { $('#app').innerHTML = ''; $('#app').append(h('div', { class: 'empty' }, `No star fits between ${hm(N.t_start)} and ${hm(N.t_end)} ${N.tz} on ${nightName()} at S/N ${N.snr}. Change the night settings at the top right.`)); return; }
    if (!BYID.has(S.sel[mode]) || (mode === 'dec10' && BYID.get(S.sel[mode]).d10 == null)) S.sel[mode] = list[0].id;
    const app = $('#app'); app.innerHTML = '';
    const L = h('aside', { class: 'list' }), C = h('section', { class: 'content' }), R = h('aside', { class: 'side' });
    const lay = h('div', { class: 'layout' + (S.collapsed ? ' collapsed' : '') }, L, C, R);
    app.append(lay);
    const fold = () => { S.collapsed = !S.collapsed; saveState(); lay.classList.toggle('collapsed', S.collapsed); };
    renderStarTab.fold = fold;
    // ---- list
    const q = h('input', { class: 'search', placeholder: 'Search ID or rank', value: S.q, oninput: e => { S.q = e.target.value; fillRows(); } });
    const chips = h('div', { class: 'chips' }, 'Tier',
      ...['A', 'B', 'C', '-'].map(t => h('button', { class: 'chip' + (S.tf.includes(t) ? ' on' : ''), tip: t === '-' ? 'Not yet assigned' : null, onclick: e => {
        S.tf = S.tf.includes(t) ? S.tf.filter(x => x !== t) : S.tf.concat(t);
        e.currentTarget.classList.toggle('on'); saveState(); fillRows();
      } }, t === '-' ? '–' : t)), h('span', { class: 'sp' }),
      info(mode === 'dec10'
        ? `Stars whose full MIKE exposure (S/N ${N.snr} at 4000 Å) fits in one stretch at airmass < ${N.x_max} between ${hm(N.t_start)} and ${hm(N.t_end)} ${N.tz} on ${nightName()}, in science order. Bar: airmass < ${N.x_max} window (light) and best slot (dark). Dot: worst alert (red, amber, green). Change the night, window or S/N with the night button at the top right.`
        : `All ${STARS.length} stars in science order (mean percentile of the Stage 1, Stage 2, TabICL and carbon-network scores among ${M.n_pool.toLocaleString('en')} new candidates; ignores observability). Dot: worst alert (red, amber, green). Red ✕: not observable on ${nightName()} (night settings at the top right). Tier, ✓ and ✎ come from the notes panel: the most recent tier anyone set, ✓ if anyone marked the star observed, ✎ if it has written notes.`));
    const rows = h('div', { class: 'rows' });
    const foot = h('div', { class: 'list-foot' }, h('span', { id: 'nrows' }));
    L.append(h('div', { class: 'list-head' }, h('div', { class: 'lh-top' }, q, h('button', { class: 'fold', onclick: fold, tip: 'Hide the list ( [ )' }, '‹')), chips), rows, foot,
      h('div', { class: 'rail' }, h('button', { class: 'fold', onclick: fold, tip: 'Show the list ( [ )' }, '›')));
    function fillRows() {
      rows.innerHTML = '';
      const qq = S.q.trim().toLowerCase();
      let n = 0;
      for (const s of list) {
        const g = GROUP.get(s.id) || {};
        if (!S.tf.includes(g.tier || '-')) continue;
        if (qq && !(s.id.includes(qq) || String(s.sci) === qq || String(s.d10) === qq || (s.simbad && s.simbad.id.toLowerCase().includes(qq)))) continue;
        n++;
        const al = ALERTS.get(s.id), lv = levelOf(al);
        const stat = g.obs && g.obs.length ? 'observed' : g.skip && g.skip.length ? 'skip' : null;
        const mk = stat ? h('span', { class: 'mark', tip: stat === 'observed' ? `Observed (${esc(g.obs.join(', '))})` : `Skip (${esc(g.skip.join(', '))})` }, { observed: '✓', skip: '–' }[stat]) : null;
        const pen = g.nnote ? h('span', { class: 'mark', tip: `${g.nnote} written note${g.nnote > 1 ? 's' : ''}` }, '✎') : null;
        const r1 = h('div', { class: 'r1' }, short(s), g.tier ? h('span', { class: 'badge', tip: `Tier ${g.tier} (${esc(g.tierBy)})` }, g.tier) : null, mk, pen);
        const r2 = h('div', { class: 'r2' }, `G ${num(s.G, 1)} · [Fe/H] ${num(fehOf(s))}`);
        const dot = h('span', { class: 'dot ' + lv, tip: al.length ? al.map(a => `<span class="dot ${a.st}"></span> ${a.k}`).join('<br>') : 'No alerts' });
        const rr = h('div', { class: 'rr' }, !s.obs.fits ? h('span', { class: 'noobs', tip: `Not observable on ${nightName()}` }, '✕') : null, dot);
        rows.append(h('div', { class: 'row' + (s.id === S.sel[mode] ? ' on' : '') + (stat ? ' done' : ''), 'data-id': s.id, onclick: () => select(s.id) },
          h('span', { class: 'rk' }, mode === 'dec10' ? s.d10 : s.sci), h('div', null, r1, r2, mode === 'dec10' ? h('div', { class: 'r3', tip: `Airmass < ${N.x_max} ${hm(s.obs.win[0])}–${hm(s.obs.win[1])} · best slot ${hm(s.obs.slot[0])}–${hm(s.obs.slot[1])}` }, microTimeline(s)) : null), rr));
      }
      $('#nrows').textContent = `${n} of ${list.length} stars`;
    }
    function select(id, scroll) {
      S.sel[mode] = id; saveState(); setHash();
      rows.querySelectorAll('.row').forEach(r => r.classList.toggle('on', r.dataset.id === id));
      if (scroll) { const r = rows.querySelector(`.row[data-id="${id}"]`); if (r) r.scrollIntoView({ block: 'nearest' }); }
      renderStar(C, R, BYID.get(id));
    }
    renderStarTab.select = select;
    renderStarTab.fill = fillRows;
    renderStarTab.rows = rows;
    fillRows();
    select(S.sel[mode], true);
  }

  function renderStar(C, R, s) {
    C.innerHTML = ''; R.innerHTML = ''; tipHide();
    // ---- header
    const cp = h('button', { class: 'icon-btn', tip: 'Copy a target line: name, RA, Dec (ICRS, Gaia DR4 epoch), equinox, pmRA, pmDec (mas/yr), G' }, 'copy');
    cp.addEventListener('click', () => copyText([`GDR4-${short(s)}`, raHMS(s.ra), decDMS(s.dec).replace(MINUS, '-'), '2000.0', num(s.pmra, 3).replace(MINUS, '-'), num(s.pmdec, 3).replace(MINUS, '-'), num(s.G, 2)].join('\t'), cp));
    C.append(h('div', { class: 'shead' },
      h('div', null,
        h('h1', null, short(s), h('span', { class: 'mono' }, `Gaia DR4 ${s.id}`), cp),
        h('div', { class: 'sub', html: `<b>${raHMS(s.ra)}</b> &nbsp;<b>${decDMS(s.dec)}</b> &nbsp;·&nbsp; G <b>${num(s.G)}</b>` })),
      h('div', { class: 'rhs' },
        h('div', { html: `Rank <b>${s.sci}</b> of ${M.n_pool.toLocaleString('en')}` + (s.d10 ? ` · ${nightName()} <b>#${s.d10}</b>` : '') }),
        s.obs.fits ? null : h('span', { class: 'pill-bad', tip: noObsText(s) }, `✕ Not observable ${nightName()}`))));
    // ---- spectrum (no title: the legend names the lines)
    const card = h('div', { class: 'card flat' });
    const legend = h('div', { class: 'legend' });
    const seg = h('div', { class: 'seg' }, ...PRESETS.map(([lab, v]) => h('button', { onclick: () => chart.setView(v), 'data-v': v.join(',') }, lab)));
    card.append(h('div', { class: 'card-h' }, legend, h('span', { class: 'sp' }), seg, info(TXT.spec)));
    const el = h('div', { class: 'spec' });
    card.append(el);
    C.append(card);
    if (!s.spec) el.append(h('div', { class: 'empty' }, 'No DR4 XP spectrum'));
    else {
      const series = [], rs = [];
      for (const r of s.refs) {
        const id = 'r' + r.rung;
        series.push({ id, f: r.f, color: REF_C(r.rung), w: 1.5, label: `ref ${num(r.feh)}`, tip: `${num(r.feh)} · ${r.name}`, hidden: S.hidden.includes(id) });
        if (r.bracket) rs.push({ color: REF_C(r.rung), w: 1.4, label: `vs ${num(r.feh)}`, tip: `Δ/σ vs ${num(r.feh)}`, f: s.spec.f.map((f, i) => (f == null || r.f[i] == null) ? null : (f - r.f[i]) / Math.sqrt(s.spec.e[i] ** 2 + r.e[i] ** 2)) });
      }
      series.push({ id: 'star', f: s.spec.f, e: s.spec.e, band: true, color: css('--ink'), w: 2.2, label: 'This star', strong: true, primary: true, tip: `This star (S/N ${s.spec.snr})` });
      chart = new SpecChart(el, { view: S.view, h: 260, rh: 72, onView: v => { S.view = v; saveState(); markPreset(); } });
      chart.set({ series, bands: BANDS_STAR, resid: rs.length ? { series: rs, domain: [-6, 6], ticks: [-4, 0, 4], band: 2, label: 'Δ/σ', dp: 1 } : null });
      legend.append(h('span', null, h('i', { class: 'thick', style: `--c:${css('--ink')}` }), `This star · S/N ${s.spec.snr}`));
      for (const r of s.refs) {
        const id = 'r' + r.rung;
        const b = h('button', { class: S.hidden.includes(id) ? 'off' : '', tip: `<p><b>${r.name}</b> · [Fe/H] ${num(r.feh)} (${r.src})</p><p>ΔTeff ${sgn(r.teff - s.teff, 0)} K · Δlog g ${sgn(r.logg - s.logg)} · ΔE(B−V) ${sgn(r.ebv - s.ebv, 3)} · S/N ${r.snr}</p><p style="color:var(--ink2)">${r.ref}</p><p style="color:var(--ink3)">Click to hide or show</p>` },
          h('i', { style: `--c:${REF_C(r.rung)}` }), `Reference [Fe/H] ${num(r.feh)}`);
        b.addEventListener('click', () => {
          S.hidden = S.hidden.includes(id) ? S.hidden.filter(x => x !== id) : S.hidden.concat(id);
          b.classList.toggle('off'); const se = chart.series.find(x => x.id === id); se.hidden = S.hidden.includes(id); chart.draw();
        });
        legend.append(b);
      }
      if (!s.refs.length) legend.append(h('span', { class: 'hint' }, 'no matched references'));
    }
    function markPreset() { seg.querySelectorAll('button').forEach(b => { const v = b.dataset.v.split(',').map(Number); b.classList.toggle('on', Math.abs(v[0] - S.view[0]) < 0.5 && Math.abs(v[1] - S.view[1]) < 0.5); }); }
    markPreset();
    // ---- row 3: airmass | sky
    const sky = h('div'), ton = h('div');
    const liveBtn = h('button', { class: S.live ? 'on' : '' }, 'Live');
    const imgBtn = h('button', { class: S.live ? '' : 'on' }, 'Image');
    imgBtn.onclick = () => { S.live = false; imgBtn.classList.add('on'); liveBtn.classList.remove('on'); drawSky(sky, s); };
    liveBtn.onclick = () => { S.live = true; liveBtn.classList.add('on'); imgBtn.classList.remove('on'); drawSky(sky, s); };
    const o = s.obs;
    const cap = o.fits
      ? h('div', { class: 'caption', html: `Best slot <b>${hm(o.slot[0])}–${hm(o.slot[1])}</b> at airmass ${num(o.slot_X)} · ${num(o.wall_h, 1)} h exposure<br>Airmass < ${N.x_max} from ${hm(o.win[0])} to ${hm(o.win[1])} · transit ${hm(o.transit)}` })
      : h('div', { class: 'banner bad', html: `<span>✕</span><span><b>Not observable on ${nightName()}.</b> ${noObsText(s)}</span>` });
    const rowObs = h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, `Airmass on ${nightName()}`), info(TXT.tonight)), ton, cap),
      h('div', { class: 'card' }, h('div', { class: 'card-h nw' }, h('h2', null, 'Sky'), info(TXT.sky), h('span', { class: 'sp' }), h('div', { class: 'seg' }, imgBtn, liveBtn)), sky));
    // ---- row 2: estimates | science (above observability, user 12-09)
    const est = h('div'), ctx = h('div');
    const ctxTabs = [['kiel', 'Kiel'], ['knn', 'Similar'], ['cmd', 'CMD'], ['toomre', 'Toomre']];
    const ctxInfo = info(TXT[S.ctx]);
    let hSci = 300;
    const ctxSeg = h('div', { class: 'seg' }, ...ctxTabs.map(([k, lab]) => h('button', { class: S.ctx === k ? 'on' : '', 'data-k': k, onclick: () => { S.ctx = k; saveState(); ctxSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); ctxInfo.dataset.tip = TXT[k]; drawCtx(); } }, lab)));
    C.append(h('div', { class: 'grid2 even' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', null, 'Metallicity estimates'), info(TXT.est)), est),
      h('div', { class: 'card' }, h('div', { class: 'card-h nw' }, h('h2', null, 'Science'), h('span', { class: 'sp' }), ctxSeg, ctxInfo), ctx)));
    C.append(rowObs);
    function drawCtx() { ({ kiel: drawKiel, knn: drawKnn, cmd: drawCMD, toomre: drawToomre })[S.ctx](ctx, s, hSci); }
    requestAnimationFrame(() => {
      drawSky(sky, s);
      drawAirmass(ton, s, Math.max(200, Math.min(360, sky.clientWidth - (o.fits ? 46 : 52))));
      hSci = Math.max(280, drawEst(est, s));
      drawCtx();
    });
    renderStar.redrawTonight = () => drawAirmass(ton, s, Math.max(200, Math.min(360, sky.clientWidth - (o.fits ? 46 : 52))));
    renderSide(R, s);
  }

  function kv(k, v, tip, cls) { const K = h('span', { class: 'k', html: k }); if (tip) K.append(info(tip)); return h('div', { class: 'kv' + (cls ? ' ' + cls : '') }, K, h('span', { class: 'v', html: v })); }
  function sec(title, tip, aux) { return h('div', { class: 'sec-h' }, title, tip ? info(tip) : null, h('span', { class: 'sp' }), aux || null); }

  function renderSide(R, s) {
    // ---- notes (top)
    const ns = h('div', { class: 'sec notes' });
    const syncEl = h('span', { class: 'sync' });
    ns.append(sec('Notes', NOTES_URL
      ? 'Shared: everyone using this site sees every note, with the name and time. Your tier, status and note are saved as you change them (the note when you leave the box or press Ctrl+Enter) and refresh every 30 s. Offline saves are kept and sent later. Export CSV: everyone’s current notes.'
      : 'No shared notes server is configured (notes_config.js), so notes stay in this browser. Export CSV to share.',
      h('span', { class: 'aux' }, syncEl, h('button', { class: 'link', onclick: exportNotes }, 'Export CSV'))));
    const nm = h('input', { class: 'name', placeholder: 'Your name (required)', value: NAME, maxlength: 60 });
    const ed = h('div', { class: 'ed' });
    const team = h('div', { class: 'team' });
    ns.append(h('div', { class: 'row-ctl name-row' }, h('span', { class: 'lab' }, 'Name'), nm), ed, team);
    R.append(ns);
    const DR = renderSide.drafts || (renderSide.drafts = {});
    function fillEd() {
      ed.innerHTML = '';
      const me = myNote(s.id), off = !NAME;
      const segOf = (key, opts) => {
        const sg = h('div', { class: 'seg' + (off ? ' off' : '') });
        for (const [k, lab] of opts) {
          const b = h('button', { class: me[key] === k ? 'on' : '', disabled: off }, lab);
          b.onclick = () => {
            const cur = myNote(s.id)[key];
            if (saveNote(s.id, { [key]: cur === k ? '' : k })) sg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b && cur !== k));
          };
          sg.append(b);
        }
        return sg;
      };
      ed.append(h('div', { class: 'row-ctl' }, h('span', { class: 'lab' }, 'Tier'), segOf('tier', [['A', 'A'], ['B', 'B'], ['C', 'C']]),
        h('span', { class: 'lab' }, 'Status'), segOf('status', [['observed', 'Observed'], ['skip', 'Skip']])));
      const ta = h('textarea', { placeholder: off ? 'Enter your name above to add a note' : 'Your note on this star…', disabled: off });
      ta.value = DR[s.id] ?? me.note ?? '';
      const sv = h('button', { class: 'btn', disabled: true }, 'Save note');
      const dirty = () => ta.value !== (myNote(s.id).note || '');
      const upd = () => { sv.disabled = off || !dirty(); sv.textContent = dirty() ? 'Save note' : 'Saved'; };
      const commit = () => { if (!off && dirty()) { saveNote(s.id, { note: ta.value.trim() ? ta.value : '' }); delete DR[s.id]; } upd(); };
      ta.addEventListener('input', () => { DR[s.id] = ta.value; upd(); });
      ta.addEventListener('blur', commit);
      ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); } });
      sv.onclick = commit;
      ed.append(ta, h('div', { class: 'ed-foot' }, sv));
      upd();
    }
    function fillTeam() {
      syncEl.textContent = syncText();
      syncEl.className = 'sync' + (TEAM.err || TEAM.out.length ? ' warn' : '');
      team.innerHTML = '';
      const L = BYSTAR.get(s.id) || [];
      team.append(h('div', { class: 'team-h' }, L.length ? `${L.length} ${L.length > 1 ? 'people' : 'person'}` : 'No notes on this star yet'));
      for (const r of L) team.append(h('div', { class: 'tn' + (r.pending ? ' pend' : '') + (NAME && nkey(r.name) === nkey(NAME) ? ' me' : '') },
        h('div', { class: 'tn-h' }, h('b', null, r.name), r.tier ? h('span', { class: 'badge' }, r.tier) : null,
          r.status ? h('span', { class: 'mark' }, r.status === 'observed' ? '✓ Observed' : '– Skip') : null, h('span', { class: 'sp' }),
          h('span', { class: 't' }, whenText(rowT(r)) + (r.pending ? ' · unsent' : ''))),
        r.note ? h('div', { class: 'tn-b' }, r.note) : null));
    }
    nm.addEventListener('change', () => {
      NAME = nm.value.trim().replace(/\s+/g, ' ').slice(0, 60); nm.value = NAME; store.set('mpv.name', NAME);
      migrateOld(); fillEd(); fillTeam();
    });
    nm.addEventListener('keydown', e => { if (e.key === 'Enter') nm.blur(); });
    renderSide.team = fillTeam;
    fillEd(); fillTeam();
    // ---- alerts
    const al = ALERTS.get(s.id);
    const as = h('div', { class: 'sec alerts' });
    as.append(sec('Alerts', 'Checks on the Gaia source and the model inputs. Red: likely problem. Amber: worth a look. Thresholds as in the v2 candidate pages.', h('span', { class: 'aux' }, al.length ? `${al.length} flagged` : '')));
    if (!s.obs.fits) as.append(h('div', { class: 'big' }, h('b', null, `✕ Not observable on ${nightName()}`), h('span', null, noObsText(s))));
    const body = h('div');
    const draw = all => {
      body.innerHTML = '';
      const list = all ? s.rel.map(r => ({ st: r.st, k: RELN[r.k] || r.k, v: r.v, tip: RELT[r.k] })).concat([{ st: simbadFlag(s) ? 'warn' : 'good', k: 'SIMBAD', v: s.simbad ? `${s.simbad.otype}, ${s.simbad.nref} refs` : 'no entry', tip: 'SIMBAD entries within 3″. Gaia-only entries (1 reference) are not flagged.' }]) : al;
      if (!list.length) body.append(h('div', { class: 'clear' }, h('span', { class: 'dot good' }), 'No data-quality alerts'));
      for (const a of list) {
        const k = h('span', { class: 'k' }, a.k); if (a.tip) k.append(info(a.tip));
        body.append(h('div', { class: 'al ' + a.st }, h('span', { class: 'dot ' + a.st }), k, h('span', { class: 'v' }, a.v)));
      }
    };
    let all = false; draw(all);
    const tg = h('button', { class: 'more' }, `Show all ${s.rel.length + 1} checks`);
    tg.onclick = () => { all = !all; draw(all); tg.textContent = all ? 'Show alerts only' : `Show all ${s.rel.length + 1} checks`; };
    as.append(body, tg);
    R.append(as);
    // ---- star
    const st = h('div', { class: 'sec' });
    st.append(sec('Star'));
    st.append(kv('Teff · log g', `${num(s.teff, 0)} K · ${num(s.logg)}`, 'Stage 0 estimates from the XP spectrum. Used to match the reference spectra and placed on the Kiel diagram.'));
    st.append(kv('[C/Fe]', ok(s.carbon.cfe) ? `${sgn(s.carbon.cfe)} <small>± ${num(s.carbon.sig)}</small>` : '–', 'Carbon-network estimate from the XP spectrum.'));
    st.append(kv('P(CEMP)', num(s.carbon.p_cemp), 'Probability that [C/Fe] > +0.7 (carbon-enhanced metal-poor).'));
    if (s.cemp_gband) st.append(kv('G-band check', `${s.cemp_gband.verdict} <small>${sgn(s.cemp_gband.dsig, 1)}σ</small>`, `Mean (star − nearest reference, ${s.cemp_gband.vs}) over 425–435 nm in units of σ. Strongly negative means a deeper CH band than a normal star of similar [Fe/H]: likely carbon-enhanced (a rough test).`));
    R.append(st);
    // ---- observing
    const o = s.obs, ob = h('div', { class: 'sec' });
    ob.append(sec('Observing with MIKE', TXT.exp));
    ob.append(kv('Gaia G', num(s.G)));
    ob.append(kv('Exposure', o.plan ? `${o.plan.n} × ${o.plan.texp} s` : '–'));
    ob.append(kv('Wall time', ok(o.wall_h) ? `${num(o.wall_h, 1)} h` : '–'));
    ob.append(kv('Predicted S/N at 4000 Å', o.plan ? `${o.plan.snr} <small>${Math.round(0.75 * o.plan.snr)}–${Math.round(1.25 * o.plan.snr)}</small>` : '–'));
    R.append(ob);
    // ---- links
    const lt = h('div', { class: 'sec' });
    lt.append(sec('Literature and links', 'No dedicated high-resolution follow-up for any star in this list (by construction): not in our high-res table, SAGA, JINAbase, Li+22, AllTheStars high-res labels or VMP-cat MIKE runs. Survey spectra (APOGEE, LAMOST, BOSS, SEGUE, H3 …) are allowed and listed under Alerts.'));
    lt.append(kv('SIMBAD', s.dr3 ? '' : '<small>no DR3 ID</small>'));
    if (s.dr3) lt.lastChild.lastChild.append(ext(simbadURL(s.dr3), s.simbad ? s.simbad.id.replace(/^Gaia DR3 \d+$/, 'Gaia DR3 entry') : 'search', 'SIMBAD (Harvard mirror), by Gaia DR3 ID. Needs network.'));
    lt.append(kv('Legacy Survey', ''));
    lt.lastChild.lastChild.append(ext(legacyURL(s), 'viewer', 'Interactive Legacy Survey viewer (needs network)'));
    lt.append(kv('Survey spectra', s.surveys.length ? s.surveys.join(', ') : '<small>none</small>', 'APOGEE, GALAH and LAMOST, matched by DR3 source_id (SEGUE not checked).'));
    if (s.dr3) lt.append(kv('Gaia DR3', `<span class="mono">${s.dr3}</span>`));
    R.append(lt);
  }

  // ------------------------------------------------------------------------------------------------ learn tab
  const LBY = new Map(LESSONS.map(l => [l.id, l]));
  const FEAT = [[385, 405, 'Ca II H&K'], [406, 414, 'Hδ'], [425, 437, 'CH + Hγ'], [481, 491, 'Hβ'], [512, 522, 'Mg b'], [651, 661, 'Hα']];
  const CARB_B = [[383, 392, 'CN'], [425, 435, 'CH'], [467, 474, 'C₂'], [512, 517, 'C₂'], [554, 564, 'C₂']];
  const CAP = {
    anatomy: {
      title: 'Anatomy of an XP spectrum',
      lead: 'Two real giants with similar Teff and log g: one near-solar, one very or extremely metal-poor (pick above). At XP resolution, lines blend into broad dips, and almost all of the metallicity information sits below about 450 nm.',
      more: 'Gaia XP has a resolving power of only a few tens. BP covers 330–680 nm and RP 640–1050 nm; this viewer uses BP below 640 nm and RP above. Fluxes are normalized to the median at 500–550 nm, so a change in the blue is measured relative to the green. The σ band is diagonal only: neighboring wavelengths are strongly correlated, because the spectrum is a smooth expansion in ~55 basis functions per band.',
      bands: FEAT, view: [340, 700],
    },
    feh_giant: { lead: 'Fewer metal lines means less absorption in the blue, so the flux below ~450 nm rises and the Ca II H&K dip fills in.', more: 'The response saturates: below about −3 each step changes the spectrum less, which is why telling EMP from UMP stars apart is hard.', bands: [[385, 405, 'Ca II H&K'], [425, 435, 'CH G band']], view: [340, 600] },
    feh_dwarf: { lead: 'The same sequence for warm turn-off stars. The changes are several times smaller than for giants.', more: 'Hot atmospheres have weaker metal lines to begin with, so XP metallicities of dwarfs are limited by information, not noise.', bands: [[385, 405, 'Ca II H&K'], [425, 435, 'CH G band']], view: [340, 600] },
    teff: { lead: 'Temperature tilts the whole spectrum: cooler giants lose blue flux and gain red.', more: 'In the blue alone this mimics a higher metallicity. The red slope (550–700 nm), which metallicity barely moves, is what breaks the degeneracy. Log g follows the giant branch here.', bands: [], view: [340, 700] },
    logg: { lead: 'Surface gravity is the weakest of the main parameters at XP resolution.', more: 'Higher-gravity stars show more flux below ~380 nm, near the Balmer jump; elsewhere the differences are close to the noise.', bands: [[340, 380, 'Balmer jump']], view: [340, 600] },
    ebv: { lead: 'Dust removes blue light more than red, so the spectrum tilts like a cooler star.', more: 'Unlike temperature, the tilt continues smoothly across the red. Any error in E(B−V) feeds straight into the inferred [Fe/H].', bands: [], view: [340, 700] },
    cfe: { lead: 'Strong carbon adds molecular bands (CN near 388 nm, CH at 430 nm, C₂ from 470 nm) that absorb extra blue light.', more: 'A carbon-enhanced star can therefore look more metal-rich than it is. Above [C/Fe] ≈ +1.5 the C₂ bands add a ripple in the green.', bands: CARB_B, view: [340, 640] },
    mag: { lead: 'Similar giants from bright (G ≈ 9) to faint (G ≈ 17). Brightness does not change the shape of a normalized spectrum, only its noise.', more: 'Brighter than G ≈ 12 the XP S/N levels off at a few hundred (calibration, not photons, limits it). Fainter, it drops quickly: about 160 at G 14, 90 at G 15.5 and 30 at G 17 for these giants. Below G ≈ 15 the blue end, where the metallicity information sits, becomes noise-limited; this is why faint giants are hard even though their spectra have the same shape.', bands: [[385, 405, 'Ca II H&K']], view: [340, 640] },
    snr: { lead: 'Similar stars at decreasing S/N. XP noise appears as broad, correlated wiggles 10–20 nm wide.', more: 'The noise is largest at the blue end, where BP throughput falls. At S/N below ~50 a single dip can be noise.', bands: [[385, 405, 'Ca II H&K']], view: [340, 640] },
  };
  const NAV = [['Start here', ['anatomy', 'coeffs']], ['Metallicity', ['feh_giant', 'feh_dwarf']], ['Other parameters', ['teff', 'logg', 'ebv', 'cfe', 'mag']], ['Data quality', ['snr']], ['Galleries', ['gal_ump', 'gal_emp']]];
  const NAV_T = { anatomy: 'Anatomy', feh_giant: 'Giants', feh_dwarf: 'Turn-off and dwarfs', teff: 'Temperature', logg: 'Surface gravity', ebv: 'Reddening', cfe: 'Carbon', mag: 'Apparent magnitude', coeffs: 'From coefficients', snr: 'Signal-to-noise', gal_ump: 'UMP stars', gal_emp: 'EMP stars' };
  const VAL = { feh: m => m.feh, teff: m => m.teff, logg: m => m.logg, ebv_sfd: m => m.ebv, cfe: m => m.cfe, lsnr: m => m.snr, G: m => m.G };
  const VFMT = { feh: v => num(v), teff: v => num(v, 0), logg: v => num(v), ebv_sfd: v => num(v, 2), cfe: v => sgn(v), lsnr: v => num(v, 0), G: v => num(v, 1) };
  const COLS = [['teff', 'Teff', m => num(m.teff, 0)], ['logg', 'log g', m => num(m.logg, 1)], ['feh', '[Fe/H]', m => num(m.feh)], ['ebv_sfd', 'E(B−V)', m => num(m.ebv, 2)], ['cfe', '[C/Fe]', m => ok(m.cfe) ? sgn(m.cfe, 1) : '–'], ['lsnr', 'S/N', m => num(m.snr, 0)], ['G', 'G', m => num(m.G, 1)]];
  const PICK = 'Real Gaia DR4 XP spectra of stars with high-resolution labels (Teff, log g, [Fe/H], [C/Fe]). For each step the star closest to the held parameters was chosen (χ²/dof < 3, RUWE < 1.4, XP S/N ≥ 80 except in the S/N sequence, carbon-enhanced stars only in the carbon sequence). The held parameters are close but not identical; their values are listed.';

  let playT = null;
  function renderLearn() {
    clearInterval(playT); playT = null;
    const app = $('#app'); app.innerHTML = '';
    const L = h('aside', { class: 'list nav' }), C = h('section', { class: 'content' }), R = h('aside', { class: 'side' });
    app.append(h('div', { class: 'layout learn' }, L, C, R));
    L.style.overflowY = 'auto';
    const cnt = { gal_ump: GAL && GAL.ump.length, gal_emp: GAL && GAL.emp.length };
    for (const [g, ids] of NAV) {
      const vis = ids.filter(id => id === 'anatomy' || (id === 'coeffs' && COEF) || LBY.has(id) || (GAL && cnt[id]));
      if (!vis.length) continue;
      L.append(h('div', { class: 'g' }, g));
      for (const id of vis) L.append(h('button', { class: S.lesson === id ? 'on' : '', 'data-id': id, onclick: () => { S.lesson = id; saveState(); setHash(); renderLearn(); } }, NAV_T[id], cnt[id] ? h('small', null, cnt[id]) : null));
    }
    if (!LESSONS.length) { C.append(h('div', { class: 'empty' }, 'Lesson data not exported (data/lessons.js).')); return; }
    if (S.lesson === 'anatomy') return renderAnatomy(C, R);
    if (S.lesson === 'coeffs') { if (COEF) return renderCoeffs(C, R); S.lesson = 'anatomy'; return renderAnatomy(C, R); }
    if (S.lesson === 'gal_ump' || S.lesson === 'gal_emp') { if (GAL) return renderGallery(C, R, S.lesson === 'gal_ump' ? 'ump' : 'emp'); S.lesson = 'anatomy'; return renderAnatomy(C, R); }
    const Ls = LBY.get(S.lesson) || LESSONS[0], cap = CAP[Ls.id], mem = Ls.members;
    const st = S.member[Ls.id] || (S.member[Ls.id] = { a: mem.length - 1, c: 0 });
    C.append(h('div', { class: 'lhead' }, h('h1', null, Ls.title, info(cap.more + '<br><br>' + PICK))), h('p', { class: 'lead' }, cap.lead));
    const card = h('div', { class: 'card flat' });
    const el = h('div', { class: 'spec' });
    const seg = h('div', { class: 'seg' }, ...[['Full', FULL.slice()], ['Blue', [340, 500]], ['Default', cap.view]].map(([lab, v]) => h('button', { onclick: () => ch.setView(v) }, lab)));
    const legend = h('div', { class: 'legend' });
    card.append(h('div', { class: 'card-h' }, legend, h('span', { class: 'sp' }), seg), el);
    const step = h('div', { class: 'stepper' });
    card.append(step);
    C.append(card);
    const ch = new SpecChart(el, { def: cap.view, view: cap.view, h: 320, rh: 96 });
    const table = h('table', { class: 'mem' });
    function update() {
      const a = mem[st.a], c = mem[st.c], vf = VFMT[Ls.vary], val = VAL[Ls.vary];
      const series = mem.map((m, i) => ({ id: 'm' + i, f: m.f, color: css('--ctx'), w: 1.1, tip: `${Ls.unit} ${vf(val(m))}` }))
        .filter((x, i) => i !== st.a && i !== st.c);
      series.push({ id: 'c', f: c.f, color: css('--m2'), w: 1.8, label: `${vf(val(c))}`, tip: `${Ls.unit} ${vf(val(c))} · comparison` });
      series.push({ id: 'a', f: a.f, e: a.e, band: true, color: css('--ink'), w: 2.2, label: `${vf(val(a))}`, strong: true, primary: true, tip: `${Ls.unit} ${vf(val(a))} · selected` });
      const diff = a.f.map((v, i) => v == null || c.f[i] == null ? null : v - c.f[i]);
      ch.set({ series, bands: cap.bands, resid: st.a === st.c ? null : { series: [{ f: diff, color: css('--ink'), w: 1.6, tip: 'selected − comparison' }], label: 'Δ flux', min: 0.05, dp: 3 } });
      legend.innerHTML = '';
      legend.append(h('span', null, h('i', { class: 'thick', style: `--c:${css('--ink')}` }), `Selected ${Ls.unit} ${vf(val(a))}`),
        h('span', null, h('i', { style: `--c:${css('--m2')}` }), `Comparison ${vf(val(c))}`),
        h('span', null, h('i', { style: `--c:${css('--ctx')}` }), 'Rest of the sequence'));
      drawStepper(); drawTable();
    }
    function drawStepper() {
      step.innerHTML = '';
      const prev = h('button', { class: 'pb', onclick: () => go(-1), tip: 'Previous (←)' }, '‹');
      const next = h('button', { class: 'pb', onclick: () => go(1), tip: 'Next (→)' }, '›');
      const play = h('button', { class: 'pb', onclick: () => { if (playT) { clearInterval(playT); playT = null; play.textContent = 'Play'; } else { playT = setInterval(() => go(1, true), 1300); play.textContent = 'Pause'; } } }, playT ? 'Pause' : 'Play');
      const W = Math.max(200, (step.clientWidth || card.clientWidth || 600) - 180), H = 44;
      const svg = d3.create('svg').attr('width', W).attr('height', H);
      const vals = mem.map(VAL[Ls.vary]);
      const lg = Ls.vary === 'lsnr';
      const x = (lg ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(vals)).range([14, W - 14]);
      if (['feh', 'lsnr'].includes(Ls.vary)) x.range([W - 14, 14]);
      svg.append('line').attr('x1', 8).attr('x2', W - 8).attr('y1', 14).attr('y2', 14).attr('stroke', css('--axis'));
      let lastX = -1e9;
      const ord = vals.map((v, i) => [x(v), i]).sort((p, q) => p[0] - q[0]);
      const lift = new Array(mem.length).fill(0);
      for (const [px, i] of ord) { if (px - lastX < 34) lift[i] = 1; else lastX = px; }
      mem.forEach((m, i) => {
        const X = x(vals[i]);
        const g = svg.append('g').style('cursor', 'pointer').on('click', e => { if (e.shiftKey || e.altKey) st.c = i; else st.a = i; update(); });
        g.append('rect').attr('x', X - 14).attr('y', 0).attr('width', 28).attr('height', H).attr('fill', 'transparent');
        g.append('circle').attr('cx', X).attr('cy', 14).attr('r', i === st.a ? 6 : 4.5)
          .attr('fill', i === st.a ? css('--ink') : i === st.c ? css('--bg') : css('--ctx'))
          .attr('stroke', i === st.c ? css('--m2') : css('--bg')).attr('stroke-width', 2);
        g.append('text').attr('x', X).attr('y', lift[i] ? 42 : 32).attr('text-anchor', 'middle').style('fill', i === st.a ? css('--ink') : css('--ink2')).text(VFMT[Ls.vary](vals[i]));
      });
      step.append(prev, svg.node(), next, play, info('Click a dot to select a star. Shift-click to make it the comparison (orange). The lower chart panel shows selected − comparison.'));
    }
    function drawTable() {
      table.innerHTML = '';
      const cols = COLS.filter(c => (c[0] !== 'cfe' || Ls.vary === 'cfe') && (c[0] !== 'G' || Ls.vary === 'G'));
      table.append(h('tr', null, h('th', null, 'Star'), ...cols.map(([k, lab]) => h('th', { class: k === Ls.vary ? 'v' : '' }, lab))));
      mem.forEach((m, i) => {
        const c = i === st.a ? css('--ink') : i === st.c ? css('--m2') : css('--ctx');
        table.append(h('tr', { class: i === st.a ? 'on' : '', onclick: e => { if (e.shiftKey || e.altKey) st.c = i; else st.a = i; update(); } },
          h('td', { tip: `<p><b>${m.name}</b></p><p>G ${num(m.G)} · DR3 ${m.dr3}</p><p style="color:var(--ink2)">${m.ref}</p>` }, h('span', { class: 'sw', style: `--c:${c}` }), h('span', { class: 'nm' }, m.name)),
          ...cols.map(([k, , f]) => h('td', { class: k === Ls.vary ? 'v' : '' }, f(m)))));
      });
    }
    function go(d, wrap) {
      let n = st.a + d;
      if (wrap) n = (n + mem.length) % mem.length;
      st.a = Math.max(0, Math.min(mem.length - 1, n)); update();
    }
    renderLearn.go = go;
    R.append(h('div', { class: 'sec' }, sec('Stars in this sequence', PICK), table, h('div', { class: 'hint', style: 'margin-top:8px' }, 'Click: select · Shift-click: comparison')));
    requestAnimationFrame(update);
  }

  function renderAnatomy(C, R) {
    renderLearn.go = null;
    const fg = LBY.get('feh_giant');
    const near = t => fg.members.reduce((b, m) => Math.abs(m.feh - t) < Math.abs(b.feh - t) ? m : b);
    const AN = [['vmp', 'VMP', -2.5], ['emp', 'EMP', -3.4], ['ump', 'Lowest', -4.5]];
    if (!AN.some(a => a[0] === S.anat)) S.anat = 'emp';
    const mp = near(AN.find(a => a[0] === S.anat)[2]);
    const mr = fg.members[0];
    const cap = CAP.anatomy;
    C.append(h('div', { class: 'lhead' }, h('h1', null, cap.title, info(cap.more))), h('p', { class: 'lead' }, cap.lead));
    C.append(h('div', { class: 'gbar' }, h('span', { class: 'lab' }, 'Metal-poor star'),
      h('div', { class: 'seg' }, ...AN.map(([k, lab, t]) => h('button', { class: k === S.anat ? 'on' : '', onclick: () => { S.anat = k; renderLearn(); } }, `${lab} ${num(near(t).feh)}`)))));
    const card = h('div', { class: 'card flat' }), el = h('div', { class: 'spec' });
    card.append(h('div', { class: 'card-h' },
      h('div', { class: 'legend' },
        h('span', null, h('i', { class: 'thick', style: `--c:${css('--ink')}` }), `[Fe/H] ${num(mp.feh)} · ${mp.name}`),
        h('span', null, h('i', { style: `--c:${css('--m2')}` }), `[Fe/H] ${num(mr.feh)} · ${mr.name}`))), el);
    C.append(card);
    const ch = new SpecChart(el, { def: cap.view, view: cap.view, h: 340, rh: 96 });
    ch.set({
      series: [{ f: mr.f, color: css('--m2'), w: 1.8, label: num(mr.feh), tip: `[Fe/H] ${num(mr.feh)}` },
        { f: mp.f, e: mp.e, band: true, color: css('--ink'), w: 2.2, label: num(mp.feh), strong: true, primary: true, tip: `[Fe/H] ${num(mp.feh)}` }],
      bands: cap.bands,
      resid: { series: [{ f: mp.f.map((v, i) => v == null || mr.f[i] == null ? null : v - mr.f[i]), color: css('--ink'), w: 1.6, tip: 'metal-poor − metal-rich' }], label: 'Δ flux', dp: 3 },
    });
    const rows = [['Ca II H&K', '393, 397', 'Strongest metal feature in the blue; weakens with [Fe/H]'], ['Hδ', '410', 'Temperature'], ['CH G band + Hγ', '430, 434', 'Carbon; Teff'],
      ['Hβ', '486', 'Temperature'], ['Mg b', '517', 'Metals and gravity'], ['Hα', '656', 'Temperature (in RP)']];
    const t = h('table', { class: 'mem feat' }, h('tr', null, h('th', null, 'Feature'), h('th', null, 'nm'), h('th', { style: 'text-align:left' }, 'Mostly tells you')),
      ...rows.map(r => h('tr', null, h('td', null, r[0]), h('td', null, r[1]), h('td', null, r[2]))));
    R.append(h('div', { class: 'sec' }, sec('Features', 'At XP resolution each band is a blend of many lines; the labels name the main contributor.'), t));
    R.append(h('div', { class: 'sec' }, sec('The two stars'), ...[mp, mr].map(m => kv(m.name, `${num(m.teff, 0)} K · ${num(m.logg, 1)} · ${num(m.feh)}`))));
  }

  // ------------------------------------------------------------------------------------------------ coefficients lesson
  // DR4 XP spectra are delivered as coefficients: flux(λ) = Σ_i a_i φ_i(λ) (BP: 51 terms). φ_i are the GaiaXPy DR4
  // basis functions after the instrument model, scaled to max |φ_i| = 1; a_i are normalized to the 500–550 nm median.
  function renderCoeffs(C, R) {
    const CS = COEF.stars, NB = COEF.phi.length, j0 = COEF.lam[0] - LAM[0], nl = COEF.phi[0].length;
    const st = S.coef || (S.coef = { star: 'emp', k: 3, mode: 'build', y: 'val' });
    if (!CS.some(c => c.key === st.star)) st.star = CS[0].key;
    const ref = CS.find(c => c.key === 'mr');
    const pad = arr => { const o = new Array(NL).fill(null); for (let j = 0; j < nl; j++) if (j0 + j < NL) o[j0 + j] = arr[j]; return o; };
    const sumTo = (a, k) => { const o = new Float64Array(nl); for (let i = 0; i < k; i++) { const ai = a[i], ph = COEF.phi[i]; for (let j = 0; j < nl; j++) o[j] += ai * ph[j]; } return Array.from(o); };
    const cap = {
      title: 'From coefficients to spectrum',
      lead: 'Gaia does not send down a spectrum. For each star it sends 51 numbers for BP (and 55 for RP): coefficients that multiply fixed basis functions. Add the terms one by one to watch the spectrum appear.',
      more: 'Each basis function φ_i is a fixed curve, the same for every star; only the coefficients a_i differ. The spectrum is their weighted sum, f(λ) = Σ a_i φ_i(λ). The first few terms set the overall shape and slope, the next ten or so add the broad dips (Ca II H&K, the G band), and the high-order terms add fine detail and noise. The curves shown are GaiaXPy’s DR4 basis functions after the instrument model (dispersion and response), so a coefficient of 1 adds exactly that curve. BP only; RP works the same way. Coefficients and curves are scaled so that the sum is the flux divided by its median at 500–550 nm, as in the rest of this viewer.',
    };
    C.append(h('div', { class: 'lhead' }, h('h1', null, cap.title, info(cap.more))), h('p', { class: 'lead' }, cap.lead));
    const segStar = h('div', { class: 'seg' }, ...CS.map(c => h('button', { class: c.key === st.star ? 'on' : '', onclick: () => { st.star = c.key; renderLearn(); } }, `${c.label} ${num(c.feh)}`)));
    const segMode = h('div', { class: 'seg' }, ...[['build', 'Build up'], ['diff', 'Versus metal-rich']].map(([k, lab]) => h('button', { class: k === st.mode ? 'on' : '', onclick: () => { st.mode = k; renderLearn(); } }, lab)));
    C.append(h('div', { class: 'gbar' }, h('span', { class: 'lab' }, 'Star'), segStar, h('span', { style: 'flex:1' }), segMode));
    const star = CS.find(c => c.key === st.star);
    const diff = st.mode === 'diff' && star !== ref;
    const A = diff ? star.a.map((v, i) => v - ref.a[i]) : star.a;
    const EA = diff ? star.ea.map((v, i) => Math.hypot(v, ref.ea[i])) : star.ea;
    const full = sumTo(A, NB);
    // ---- spectrum card
    const card = h('div', { class: 'card flat' }), el = h('div', { class: 'spec' }), legend = h('div', { class: 'legend' });
    card.append(h('div', { class: 'card-h' }, legend, h('span', { class: 'sp' }), info('Top: the sum of the first k terms (black) against the full sum of all 51 (gray). Bottom: the term just added, a_k φ_k (orange), what is still missing, full − partial (dark gray), and the ±1σ noise of the full spectrum (light gray). Once the missing part stays inside the noise lines, the remaining terms only add detail at the noise level. Drag to zoom; double-click to reset.')), el);
    const step = h('div', { class: 'stepper coef' });
    card.append(step);
    C.append(card);
    const ch = new SpecChart(el, { def: [340, 640], view: [340, 640], h: 280, rh: 110, ylab: diff ? 'Δ flux (star − metal-rich)' : 'Flux / median 500–550 nm' });
    // ---- coefficient + basis cards
    const cbar = h('div'), cbas = h('div');
    const segY = h('div', { class: 'seg' }, ...[['val', 'Value'], ['snr', 'S/N']].map(([k, lab]) => h('button', { class: k === st.y ? 'on' : '', onclick: () => { st.y = k; segY.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === lab)); drawBars(); } }, lab)));
    C.append(h('div', { class: 'grid2 even' },
      h('div', { class: 'card' }, h('div', { class: 'card-h nw' }, h('h2', null, diff ? 'Coefficient differences' : 'Coefficients'), h('span', { class: 'sp' }), segY,
        info('One bar per coefficient, in the order Gaia stores them. Black: included in the sum so far; orange: the newest term; gray: not yet added. Whiskers: ±1σ. "S/N" shows |a_i| / σ_i: only a handful of coefficients are individually significant, yet together the rest still shape the spectrum. Click a bar to jump to it.')), cbar),
      h('div', { class: 'card' }, h('div', { class: 'card-h nw' }, h('h2', null, 'Basis function'), h('span', { class: 'sp' }), info('The fixed curve φ_k for the newest term, the same for every star. Its coefficient sets how much of it is added (negative = subtracted). Gray: the previous two basis functions.')), cbas)));
    const sig = d3.range(nl).map(j => { let v = 0; for (let i = 0; i < NB; i++) v += (EA[i] * COEF.phi[i][j]) ** 2; return Math.sqrt(v); });
    const rmsSig = Math.sqrt(d3.mean(sig, v => v * v));
    const rmsMiss = k => { const p = sumTo(A, k); return Math.sqrt(d3.mean(full, (v, j) => (v - p[j]) ** 2)); };
    const kNoise = d3.range(1, NB + 1).find(k => rmsMiss(k) < rmsSig) || NB;
    function update() {
      const k = st.k, part = sumTo(A, k), term = COEF.phi[k - 1].map(v => A[k - 1] * v);
      const series = [];
      if (diff) {
        series.push({ id: 'full', f: pad(full), color: css('--ctx'), w: 3, label: 'all 51 terms', tip: 'Full difference (51 terms)' });
        series.push({ id: 'part', f: pad(part), color: css('--ink'), w: 2, label: `first ${k}`, strong: true, primary: true, tip: `Sum of the first ${k} terms` });
      } else {
        series.push({ id: 'full', f: pad(full), color: css('--ctx'), w: 3.2, label: 'all 51 terms', tip: 'Full spectrum (51 terms)' });
        series.push({ id: 'part', f: pad(part), color: css('--ink'), w: 2, label: `first ${k}`, strong: true, primary: true, tip: `Sum of the first ${k} terms` });
      }
      ch.set({ series, bands: [[385, 405, 'Ca II H&K'], [425, 435, 'CH G band']], resid: { series: [
        { f: pad(sig), color: css('--ctx'), w: 1, label: 'noise ±1σ', tip: '+1σ (from the coefficient errors)' },
        { f: pad(sig.map(v => -v)), color: css('--ctx'), w: 1, tip: '−1σ' },
        { f: pad(full.map((v, j) => v - part[j])), color: css('--ink3'), w: 1.4, label: 'missing', tip: 'full − partial' },
        { f: pad(term), color: css('--m2'), w: 1.8, label: `term ${k}`, tip: `a_${k} φ_${k}` }], label: 'terms', min: 0.01, dp: 3 } });
      legend.innerHTML = '';
      legend.append(h('span', null, h('i', { class: 'thick', style: `--c:${css('--ink')}` }), `First ${k} of ${NB} terms`),
        h('span', null, h('i', { class: 'thick', style: `--c:${css('--ctx')}` }), `All ${NB}`),
        h('span', null, h('i', { style: `--c:${css('--m2')}` }), `Term ${k}: a = ${sgn(A[k - 1], 3)}`));
      drawStep(); drawBars(); drawBasis();
    }
    function drawStep() {
      step.innerHTML = '';
      const sl = h('input', { type: 'range', min: 1, max: NB, value: st.k, class: 'kslider', 'aria-label': 'Number of terms', oninput: e => { st.k = +e.target.value; update(); } });
      const play = h('button', { class: 'pb', onclick: () => { if (playT) { clearInterval(playT); playT = null; play.textContent = 'Play'; } else { if (st.k >= NB) st.k = 1; playT = setInterval(() => { if (st.k >= NB) { clearInterval(playT); playT = null; update(); return; } st.k++; update(); }, 380); play.textContent = 'Pause'; } } }, playT ? 'Pause' : 'Play');
      step.append(h('button', { class: 'pb', onclick: () => go(-1), tip: 'One term fewer (←)' }, '‹'), sl, h('button', { class: 'pb', onclick: () => go(1), tip: 'One term more (→)' }, '›'), play,
        h('span', { class: 'kval', html: `<b>${st.k}</b> of ${NB} terms · missing ${num(rmsMiss(st.k), 3)} rms ${rmsMiss(st.k) < rmsSig ? '<b>&lt; noise</b>' : `&gt; noise ${num(rmsSig, 3)}`}` }));
    }
    function drawBars() {
      cbar.innerHTML = '';
      const m = { l: 46, r: 8, t: 14, b: 32 }, { svg, W, H } = frame(cbar, 250, m);
      const x = d3.scaleBand().domain(d3.range(NB)).range([m.l, W - m.r]).padding(0.18);
      const snr = st.y === 'snr';
      const val = i => snr ? Math.abs(A[i]) / EA[i] : A[i];
      const vs = d3.range(NB).map(val);
      const y = snr ? d3.scaleLog().domain([0.1, Math.max(10, d3.max(vs) * 1.3)]).range([H - m.b, m.t]).clamp(true)
        : d3.scaleSymlog().constant(0.01).domain([Math.min(0, d3.min(vs)) * 1.2, Math.max(0, d3.max(vs)) * 1.2]).range([H - m.b, m.t]);
      const ticks = snr ? [0.1, 1, 5, 10, 100, 1000].filter(t => t <= y.domain()[1]) : [-1, -0.1, 0, 0.1, 1].filter(t => t >= y.domain()[0] && t <= y.domain()[1]);
      for (const t of ticks) {
        svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', t === 0 || (snr && t === 5) ? css('--axis') : css('--grid')).attr('stroke-dasharray', snr && t === 5 ? '3 3' : null);
        svg.append('text').attr('x', m.l - 6).attr('y', y(t) + 4).attr('text-anchor', 'end').text(snr ? String(t) : num(t, Math.abs(t) < 1 && t !== 0 ? 1 : 0));
      }
      if (snr) svg.append('text').attr('x', W - m.r).attr('y', y(5) - 4).attr('text-anchor', 'end').style('fill', css('--ink3')).text('S/N 5');
      const ax = svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues([0, 9, 19, 29, 39, 49]).tickFormat(i => i + 1).tickSize(3));
      ax.select('.domain').attr('stroke', css('--axis')); ax.selectAll('line').attr('stroke', css('--axis')); ax.selectAll('text').style('fill', css('--ink2'));
      svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 2).attr('text-anchor', 'middle').text('Coefficient number i');
      svg.append('text').attr('transform', `translate(10,${(m.t + H - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(snr ? '|a_i| / σ_i' : (diff ? 'Δa_i' : 'a_i'));
      const y0 = snr ? H - m.b : y(0);
      for (let i = 0; i < NB; i++) {
        const v = vs[i], col = i === st.k - 1 ? css('--m2') : i < st.k ? css('--ink') : css('--ctx');
        const yv = y(snr ? Math.max(0.1, v) : v);
        const g = svg.append('g').style('cursor', 'pointer').on('click', () => { st.k = i + 1; update(); })
          .attr('data-tip', `<b>Coefficient ${i + 1}</b><br>${diff ? 'Δa' : 'a'} = ${sgn(A[i], 4)} ± ${num(EA[i], 4)} · S/N ${num(Math.abs(A[i]) / EA[i], 1)}`);
        g.append('rect').attr('x', x(i) - 1).attr('width', x.bandwidth() + 2).attr('y', m.t).attr('height', H - m.b - m.t).attr('fill', 'transparent');
        g.append('rect').attr('x', x(i)).attr('width', x.bandwidth()).attr('y', Math.min(yv, y0)).attr('height', Math.max(1, Math.abs(yv - y0))).attr('rx', 1.5).attr('fill', col);
        if (!snr) g.append('line').attr('x1', x(i) + x.bandwidth() / 2).attr('x2', x(i) + x.bandwidth() / 2).attr('y1', y(A[i] - EA[i])).attr('y2', y(A[i] + EA[i])).attr('stroke', css('--ink2')).attr('stroke-width', 1);
      }
    }
    function drawBasis() {
      cbas.innerHTML = '';
      const m = { l: 40, r: 8, t: 14, b: 32 }, { svg, W, H } = frame(cbas, 250, m);
      const x = d3.scaleLinear().domain(COEF.lam).range([m.l, W - m.r]), y = d3.scaleLinear().domain([-1.05, 1.05]).range([H - m.b, m.t]);
      axes(svg, x, y, W, H, m, { ny: 4, dy: 1, nx: 6, xl: 'Wavelength (nm)' });
      svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0)).attr('stroke', css('--axis'));
      const ln = d3.line().x((v, j) => x(COEF.lam[0] + j)).y(v => y(v));
      for (const kk of [st.k - 2, st.k - 1]) if (kk >= 1) svg.append('path').attr('d', ln(COEF.phi[kk - 1])).attr('fill', 'none').attr('stroke', css('--ctx')).attr('stroke-width', 1.2);
      svg.append('path').attr('d', ln(COEF.phi[st.k - 1])).attr('fill', 'none').attr('stroke', css('--m2')).attr('stroke-width', 2);
      svg.append('text').attr('x', W - m.r).attr('y', m.t + 10).attr('text-anchor', 'end').style('fill', css('--ink')).style('font-weight', 600).text(`φ_${st.k} · coefficient ${sgn(A[st.k - 1], 3)}`);
    }
    function go(d) { st.k = Math.max(1, Math.min(NB, st.k + d)); update(); }
    renderLearn.go = go;
    // ---- side panel
    const steps = [['1', 'Coefficients', 'Gaia fits each star’s BP and RP data with a fixed set of basis functions and stores only the weights.'],
      ['2', 'Basis functions', 'The same curves for every star. The first ones are smooth and broad; later ones wiggle faster.'],
      ['3', 'Sum', 'Weight each curve by its coefficient and add them up: that is the spectrum the rest of this viewer shows.'],
      ['4', 'Noise', 'Each coefficient has an error. High-order terms are mostly noise, which is why XP noise looks like smooth wiggles rather than pixel-to-pixel scatter.']];
    R.append(h('div', { class: 'sec' }, sec('How it works'), ...steps.map(([n, t, d]) => h('div', { class: 'stepx' }, h('span', { class: 'num' }, n), h('div', null, h('b', null, t), h('p', null, d))))));
    const tb = h('table', { class: 'mem' }, h('tr', null, h('th', null, 'Star'), h('th', null, 'Teff'), h('th', null, 'log g'), h('th', { class: 'v' }, '[Fe/H]'), h('th', null, 'S/N')));
    for (const c of CS) tb.append(h('tr', { class: c.key === st.star ? 'on' : '', onclick: () => { st.star = c.key; renderLearn(); } },
      h('td', { tip: `<p><b>${c.name}</b></p><p>G ${num(c.G)} · DR3 ${c.dr3}</p><p style="color:var(--ink2)">${c.ref}</p>` }, h('span', { class: 'nm' }, c.name)),
      h('td', null, num(c.teff, 0)), h('td', null, num(c.logg, 1)), h('td', { class: 'v' }, num(c.feh)), h('td', null, num(c.snr, 0))));
    R.append(h('div', { class: 'sec' }, sec('The four giants', 'Real DR4 XP coefficients of four high-resolution-labeled giants with similar Teff and log g and low reddening.'), tb));
    const nSig = star.a.filter((v, i) => Math.abs(v) / star.ea[i] > 5).length;
    R.append(h('div', { class: 'sec' }, sec('This star'),
      kv('Coefficients with S/N > 5', `${nSig} of ${NB}`),
      kv('Terms until the rest is noise', String(kNoise), 'Smallest k for which the part still missing (full − first k terms) has a smaller rms over 340–640 nm than the 1σ noise of the full spectrum. Terms beyond this change the spectrum by less than its errors.'),
      kv('Gaia “relevant bases”', String(star.nrel), 'bp_n_relevant_bases from the DR4 table: how many basis functions Gaia considered well constrained for this source.')));
    requestAnimationFrame(update);
  }

  // galleries: every UMP / a spread of EMPs, arranged by one parameter
  const GBY = [['teff', 'Teff', m => m.teff, v => `${num(v, 0)} K`], ['logg', 'log g', m => m.logg, v => `log g ${num(v, 1)}`], ['ebv', 'E(B−V)', m => m.ebv, v => `E(B−V) ${num(v, 2)}`],
    ['snr', 'S/N', m => m.snr, v => `S/N ${num(v, 0)}`], ['feh', '[Fe/H]', m => m.feh, v => `[Fe/H] ${num(v)}`], ['cfe', '[C/Fe]', m => m.cfe, v => `[C/Fe] ${sgn(v, 1)}`]];
  const GTXT = {
    ump: { title: 'Ultra metal-poor stars', lead: 'Every star with a high-resolution [Fe/H] ≤ −4 and a DR4 XP spectrum. Arrange them by one parameter to see what it does at the lowest metallicities.',
      more: 'High-resolution labels from the hires label table (including 2024–26 literature additions and [Fe/H] upper limits, marked "<"). Variable stars (V* names) are left out. Gray line in each tile: the median spectrum of the set. Amber "!": RUWE > 1.4, a poor XP fit or an upper limit.' },
    emp: { title: 'Extremely metal-poor stars', lead: 'Thirty-six stars with −4 < [Fe/H] ≤ −3 picked to span Teff, log g, E(B−V) and S/N. Arrange them by one parameter.',
      more: `Chosen by farthest-point sampling in (Teff, log g, E(B−V), log S/N) from ${GAL ? GAL.n_emp_pool : '–'} EMP stars with χ²/dof < 3 and XP S/N ≥ 30. Carbon-enhanced stars are included as they fall. Gray line in each tile: the median spectrum of the set.` },
  };
  function renderGallery(C, R, key) {
    renderLearn.go = null;
    const mem = GAL[key], T = GTXT[key], G = S.gal;
    if (!GBY.some(b => b[0] === G.by)) G.by = 'teff';
    const [byK, byLab, byV, byF] = GBY.find(b => b[0] === G.by);
    const order = mem.map((m, i) => i).sort((a, b) => { const va = byV(mem[a]), vb = byV(mem[b]); return (ok(va) ? va : 1e9) - (ok(vb) ? vb : 1e9); });
    const off = new Set(G.off[key] || []);                     // unchecked star names (hidden from grid and overlay)
    const vis = order.filter(i => !off.has(mem[i].name));
    if (G.sel[key] == null || G.sel[key] >= mem.length || !vis.includes(G.sel[key])) G.sel[key] = vis.length ? vis[0] : order[0];
    const setOff = names => { G.off[key] = names; saveState(); renderLearn(); };
    C.append(h('div', { class: 'lhead' }, h('h1', null, T.title, info(T.more))), h('p', { class: 'lead' }, T.lead));
    const segBy = h('div', { class: 'seg' }, ...GBY.map(([k, lab]) => h('button', { class: k === G.by ? 'on' : '', onclick: () => { G.by = k; saveState(); renderLearn(); } }, lab)));
    const segMode = h('div', { class: 'seg' }, ...[['grid', 'Grid'], ['overlay', 'Overlay']].map(([k, lab]) => h('button', { class: k === G.mode ? 'on' : '', onclick: () => { G.mode = k; saveState(); renderLearn(); } }, lab)));
    const segR = h('div', { class: 'seg' }, ...[['blue', 'Blue end'], ['full', 'Full']].map(([k, lab]) => h('button', { class: k === G.range ? 'on' : '', onclick: () => { G.range = k; saveState(); renderLearn(); } }, lab)));
    const vals = mem.map(byV).filter(ok), vmin = d3.min(vals), vmax = d3.max(vals);
    const cscale = v => ok(v) ? d3.interpolateLab(css('--g0'), css('--g1'))(vmax > vmin ? (v - vmin) / (vmax - vmin) : 0.5) : css('--ctx');
    const cbar = h('span', { class: 'cbar' }, byF(vmin), h('i'), byF(vmax));
    C.append(h('div', { class: 'gbar' }, h('span', { class: 'lab' }, 'Arrange by'), segBy, h('span', { style: 'flex:1' }), G.mode === 'overlay' ? cbar : null, segR, segMode));
    const view = G.range === 'blue' ? [340, 600] : [340, 700];
    const i0 = view[0] - LAM[0], i1 = view[1] - LAM[0];
    const med = LAM.map((l, i) => d3.median(mem, m => m.f[i]));
    const flag = m => [m.ul ? '[Fe/H] is an upper limit' : null, m.ruwe > 1.4 ? `RUWE ${num(m.ruwe)}` : null, m.chi2 ? null : 'poor XP fit (χ²/dof ≥ 3)'].filter(Boolean);
    const tipOf = m => `<p><b>${m.name}</b></p><p>[Fe/H] ${m.ul ? '< ' : ''}${num(m.feh)} · Teff ${num(m.teff, 0)} K · log g ${num(m.logg, 1)}</p><p>E(B−V) ${num(m.ebv, 2)} · [C/Fe] ${ok(m.cfe) ? (m.cfe_ul ? '< ' : '') + sgn(m.cfe, 1) : '–'} · XP S/N ${num(m.snr, 0)} · G ${num(m.G, 1)}</p>${flag(m).length ? `<p style="color:var(--ink2)">${flag(m).join(' · ')}</p>` : ''}<p style="color:var(--ink3)">${m.ref}</p>`;
    const table = h('table', { class: 'mem' });
    const pick = i => { G.sel[key] = i; saveState(); mark(); };
    let mark = () => {};
    if (G.mode === 'grid') {
      const grid = h('div', { class: 'ggrid' });
      C.append(grid);
      const allf = [];
      for (const m of mem) for (let i = i0; i <= i1; i++) if (m.f[i] != null) allf.push(m.f[i]);
      allf.sort(d3.ascending);
      const lo = d3.quantileSorted(allf, 0.005) - 0.03, hi = d3.quantileSorted(allf, 0.985) + 0.03;   // robust: one odd star cannot flatten the rest
      const tiles = [];
      if (!vis.length) grid.append(h('div', { class: 'empty' }, 'No stars checked. Use All or the check boxes in the list.'));
      requestAnimationFrame(() => {
        for (const i of vis) {
          const m = mem[i];
          const tile = h('div', { class: 'tile', tip: tipOf(m), onclick: () => pick(i) },
            h('div', { class: 'th' }, h('b', null, (byK === 'feh' && m.ul ? '< ' : '') + (ok(byV(m)) ? byF(byV(m)) : `${byLab} –`), flag(m).length ? h('span', { class: 'fl' }, '!') : null), h('span', null, m.name)));
          grid.append(tile); tiles.push([i, tile]);
          const W = tile.clientWidth - 18, Hh = 84;
          const x = d3.scaleLinear().domain(view).range([0, W]), y = d3.scaleLinear().domain([lo, hi]).range([Hh - 2, 2]).clamp(true);
          const svg = d3.select(tile).append('svg').attr('width', W).attr('height', Hh);
          const ln = d3.line().defined((v, j) => v != null && j >= i0 && j <= i1).x((v, j) => x(LAM[j])).y(v => y(v));
          svg.append('rect').attr('x', x(385)).attr('width', x(405) - x(385)).attr('y', 0).attr('height', Hh).attr('fill', css('--band'));
          svg.append('path').attr('d', ln(med)).attr('fill', 'none').attr('stroke', css('--ctx')).attr('stroke-width', 1.2);
          svg.append('path').attr('d', ln(m.f)).attr('fill', 'none').attr('stroke', css('--ink')).attr('stroke-width', 1.4).attr('stroke-linejoin', 'round');
        }
        mark();
      });
      mark = () => { for (const [i, t] of tiles) t.classList.toggle('on', i === G.sel[key]); drawTable(); };
      C.append(h('div', { class: 'hint', style: 'margin-top:10px' }, `Each tile: ${view[0]}–${view[1]} nm, same flux scale for all. Shaded: Ca II H&K. Hover for parameters; click to select.`));
    } else {
      const card = h('div', { class: 'card flat' }), el = h('div', { class: 'spec' });
      card.append(el); C.append(card);
      const ch = new SpecChart(el, { def: view, view, h: 420, rh: 0 });
      mark = () => {
        const sel = G.sel[key];
        if (!vis.length) { ch.set({ series: [], bands: [] }); drawTable(); return; }
        const series = vis.filter(i => i !== sel).map(i => ({ id: 'g' + i, f: mem[i].f, color: cscale(byV(mem[i])), w: 1.2, tip: `${mem[i].name} · ${byF(byV(mem[i]))}` }));
        const a = mem[sel];
        series.push({ id: 'sel', f: a.f, e: a.e, band: true, color: css('--ink'), w: 2.4, label: a.name.slice(0, 16), strong: true, primary: true, tip: `${a.name} · ${byF(byV(a))}` });
        ch.set({ series, bands: [[385, 405, 'Ca II H&K'], [425, 435, 'CH G band']] });
        drawTable();
      };
      requestAnimationFrame(mark);
      C.append(h('div', { class: 'hint', style: 'margin-top:4px' }, `Line color: ${byLab} (light = low, dark = high). Black with σ band: the selected star.`));
    }
    function drawTable() {
      table.innerHTML = '';
      const cols = [['teff', 'Teff', m => num(m.teff, 0)], ['logg', 'log g', m => num(m.logg, 1)], ['feh', '[Fe/H]', m => (m.ul ? '<' : '') + num(m.feh)], ['ebv', 'E(B−V)', m => num(m.ebv, 2)], ['cfe', '[C/Fe]', m => ok(m.cfe) ? sgn(m.cfe, 1) : '–'], ['snr', 'S/N', m => num(m.snr, 0)]];
      table.append(h('tr', null, h('th', null, ''), h('th', null, 'Star'), ...cols.map(([k, lab]) => h('th', { class: k === byK ? 'v' : '' }, lab))));
      for (const i of order) {
        const m = mem[i], on = !off.has(m.name);
        const cb = h('input', { type: 'checkbox', class: 'ck', 'aria-label': `Show ${m.name}`, onclick: e => {
          e.stopPropagation(); const n = new Set(off); if (on) n.add(m.name); else n.delete(m.name); setOff([...n]); } });
        cb.checked = on;
        table.append(h('tr', { class: (i === G.sel[key] && on ? 'on' : '') + (on ? '' : ' off'), onclick: () => { if (on) pick(i); } },
          h('td', { class: 'ckc' }, cb),
          h('td', { tip: tipOf(m) }, h('span', { class: 'sw', style: `--c:${G.mode === 'overlay' ? cscale(byV(m)) : css('--ink')}` }), h('span', { class: 'nm' }, m.name)),
          ...cols.map(([k, , f]) => h('td', { class: k === byK ? 'v' : '' }, f(m)))));
      }
    }
    const allB = h('button', { class: 'link', onclick: () => setOff([]) }, 'All');
    const noneB = h('button', { class: 'link', onclick: () => setOff(mem.map(m => m.name)) }, 'None');
    R.append(h('div', { class: 'sec' }, sec(`${vis.length} of ${mem.length} shown, by ${byLab}`, T.more, h('span', { class: 'ckall' }, allB, noneB)), table,
      h('div', { class: 'hint', style: 'margin-top:8px' }, 'Check boxes choose which stars are drawn. Click a row to select it.')));
    drawTable();
  }

  // ------------------------------------------------------------------------------------------------ night settings
  const NBTN = $('#nightBtn'), NPOP = $('#nightPop');
  function nightLabels() {
    NBTN.innerHTML = `${nightName()} <b>${hm(N.t_start)}–${hm(N.t_end)}</b> · S/N <b>${N.snr}</b>`;
    $('#tabs [data-tab="dec10"]').textContent = `${nightName()} night`;
  }
  function applyNight(patch) {
    Object.assign(NS, patch);
    try { localStorage.setItem('mpv.night.v1', JSON.stringify(NS)); } catch (e) { /* private mode */ }
    recompute(); nightLabels(); fillNightPop(); clock(); render();
  }
  function fillNightPop() {
    NPOP.innerHTML = '';
    const preset = ok(NS.end) ? '' : NS.start === 'twi' && NS.len === 'twi' ? 'full' : NS.start === 'twi' && NS.len === 'mid' ? 'first' : NS.start === 'mid' && NS.len === 'twi' ? 'second' : '';
    const date = h('input', { type: 'date', value: N.date, onchange: e => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) applyNight({ date: e.target.value, end: null }); } });
    const start = h('input', { type: 'time', step: 60, value: hm(N.t_start), onchange: e => {
      const [H, Mi] = e.target.value.split(':').map(Number); if (!ok(H) || !ok(Mi)) return;
      let t = H + Mi / 60; if (t < 12) t += 24;                            // after midnight = next morning
      applyNight({ start: t, len: NS.len === 'mid' || NS.len === 'twi' ? NS.len : +NS.len });
    } });
    const len = h('input', { type: 'number', min: 0, max: 14, step: 0.25, value: (N.t_end - N.t_start).toFixed(2), onchange: e => { const v = +e.target.value; if (ok(v) && v >= 0) applyNight({ len: Math.min(14, v), end: null }); } });
    const snr = h('input', { type: 'number', min: 5, max: 300, step: 5, value: N.snr, onchange: e => { const v = +e.target.value; if (ok(v) && v >= 1) applyNight({ snr: Math.round(v) }); } });
    const seg = h('div', { class: 'seg' }, ...[['full', 'Full', { start: 'twi', len: 'twi' }], ['first', '1st half', { start: 'twi', len: 'mid' }], ['second', '2nd half', { start: 'mid', len: 'twi' }]]
      .map(([k, lab, p]) => h('button', { class: preset === k ? 'on' : '', onclick: () => applyNight(Object.assign({ end: null }, p)) }, lab)));
    const row = (lab, ...c) => h('label', { class: 'nrow' }, h('span', { class: 'lab' }, lab), h('span', { class: 'ctl' }, ...c));
    NPOP.append(
      h('div', { class: 'nhead' }, h('b', null, 'Night'), info(`Las Campanas, Chile local time (${N.tz}, UT${N.utc_off}). The window (start + length) and the S/N target set the exposure plan, “fits”, the night list and its ranks, and the airmass charts. Halves split at the midpoint between the nautical twilights (sun 12° down); Carnegie’s split can differ by a few minutes (Dec 10: 01:32, the default). Exposures: S/N per pixel at 4000 Å from Gaia G (see “Observing with MIKE”). Saved in this browser only.`)),
      row('Date (evening)', date),
      row('Start', start),
      row('Length', len, h('span', { class: 'unit' }, 'h')),
      h('div', { class: 'nrow' }, h('span', { class: 'lab' }), seg),
      row('S/N at 4000 Å', snr),
      h('div', { class: 'nfoot' }, h('span', null, `Twilight ${hm(N.tw[0])}–${hm(N.tw[1])} · ${DEC10.length} stars fit`),
        h('button', { class: 'link', onclick: () => applyNight(Object.assign({}, NDEF)) }, 'Reset')));
  }
  NPOP.addEventListener('click', e => e.stopPropagation());     // presets rebuild the panel, so the clicked node is gone by the time the document sees it
  NBTN.addEventListener('click', e => { e.stopPropagation(); NPOP.hidden = !NPOP.hidden; if (!NPOP.hidden) fillNightPop(); });
  document.addEventListener('click', e => { if (!NPOP.hidden && !NPOP.contains(e.target) && e.target !== NBTN && !NBTN.contains(e.target)) NPOP.hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') NPOP.hidden = true; });
  nightLabels();

  // ------------------------------------------------------------------------------------------------ routing, keys, theme
  function setHash() {
    const id = S.tab === 'learn' ? S.lesson : S.sel[S.tab];
    history.replaceState(null, '', `#${S.tab}/${id}`);
  }
  function readHash() {
    const [t, id] = location.hash.slice(1).split('/');
    if (['ranked', 'dec10', 'learn'].includes(t)) {
      S.tab = t;
      if (t === 'learn' && id) S.lesson = id;
      else if (id && BYID.has(id)) S.sel[t] = id;
    }
  }
  function render() {
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
    document.querySelectorAll('#theme button').forEach(b => b.classList.toggle('on', b.dataset.theme === document.documentElement.dataset.theme));
    renderStarTab.fill = null; renderStarTab.rows = null;
    if (S.tab === 'learn') renderLearn(); else renderStarTab();
    setHash();
  }
  document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; saveState(); render(); }));
  document.querySelectorAll('#theme button').forEach(b => b.addEventListener('click', () => {
    document.documentElement.dataset.theme = b.dataset.theme;
    try { localStorage.setItem('mpv.theme', b.dataset.theme); } catch (e) { /* ignore */ }
    render();
  }));
  document.addEventListener('keydown', e => {
    if ((e.target.matches && e.target.matches('input, textarea')) || e.metaKey || e.ctrlKey) return;
    if (e.key === '1' || e.key === '2' || e.key === '3') { S.tab = ['ranked', 'dec10', 'learn'][+e.key - 1]; saveState(); render(); return; }
    if (S.tab === 'learn') {
      if (renderLearn.go && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { renderLearn.go(e.key === 'ArrowRight' ? 1 : -1); e.preventDefault(); }
      return;
    }
    if (e.key === '[' && renderStarTab.fold) { renderStarTab.fold(); return; }
    if (['ArrowDown', 'ArrowUp', 'j', 'k'].includes(e.key) && renderStarTab.rows) {
      const ids = [...renderStarTab.rows.querySelectorAll('.row')].map(r => r.dataset.id);
      const i = ids.indexOf(S.sel[S.tab]);
      const n = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1)))];
      if (n) { renderStarTab.select(n, true); e.preventDefault(); }
    }
    if (e.key === '0' && chart) chart.setView([350, 560]);
  });
  let rsT = null, lastW = innerWidth;
  addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 30) { lastW = innerWidth; if (S.tab !== 'learn' && renderStarTab.select) renderStarTab.select(S.sel[S.tab]); else if (S.tab === 'learn') renderLearn(); } }, 250); });
  if (!['light', 'dark', 'red'].includes(document.documentElement.dataset.theme)) document.documentElement.dataset.theme = 'light';
  readHash();
  rebuildTeam();
  migrateOld();
  render();
  clock();
  syncTeam();
  setInterval(syncTeam, 30000);
  addEventListener('online', syncTeam);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncTeam(); });
  setInterval(() => {
    clock();
    if (S.tab !== 'learn') {
      if (renderStar.redrawTonight) renderStar.redrawTonight();
      if (S.tab === 'dec10' && renderStarTab.fill) renderStarTab.fill();
    }
  }, 60000);
})();
