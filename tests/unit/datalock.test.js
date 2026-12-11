// Unit test: one server per data folder (server/datalock.js), on a temporary folder.
//
//   - while another server process holds the data folder, a second one is told who holds it
//   - a lock left by a server that is gone (stopped hard) is taken over
//   - release() removes the lock only while it is still this server's
//
//   .tools\node\node.exe tests\unit\datalock.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const datalock = require('../../server/datalock');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-datalock-'));
const LOCK = path.join(__dirname, '..', '..', 'server', 'datalock.js');

function holder(dir) { // another server process: takes the lock and waits
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e',
      "const l=require(process.argv[1]).acquire(process.argv[2],{port:1234,boot:'other'});console.log(l.ok?'held':'refused');setInterval(()=>{},1000)",
      LOCK, dir], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    child.stdout.once('data', (d) => resolve({ child, said: String(d).trim() }));
  });
}

(async () => {
  const dir = path.join(TMP, 'data');
  const other = await holder(dir);
  check(other.said === 'held', 'another server holds the data folder');
  const second = datalock.acquire(dir, { port: 5678, boot: 'mine' });
  check(!second.ok && second.held && second.held.pid === other.child.pid && second.held.port === 1234 && second.held.boot === 'other',
    'a second server is told who holds it: ' + JSON.stringify(second.held));

  other.child.kill();
  await new Promise((r) => other.child.once('exit', r));
  const mine = datalock.acquire(dir, { port: 5678, boot: 'mine' });
  check(mine.ok, 'the lock of a server that is gone is taken over');
  check(datalock.read(dir).pid === process.pid && datalock.read(dir).boot === 'mine', 'the lock names this server');
  mine.update({ port: 4321 });
  check(datalock.read(dir).port === 4321, 'the port actually listened on is written');

  // someone took it over (forced): releasing must not remove theirs
  fs.writeFileSync(path.join(dir, datalock.FILE), JSON.stringify({ pid: process.pid, port: 1, boot: 'someone else' }));
  mine.release();
  check(fs.existsSync(path.join(dir, datalock.FILE)), 'release() leaves a lock that is no longer this server\'s');
  fs.unlinkSync(path.join(dir, datalock.FILE));

  const again = datalock.acquire(dir, { boot: 'b2' });
  again.release();
  check(!fs.existsSync(path.join(dir, datalock.FILE)), 'release() removes this server\'s lock');

  // a lock held by a live process can be taken over on purpose
  const other2 = await holder(dir);
  const forced = datalock.acquire(dir, { boot: 'b3' }, { force: true });
  check(forced.ok && datalock.read(dir).boot === 'b3', 'force takes it over');
  other2.child.kill();
  await new Promise((r) => other2.child.once('exit', r));
  forced.release();

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
