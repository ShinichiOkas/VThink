// Unit test: a sheet keeps its content across save -> reopen even after an update whose earlier parts never arrived.
//
// The server receives updates the same way server/main.js does (y-protocols sync message, type 0), saves with
// server/sheetdata.js encode() to a file in a temporary folder, and reopens it with read(). It never listens on a port.
//
//   .tools\node\node.exe tests\unit\sheet_save.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const sheetData = require('../../server/sheetdata');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-sheet-save-'));
function saveTo(name, doc) {
  const file = path.join(TMP, name + '.yjs');
  fs.writeFileSync(file, sheetData.encode(doc));
  return file;
}
function reopen(file) {
  try { return { doc: sheetData.read(fs.readFileSync(file)).doc, err: null }; }
  catch (e) { return { doc: null, err: e.message }; }
}
function hasWaiting(doc) { return !!(doc.store.pendingStructs || doc.store.pendingDs); }
function keys(doc) { return Array.from(doc.getMap('nodes').keys()).sort(); }

// the server's Y.Doc with 10 boxes
function serverDoc() {
  const host = new Y.Doc();
  const n = host.getMap('nodes');
  host.transact(() => { for (let i = 0; i < 10; i++) { const m = new Y.Map(); m.set('text', 'box ' + i); n.set('n' + i, m); } });
  const server = new Y.Doc();
  Y.applyUpdate(server, Y.encodeStateAsUpdate(host));
  return server;
}
// a connected page that is in sync with the server; its updates are collected in order
function pageOf(server) {
  const page = new Y.Doc();
  Y.applyUpdate(page, Y.encodeStateAsUpdate(server));
  const ups = [];
  page.on('update', (u) => ups.push(u));
  return { page, ups };
}
// one sync message received by the server, as server/main.js handles it
function receive(server, update) {
  const e0 = encoding.createEncoder();
  encoding.writeVarUint(e0, 0);
  syncProtocol.writeUpdate(e0, update);
  const dec = decoding.createDecoder(encoding.toUint8Array(e0));
  decoding.readVarUint(dec);
  const reply = encoding.createEncoder();
  encoding.writeVarUint(reply, 0);
  syncProtocol.readSyncMessage(dec, reply, server, 'conn');
}
// a real change by another person, received by the server
function realChange(server, key) {
  const other = pageOf(server);
  other.page.getMap('nodes').set(key, new Y.Map());
  receive(server, other.ups[0]);
}

// --- 1. an update that depends on an earlier one the server never got, then a real change is saved, then reopen
{
  const server = serverDoc();
  const { page, ups } = pageOf(server);
  page.getMap('nodes').set('g1', new Y.Map());
  page.getMap('nodes').set('g2', new Y.Map());
  receive(server, ups[1]); // only the second one arrives
  check(hasWaiting(server), 'case 1: the server holds an update waiting for its earlier part');
  realChange(server, 'later');
  const file = saveTo('one', server);
  const r = reopen(file);
  check(r.err === null, 'case 1: the saved sheet opens without an error (' + r.err + ')');
  check(r.doc && r.doc.getMap('nodes').size === 11, 'case 1: reopened sheet has the 10 boxes + the later one (' + (r.doc ? keys(r.doc).length : 'none') + ')');
  check(r.doc && !hasWaiting(r.doc), 'case 1: nothing in the reopened sheet waits for missing parts');

  // the waiting part is not thrown away: once the earlier update arrives, both appear and are saved
  let fired = 0;
  server.on('update', () => fired++);
  receive(server, ups[0]);
  check(fired > 0 && server.getMap('nodes').has('g1') && server.getMap('nodes').has('g2'), 'case 1: when the earlier update arrives later, both boxes appear on the server');
  check(!hasWaiting(server), 'case 1: nothing waits any more');
  const r2 = reopen(saveTo('one-later', server));
  check(r2.err === null && r2.doc.getMap('nodes').size === 13, 'case 1: saved again and reopened: 13 boxes (' + (r2.doc ? r2.doc.getMap('nodes').size : r2.err) + ')');
}

// --- 2. a delete-only update for something the server never got, then a real change is saved, then reopen
{
  const server = serverDoc();
  const { page, ups } = pageOf(server);
  page.getMap('nodes').set('g1', new Y.Map());
  page.getMap('nodes').delete('g1');
  receive(server, ups[1]);
  check(hasWaiting(server), 'case 2: the server holds a delete waiting for its earlier part');
  realChange(server, 'later');
  const r = reopen(saveTo('two', server));
  check(r.err === null, 'case 2: the saved sheet opens without an error (' + r.err + ')');
  check(r.doc && r.doc.getMap('nodes').size === 11, 'case 2: reopened sheet has the 10 boxes + the later one');
}

// --- 3. a file written by an earlier version with waiting parts in it opens with what can be read
{
  const server = serverDoc();
  const { page, ups } = pageOf(server);
  page.getMap('nodes').set('g1', new Y.Map());
  page.getMap('nodes').set('g2', new Y.Map());
  receive(server, ups[1]);
  realChange(server, 'later');
  const file = path.join(TMP, 'three.yjs');
  fs.writeFileSync(file, Y.encodeStateAsUpdate(server)); // everything the doc holds, the waiting part included
  let res = null, err = null;
  try { res = sheetData.read(fs.readFileSync(file)); } catch (e) { err = e.message; }
  check(err === null, 'case 3: an older file with waiting parts opens (' + err + ')');
  check(res && res.doc.getMap('nodes').size === 11, 'case 3: with the 11 boxes that can be read');
  check(res && res.incomplete === true, 'case 3: read() says the file had parts that could not be placed');
  check(res && !hasWaiting(res.doc), 'case 3: the opened sheet does not carry the unplaceable parts');
}

// --- 4. a new sheet made from a page whose doc holds waiting parts (the page got them from the server) does not keep them
{
  const server = serverDoc();
  const { page, ups } = pageOf(server);
  page.getMap('nodes').set('g1', new Y.Map());
  page.getMap('nodes').set('g2', new Y.Map());
  receive(server, ups[1]);
  const late = new Y.Doc(); // a page that connects now: sync step 2 from the server
  Y.applyUpdate(late, Y.encodeStateAsUpdate(server, Y.encodeStateVector(late)));
  const file = path.join(TMP, 'four.yjs');
  fs.writeFileSync(file, sheetData.normalise(Y.encodeStateAsUpdate(late)));
  const r = reopen(file);
  check(r.err === null && r.doc.getMap('nodes').size === 10, 'case 4: the copied sheet opens with its 10 boxes (' + (r.doc ? r.doc.getMap('nodes').size : r.err) + ')');
}

// --- 5. a file that really cannot be read still throws (so the server moves it aside: s8_corrupt_sheet)
{
  const server = serverDoc();
  realChange(server, 'later');
  const full = sheetData.encode(server);
  let threw = 0;
  for (const cut of [0.25, 0.5, 0.75]) { try { sheetData.read(full.slice(0, Math.floor(full.length * cut))); } catch (e) { threw++; } }
  check(threw === 3, 'case 5: a file cut short cannot be read');
  let g = false;
  try { sheetData.read(Buffer.from('this is not a sheet at all, just some text in a file')); } catch (e) { g = true; }
  check(g, 'case 5: a file of plain text cannot be read');
}

// --- 6. a normal sheet: save -> reopen gives the same boxes, nothing waits
{
  const server = serverDoc();
  realChange(server, 'later');
  const before = keys(server);
  const r = reopen(saveTo('six', server));
  check(r.err === null && JSON.stringify(keys(r.doc)) === JSON.stringify(before), 'case 6: a normal sheet reopens with the same boxes');
  check(Buffer.compare(Buffer.from(sheetData.encode(server)), Buffer.from(Y.encodeStateAsUpdate(server))) === 0, 'case 6: a normal sheet is written byte for byte as before');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
