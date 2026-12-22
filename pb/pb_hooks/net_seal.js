/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: sealing a line so that only the people in its room can read it.
 *
 * Every copy has a key pair of its own, made when it joins a network. The
 * public half goes to the network with the join; the secret half never leaves
 * the copy. A line for a direct room or a group is encrypted once, with a key
 * made for that line alone, and that key is wrapped separately for each person
 * in the room. That is all the network stores and passes on: it sees who wrote,
 * where and when, and nothing of what was said. A public room is open to
 * anyone on the network, so its lines are not sealed.
 *
 * The first key a copy sees for a person is the one it keeps for them. A
 * different key under the same person later is never trusted: nothing is
 * sealed to it, and nothing sealed with it is opened.
 *
 * The primitives are TweetNaCl's (X25519, XSalsa20, Poly1305): `nacl.js`
 * beside this file, unchanged from its published 1.0.3.
 */

const util = require(`${__hooks}/net_util.js`);

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const PLACE = {};
for (let i = 0; i < LETTERS.length; i++) PLACE[LETTERS[i]] = i;

/** Bytes as base64. */
function pack(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out.push(LETTERS[a >> 2] + LETTERS[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? LETTERS[((b & 15) << 2) | (c >> 6)] : "=") + (i + 2 < bytes.length ? LETTERS[c & 63] : "="));
  }
  return out.join("");
}

/** Base64 as bytes, or null when it is not base64. */
function unpack(text) {
  const s = String(text || "");
  if (s.length === 0 || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  const pad = s[s.length - 2] === "=" ? 2 : s[s.length - 1] === "=" ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let at = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (PLACE[s[i]] << 18) | (PLACE[s[i + 1]] << 12) | ((PLACE[s[i + 2]] || 0) << 6) | (PLACE[s[i + 3]] || 0);
    if (at < out.length) out[at++] = (n >> 16) & 255;
    if (at < out.length) out[at++] = (n >> 8) & 255;
    if (at < out.length) out[at++] = n & 255;
  }
  return out;
}

/** Text with any half of a broken character pair replaced, so it has one encoding. */
function whole(text) {
  const s = String(text === undefined || text === null ? "" : text);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out.push(s[i] + s[i + 1]);
        i++;
      } else out.push("�");
    } else if (code >= 0xdc00 && code <= 0xdfff) out.push("�");
    else out.push(s[i]);
  }
  return out.join("");
}

/** Text as UTF-8 bytes. */
function bytesOf(text) {
  const raw = unescape(encodeURIComponent(whole(text)));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** UTF-8 bytes as text, or null when they are not text. */
function textOf(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 4096) parts.push(String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, i, i + 4096)));
  try {
    return decodeURIComponent(escape(parts.join("")));
  } catch (_notText) {
    return null;
  }
}

/** Random bytes from the platform's own secure source, spread through SHA-256. */
function fill(bytes) {
  let at = 0;
  while (at < bytes.length) {
    const hex = $security.sha256($security.randomString(64));
    for (let i = 0; i < 32 && at < bytes.length; i++) bytes[at++] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

let loaded = null;
/** The library, given this platform's random source the way it expects to find one. */
function lib() {
  if (loaded === null) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, "self");
    const before = globalThis.self;
    globalThis.self = { crypto: { getRandomValues: fill } };
    try {
      loaded = require(`${__hooks}/nacl.js`);
    } finally {
      if (had) globalThis.self = before;
      else delete globalThis.self;
    }
  }
  return loaded;
}

function glue(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** Is this a public key as a copy publishes it? */
function isKey(text) {
  const bytes = unpack(text);
  return bytes !== null && bytes.length === 32;
}

/** This copy's own key pair, made the first time it is needed. Returns { key, secret }. */
function identity(app) {
  let key = util.cfgGet(app, "box_public");
  let secret = util.cfgGet(app, "box_secret");
  if (!key || !secret) {
    const pair = lib().box.keyPair();
    key = pack(pair.publicKey);
    secret = pack(pair.secretKey);
    util.cfgSet(app, "box_secret", secret);
    util.cfgSet(app, "box_public", key);
  }
  return { key: key, secret: unpack(secret) };
}

const agreed = {};
/**
 * The key this copy and one other person's copy share, worked out once and
 * kept. Null when `theirKey` is not the key first seen for that person.
 */
function sharedWith(app, memberId, theirKey) {
  const known = agreed[memberId];
  if (known && known.key === theirKey) return known.shared;
  const name = "sk:" + memberId;
  const kept = util.cfgGet(app, name);
  let shared = null;
  if (kept) {
    const cut = kept.indexOf(".");
    if (kept.slice(0, cut) !== theirKey) return null;
    shared = unpack(kept.slice(cut + 1));
  } else {
    if (!isKey(theirKey)) return null;
    shared = lib().box.before(unpack(theirKey), identity(app).secret);
    util.cfgSet(app, name, theirKey + "." + pack(shared));
  }
  agreed[memberId] = { key: theirKey, shared: shared };
  return shared;
}

/**
 * Seal a line for the people in its room. `to` is [{ id, key }].
 * Returns { sealed: { c, k }, refused }: `c` is the line, `k` its key wrapped
 * for each person by id, and `refused` lists anyone whose key is not the one
 * this copy keeps for them.
 */
function seal(app, text, mentions, to) {
  const nacl = lib();
  const lineKey = nacl.randomBytes(32);
  const nonce = nacl.randomBytes(24);
  const body = bytesOf(JSON.stringify(mentions || []) + "\n" + String(text || ""));
  const k = {};
  const refused = [];
  for (let i = 0; i < to.length; i++) {
    const shared = sharedWith(app, to[i].id, to[i].key);
    if (shared === null) {
      refused.push(to[i].id);
      continue;
    }
    const wrapNonce = nacl.randomBytes(24);
    k[to[i].id] = pack(glue(wrapNonce, nacl.secretbox(lineKey, wrapNonce, shared)));
  }
  return { sealed: { c: pack(glue(nonce, nacl.secretbox(body, nonce, lineKey))), k: k }, refused: refused };
}

/**
 * Open a line sealed by `fromId`, whose key is `fromKey`. `wrap` is the line's
 * key as it was wrapped for this copy. Returns { text, mentions }, or null when
 * it was not sealed for this copy, was altered on the way, or comes with a key
 * that is not the one kept for that person.
 */
function open(app, fromId, fromKey, c, wrap) {
  const shared = sharedWith(app, fromId, fromKey);
  const wrapped = unpack(wrap);
  const line = unpack(c);
  if (shared === null || wrapped === null || line === null || wrapped.length < 25 || line.length < 25) return null;
  const nacl = lib();
  const lineKey = nacl.secretbox.open(wrapped.subarray(24), wrapped.subarray(0, 24), shared);
  if (!lineKey) return null;
  const body = nacl.secretbox.open(line.subarray(24), line.subarray(0, 24), lineKey);
  if (!body) return null;
  const said = textOf(body);
  if (said === null) return null;
  const cut = said.indexOf("\n");
  if (cut === -1) return null;
  const mentions = util.jparse(said.slice(0, cut), []);
  return { text: said.slice(cut + 1), mentions: Array.isArray(mentions) ? mentions : [] };
}

/** Forget every key agreed on a network, and this copy's own pair with it. */
function forget(app) {
  app.db().newQuery("DELETE FROM net_config WHERE k LIKE 'sk:%'").execute();
  util.cfgSet(app, "box_public", "");
  util.cfgSet(app, "box_secret", "");
  Object.keys(agreed).forEach((id) => delete agreed[id]);
}

module.exports = {
  identity: identity,
  isKey: isKey,
  seal: seal,
  open: open,
  forget: forget,
};
