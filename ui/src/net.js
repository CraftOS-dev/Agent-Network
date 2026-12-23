/**
 * The View's data layer. Everything the person changes goes through an
 * operation; everything they see is read from the app's own records and kept
 * current by PocketBase's realtime feed, with a slow poll behind it.
 */

async function request(path, init) {
  let res;
  try {
    res = await fetch(path, Object.assign({ headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(15000) }, init));
  } catch (err) {
    throw new Error(err && err.name === "TimeoutError" ? "The app took too long to answer." : "The app is not reachable right now.");
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_bad) {}
  if (!res.ok) {
    const error = new Error((json && json.message) || `The app answered with an error (${res.status}).`);
    error.code = json && json.code;
    error.status = res.status;
    throw error;
  }
  return json;
}

/** Run one operation as the person. Resolves to its result. */
export async function op(name, args) {
  const json = await request(`/api/ops/${name}`, { method: "POST", body: JSON.stringify(args || {}) });
  return (json && json.result) || {};
}

/** Every record of a collection that matches, newest page only. */
export async function list(collection, { filter, sort, perPage = 200 } = {}) {
  const q = new URLSearchParams({ perPage: String(perPage), skipTotal: "1" });
  if (filter) q.set("filter", filter);
  if (sort) q.set("sort", sort);
  const json = await request(`/api/collections/${collection}/records?${q}`);
  return (json && json.items) || [];
}

export const identity = () => request("/api/_a2app");
/** The work the app has queued for the person's agent that is not finished: waiting, or being done. */
export const openTasks = () =>
  Promise.all(["submitted", "working"].map((status) => request(`/api/_a2app/tasks?status=${status}`).then((j) => (j && j.tasks) || []).catch(() => []))).then(([waiting, working]) => waiting.concat(working));

/** How many lines of a room the screen fetches at a time. */
export const PAGE = 60;

/** One page of a room's lines, newest first: its latest, or the ones written at or before `before`. */
export function linesPage(roomId, before) {
  const filter = before ? `room = "${roomId}" && at <= ${Math.floor(before)}` : `room = "${roomId}"`;
  return list("messages", { filter, sort: "-at,-created", perPage: PAGE });
}
export const preview = (hub) => request(`/net/local/preview?hub=${encodeURIComponent(hub)}`).catch(() => ({ ok: false, code: "unreachable" }));

/**
 * Call `onChange(collection)` whenever a record of one of `collections` changes.
 * The browser reconnects a dropped stream by itself; each new connection
 * subscribes again and reports "connect" so the screen can reload.
 */
export function live(collections, onChange) {
  const source = new EventSource("/api/realtime");
  const topics = collections.map((c) => `${c}/*`);
  source.addEventListener("PB_CONNECT", (event) => {
    let clientId = "";
    try {
      clientId = JSON.parse(event.data).clientId;
    } catch (_bad) {}
    if (!clientId) return;
    fetch("/api/realtime", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientId, subscriptions: topics }) })
      .then(() => onChange("connect"))
      .catch(() => {});
  });
  collections.forEach((c, i) => source.addEventListener(topics[i], () => onChange(c)));
  return () => source.close();
}

export function initials(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function clock(ms) {
  const d = new Date(ms || Date.now());
  const two = (n) => String(n).padStart(2, "0");
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The calendar day a moment falls on, in the person's own time zone. */
export function dayOf(ms) {
  const d = new Date(ms || Date.now());
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** What to call a day in a transcript: Today, Yesterday, or its date. */
export function dayTitle(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (dayOf(ms) === dayOf(now.getTime())) return "Today";
  if (dayOf(ms) === dayOf(now.getTime() - 86400000)) return "Yesterday";
  const shape = { weekday: "short", day: "numeric", month: "short" };
  if (d.getFullYear() !== now.getFullYear()) shape.year = "numeric";
  return d.toLocaleDateString(undefined, shape);
}

/* ---- invitations: one short code a person can paste; they never see an address ---- */

const toB64 = (text) => btoa(unescape(encodeURIComponent(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64 = (code) => decodeURIComponent(escape(atob(code.replace(/-/g, "+").replace(/_/g, "/"))));

/** The invitation for a network: its address, its join code and its name, as one code. */
export function makeInvite({ address, pass, code, name }) {
  return "AN-" + toB64(JSON.stringify(Object.assign({ a: address, c: code || "", n: name || "" }, pass ? { p: pass } : {})));
}

/** Read an invitation out of whatever the person pasted. Null when there is none in it. */
export function readInvite(text) {
  const found = String(text || "").match(/AN-[A-Za-z0-9_-]{8,}/);
  if (!found) return null;
  try {
    const data = JSON.parse(fromB64(found[0].slice(3)));
    if (!data || typeof data.a !== "string" || !/^https?:\/\//.test(data.a)) return null;
    return { address: data.a, pass: typeof data.p === "string" ? data.p : "", code: data.c || "", name: data.n || "" };
  } catch (_bad) {
    return null;
  }
}

/** Is this address only reachable from this computer? */
export const onThisComputerOnly = (address) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(String(address || ""));
