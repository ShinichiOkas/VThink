// A sheet's saved form (<data-dir>/sheets/<id>.yjs): how the server writes a Y.Doc to bytes and reads it back.
// Used by server/main.js (save / open / snapshots) and server/sheets.js (a new sheet made from given data).
//
// Yjs keeps an update whose earlier parts have not arrived yet "waiting" (doc.store.pendingStructs / pendingDs) and
// Y.encodeStateAsUpdate writes those waiting parts too. A file holding them cannot be opened complete. So the saved form
// is only what is placed in the document: a waiting part stays in memory (it is placed, and then saved, as soon as its
// earlier parts arrive - e.g. a page sending its offline changes right after it reconnects) but is never written.
'use strict';

const Y = require('yjs');

function hasWaiting(doc) { return !!(doc.store.pendingStructs || doc.store.pendingDs); }

// the bytes to write for the whole sheet: everything placed in the document, without parts still waiting for earlier ones
function encode(doc) {
  const store = doc.store;
  const ps = store.pendingStructs, pd = store.pendingDs;
  if (!ps && !pd) return Y.encodeStateAsUpdate(doc);
  store.pendingStructs = null; store.pendingDs = null;
  try { return Y.encodeStateAsUpdate(doc); }
  finally { store.pendingStructs = ps; store.pendingDs = pd; }
}

// a new Y.Doc holding the sheet in `bytes`; throws when the bytes cannot be read at all.
// `incomplete`: the bytes also held parts that cannot be placed (their earlier parts are not in the file - written by an older
// version). The doc opens with everything that can be read and does not keep those parts.
function read(bytes) {
  const doc = new Y.Doc();
  try { Y.applyUpdate(doc, bytes); }
  catch (e) { doc.destroy(); throw e; }
  const incomplete = hasWaiting(doc);
  if (incomplete) { doc.store.pendingStructs = null; doc.store.pendingDs = null; }
  return { doc, incomplete };
}

// sheet data given from outside (a page's 「複製」 etc.) in the form the server itself writes; throws when it cannot be read
function normalise(bytes) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    return encode(doc);
  } finally { doc.destroy(); }
}

module.exports = { encode, read, normalise, hasWaiting };
