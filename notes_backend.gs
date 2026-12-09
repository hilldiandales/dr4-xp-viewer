// Shared notes for the DR4 XP metal-poor candidate viewer.
// Setup (once, about 3 minutes):
//   1. Create a Google Sheet (any name). Extensions → Apps Script. Replace the code with this file. Save.
//   2. Deploy → New deployment → type "Web app". Execute as: Me. Who has access: Anyone. Deploy, authorize.
//   3. Copy the Web app URL (ends in /exec) into notes_config.js:  window.NOTES_URL = 'https://script.google.com/macros/s/…/exec';
// Every save in the viewer appends one row to the "notes" tab: time, star, name, tier, status, note.
// A person's latest row for a star is their current note; older rows are kept as history.
// To change this code later: Deploy → Manage deployments → edit → Version: New version (the URL stays the same).

const SHEET = 'notes';
const HEAD = ['ts_ms', 'time_utc', 'dr4_source_id', 'name', 'tier', 'status', 'note', 'cid'];

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.appendRow(HEAD);
    sh.setFrozenRows(1);
  }
  return sh;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// GET ?since=<ms>  ->  {rows: [...], now: <largest ts returned>}
function doGet(e) {
  const since = Number((e && e.parameter && e.parameter.since) || 0);
  const v = sheet_().getDataRange().getValues();
  const rows = [];
  let now = since;
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    const ts = Number(r[0]);
    if (!(ts > since)) continue;
    rows.push({ ts: ts, id: String(r[2]), name: String(r[3]), tier: String(r[4]), status: String(r[5]),
                note: String(r[6]), cid: String(r[7]) });
    if (ts > now) now = ts;
  }
  return out_({ rows: rows, now: now });
}

// POST body (text/plain JSON) {id, name, tier, status, note, cid}  ->  {ok: true, ts}
function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad JSON' }); }
  const id = String(d.id || '');
  const name = String(d.name || '').trim().slice(0, 60);
  if (!/^\d{6,20}$/.test(id)) return out_({ ok: false, error: 'bad star id' });
  if (!name) return out_({ ok: false, error: 'name required' });
  const tier = ['A', 'B', 'C'].indexOf(d.tier) >= 0 ? d.tier : '';
  const status = ['observed', 'skip'].indexOf(d.status) >= 0 ? d.status : '';
  const note = String(d.note || '').slice(0, 4000);
  const cid = String(d.cid || '').slice(0, 40);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getScriptProperties();
    let ts = Date.now();
    const last = Number(props.getProperty('last') || 0);
    if (ts <= last) ts = last + 1;                       // strictly increasing, so ?since= never skips a row
    props.setProperty('last', String(ts));
    // leading apostrophe = store as text (keeps 19-digit ids exact, stops "=..." being read as a formula)
    sheet_().appendRow([ts, new Date(ts).toISOString(), "'" + id, "'" + name, tier, status, "'" + note, "'" + cid]);
    return out_({ ok: true, ts: ts });
  } finally {
    lock.releaseLock();
  }
}
