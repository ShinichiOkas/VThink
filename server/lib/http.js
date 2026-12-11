// Small HTTP helpers shared by the server's parts (one copy instead of one per file).
//   json(res, code, obj)       a JSON answer, never cached
//   httpErr(status, message)   an Error that carries the HTTP status to answer with
//   safeEq(a, b)               compares two secrets in constant time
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

module.exports = { json, httpErr, safeEq, HASH_RE };
