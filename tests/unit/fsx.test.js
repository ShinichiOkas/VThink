// server/lib/fsx.js: a file is written whole or not at all, and nothing is left beside it.
// Runs alone: .tools/node/node.exe tests/unit/fsx.test.js   (exit 0 = pass, 1 = fail)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeAtomic, writeAtomicAsync } = require(path.join(__dirname, '..', '..', 'server', 'lib', 'fsx.js'));

let failed = 0;
function check(ok, what) { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-fsx-'));
  try {
    const f = path.join(dir, 'a.yjs');
    writeAtomic(f, Buffer.from('one'));
    check(fs.readFileSync(f, 'utf8') === 'one', 'a new file is written');
    writeAtomic(f, 'two');
    check(fs.readFileSync(f, 'utf8') === 'two', 'an existing file is replaced');
    await writeAtomicAsync(f, 'three');
    check(fs.readFileSync(f, 'utf8') === 'three', 'the async form replaces it too');
    check(fs.readdirSync(dir).join() === 'a.yjs', 'nothing is left beside the file (' + fs.readdirSync(dir).join() + ')');

    // the rename fails: the error reaches the caller, the old file stays, the side file is gone
    const real = fs.renameSync;
    fs.renameSync = () => { throw Object.assign(new Error('in use'), { code: 'EBUSY' }); };
    let err = null;
    try { writeAtomic(f, 'four'); } catch (e) { err = e; } finally { fs.renameSync = real; }
    check(err && err.code === 'EBUSY', 'a failed rename is thrown to the caller');
    check(fs.readFileSync(f, 'utf8') === 'three', 'the old file is kept');
    check(fs.readdirSync(dir).join() === 'a.yjs', 'the side file is removed after a failure (' + fs.readdirSync(dir).join() + ')');

    const realP = fs.promises.rename;
    fs.promises.rename = async () => { throw Object.assign(new Error('in use'), { code: 'EBUSY' }); };
    err = null;
    try { await writeAtomicAsync(f, 'five'); } catch (e) { err = e; } finally { fs.promises.rename = realP; }
    check(err && err.code === 'EBUSY', 'async: a failed rename is thrown to the caller');
    check(fs.readFileSync(f, 'utf8') === 'three' && fs.readdirSync(dir).join() === 'a.yjs', 'async: the old file is kept and nothing is left beside it');

    // the folder is not there: thrown, nothing made
    err = null;
    try { writeAtomic(path.join(dir, 'nofolder', 'b.yjs'), 'x'); } catch (e) { err = e; }
    check(err && err.code === 'ENOENT', 'a missing folder is thrown to the caller (the caller makes folders)');
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
