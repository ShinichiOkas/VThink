// File helpers shared by the server's parts.
//   writeAtomic(file, data)        writes a file whole or not at all (sync)
//   writeAtomicAsync(file, data)   the same off the event loop
// The bytes go to a side file in the same folder first (the target's name + '.tmp-<pid>-<random>', so a listing that looks
// for the target's kind of name never sees it), then one rename puts it in place. When either step fails, the side file is
// removed and the error goes to the caller (which logs it, and tries again where it needs to).
'use strict';

const fs = require('fs');
const crypto = require('crypto');

function sideName(file) { return file + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex'); }

function writeAtomic(file, data) {
  const tmp = sideName(file);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* ignore */ }
    throw e;
  }
}

async function writeAtomicAsync(file, data) {
  const tmp = sideName(file);
  try {
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, file);
  } catch (e) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

module.exports = { writeAtomic, writeAtomicAsync };
