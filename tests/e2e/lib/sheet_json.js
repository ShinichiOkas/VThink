// Prints a saved sheet (<data-dir>/sheets/<id>.yjs) as JSON: {<map name>: <map>.toJSON(), ...} for the given map names.
//   node tests/e2e/lib/sheet_json.js <file.yjs> nodes,contents,edges,...
// Used by tests/e2e/lib/saved.py to see whether the file on disk holds what a page shows. Prints null when the file
// is missing or cannot be read (yet).
'use strict';
const fs = require('fs');
const path = require('path');
const Y = require(path.join(__dirname, '..', '..', '..', 'node_modules', 'yjs'));

const [file, names] = process.argv.slice(2);
let out = null;
try {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fs.readFileSync(file));
  out = {};
  for (const k of String(names || '').split(',').filter(Boolean)) out[k] = doc.getMap(k).toJSON();
} catch (e) { out = null; }
process.stdout.write(JSON.stringify(out));
