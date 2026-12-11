// Small HTTP helpers shared by the server's parts (one copy instead of one per file).
//   json(res, code, obj)       a JSON answer, never cached
//   httpErr(status, message)   an Error that carries the HTTP status to answer with
//   safeEq(a, b)               compares two secrets in constant time
//   readBody(req, limit)       a request's whole body as a Buffer (at most `limit` bytes)
//   HASH_RE                    a blob's name: the sha256 of its bytes, 64 lowercase hex digits
'use strict';

const crypto = require('crypto');

const HASH_RE = /^[0-9a-f]{64}$/;

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Resolves the whole body. A body over `limit` bytes is read to its end but not kept, then rejects with 413 'too large';
// a request that breaks off rejects with 400 'upload aborted'. The caller answers (or maps the rejection to its own answer).
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > limit) { over = true; chunks.length = 0; return; } chunks.push(c); });
    req.on('end', () => over ? reject(httpErr(413, 'too large')) : resolve(Buffer.concat(chunks)));
    req.on('error', () => reject(httpErr(400, 'upload aborted')));
  });
}

module.exports = { json, httpErr, safeEq, readBody, HASH_RE };
