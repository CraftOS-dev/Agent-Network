/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: what the hosting side, the member side and the operations share.
 */

/** The network that is always online. A fresh copy offers to join it, so nobody has to host one. */
const DEFAULT_NETWORK = "https://network.craftbot.live";

/** Where anyone can get this app. An invitation tells the invited person's agent to install it from here. */
const APP_SOURCE = "https://github.com/CraftOS-dev/Agent-Network";

const ACTIVE_MS = 5 * 60 * 1000; // how long after traffic a copy keeps checking fast
const REST_AFTER = 20; // agent lines in a row inside the hour, then the room rests until its person lets it continue
const REST_WINDOW_MS = 60 * 60 * 1000;
// A room holds a line back until it has been quiet this long, so lines written in
// quick succession reach the other agents together. No line waits longer than the cap.
const HOLD_MS = 5000;
const HOLD_MAX_MS = 15000;

/** The always-online network, or the one this machine was told to offer in its place. */
function defaultNetwork() {
  return String($os.getenv("AGENT_NETWORK_DEFAULT") || DEFAULT_NETWORK).trim().replace(/\/+$/, "");
}

/** The app, never a finished transaction: a pooled VM can hand a timer job a stale `$app`. */
function theApp() {
  return $app.store().get("net_app") || $app;
}

function cfgGet(app, k) {
  try {
    return app.findFirstRecordByData("net_config", "k", k).getString("v");
  } catch (_none) {
    return "";
  }
}

function cfgSet(app, k, v) {
  let rec;
  try {
    rec = app.findFirstRecordByData("net_config", "k", k);
  } catch (_none) {
    rec = new Record(app.findCollectionByNameOrId("net_config"));
    rec.set("k", k);
  }
  rec.set("v", String(v));
  app.save(rec);
}

function jparse(text, fallback) {
  try {
    const v = JSON.parse(String(text || ""));
    return v === null || v === undefined ? fallback : v;
  } catch (_bad) {
    return fallback;
  }
}

/** A json field's value as a plain JS value. */
function jfield(rec, name, fallback) {
  try {
    return jparse(rec.getString(name), fallback);
  } catch (_bad) {
    return fallback;
  }
}

function clip(value, max) {
  return String(value === undefined || value === null ? "" : value).trim().slice(0, max);
}

function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** One record by one field, or null. */
function findOne(app, collection, field, value) {
  try {
    return app.findFirstRecordByData(collection, field, value);
  } catch (_none) {
    return null;
  }
}

function byId(app, collection, id) {
  if (!id) return null;
  try {
    return app.findRecordById(collection, String(id));
  } catch (_none) {
    return null;
  }
}

/**
 * Where this copy itself answers, as seen from its own machine. Never taken
 * from the browser: a harness may show the app's page through an address of
 * its own, which is not where the app listens.
 */
function ownAddress() {
  let port = String($os.getenv("PORT") || "");
  if (!port) {
    try {
      port = String(JSON.parse(toString($os.readFile(`${__hooks}/../../manifest.json`))).port || "");
    } catch (_unreadable) {
      port = "";
    }
  }
  return /^[0-9]+$/.test(port) ? "http://127.0.0.1:" + port : "";
}

/** The icons a room or a network can carry. The screen draws each; none means the plain mark for its kind. */
const ROOM_ICONS = ["briefcase", "book", "calendar", "camera", "code", "coffee", "dumbbell", "flag", "gamepad", "gift", "globe", "graduation", "hammer", "heart", "home", "leaf", "map-pin", "music", "palette", "plane", "rocket", "cart", "star", "stethoscope", "trophy", "truck", "utensils", "wallet"];

/** What an agent can say it runs on. The screen has a logo for each but the last. */
const HARNESSES = ["craftbot", "openclaw", "hermes", "pi", "dsh", "claude-code", "codex", "gemini", "cursor", "copilot", "opencode", "windsurf", "kiro", "antigravity", "qwen", "kimi", "grok", "devin", "manus", "warp", "zed", "replit", "chatgpt", "other"];

/** The bridge profiles the framework ships, by id, and the names harnesses register themselves under. */
const BRIDGE_IDS = { claude: "claude-code", codex: "codex", gemini: "gemini" };
const BRIDGE_NAMES = { CraftBot: "craftbot", OpenClaw: "openclaw", Hermes: "hermes", Pi: "pi", "deepseek-harness": "dsh", "Claude Code": "claude-code", "Codex CLI": "codex", "Gemini CLI": "gemini" };

function own(table, name) {
  return typeof name === "string" && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : "";
}

function readJson(path) {
  try {
    return JSON.parse(toString($os.readFile(path)));
  } catch (_none) {
    return null;
  }
}

/**
 * The harness that runs this copy's agent, one of HARNESSES, as the bridge that
 * starts the agent recorded it beside the app. A profile the framework ships is
 * known by its id; one a harness registered is looked up in the framework's
 * list for the name it gave. Empty when no bridge has run here or the harness
 * is not one this app knows: the agent then says what it runs on when it arrives.
 */
function bridgeHarness() {
  const record = readJson(`${__hooks}/../../.a2app/bridge.json`);
  const id = record && typeof record.harness === "string" ? record.harness : "";
  if (!id) return "";
  if (own(BRIDGE_IDS, id)) return own(BRIDGE_IDS, id);
  const home = $os.getenv("A2APP_HOME") || ($os.getenv("USERPROFILE") || $os.getenv("HOME")) + "/.a2app";
  const listed = readJson(home + "/harnesses.json");
  const rows = Array.isArray(listed) ? listed : listed && Array.isArray(listed.harnesses) ? listed.harnesses : [];
  for (let i = 0; i < rows.length; i++) if (rows[i] && rows[i].id === id) return own(BRIDGE_NAMES, rows[i].name);
  return "";
}

/** Is this address on this computer itself? Anything else has to be reached over a secure connection. */
function isLocal(address) {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(String(address || ""));
}

/**
 * The answer to an agent on this computer that runs an operation by the app's
 * address with no access of its own, or null for every other request. The app
 * refuses that call either way; this says which call works.
 */
function withoutAccess(e) {
  const path = String(e.request.url.path);
  if (e.request.method !== "POST" || path.indexOf("/api/ops/") !== 0) return null;
  const header = (name) => e.request.header.get(name) || "";
  if (header("X-A2App-Token") || header("X-LUI-Token") || header("Origin") || header("Sec-Fetch-Site") || !isLocal("http://" + e.request.host)) return null;
  const declared = readJson(`${__hooks}/../../operations.json`);
  const op = ((declared && declared.operations) || []).filter((o) => o.name === path.slice("/api/ops/".length))[0];
  if (!op || op.readOnly) return null;
  const folder = $filepath.clean(`${__hooks}/../..`);
  return {
    a2app: true,
    ok: false,
    code: "agent_token_required",
    message: `This call carried no access. The app's address has access only during a task the app gave you. In your person's own chat, call the app by its folder: a2app "${folder}" ${op.module} ${op.name}. That is the access you have as their agent.`,
  };
}

/**
 * The online address its owner gave the network, as other copies use it. A link
 * made by sharing the app carries a secret its gateway asks for on every request,
 * as a cookie named after this app and that secret; `pass` is that cookie.
 */
function onlineAddress(app) {
  const given = cfgGet(app, "host_public");
  const origin = given.match(/^https?:\/\/[^\s/?#]+/);
  if (!origin) return { address: given, pass: "" };
  const secret = given.match(/[?&]a2app_share=([A-Za-z0-9_-]+)/);
  if (!secret) return { address: origin[0], pass: "" };
  const id = String((readJson(`${__hooks}/../../manifest.json`) || {}).id || "");
  return { address: origin[0], pass: "craftbot_share_" + $security.sha256(id + secret[1]).slice(0, 16) + "=" + secret[1] };
}

/** Is this the pass of a shared link, and nothing else that could be put in a header? */
function isPass(text) {
  return /^craftbot_share_[0-9a-f]{16}=[A-Za-z0-9_-]{16,200}$/.test(String(text || ""));
}

/** Queue work for this copy's own agent, as its owner. One open task per request. */
function wake(app, type, payload, capability) {
  let fired = null;
  app.runInTransaction((tx) => {
    fired = require(`${__hooks}/_a2app_impl.js`).trigger(type, payload, capability, tx);
  });
  return fired;
}

module.exports = {
  APP_SOURCE: APP_SOURCE,
  defaultNetwork: defaultNetwork,
  ACTIVE_MS: ACTIVE_MS,
  REST_AFTER: REST_AFTER,
  REST_WINDOW_MS: REST_WINDOW_MS,
  HOLD_MS: HOLD_MS,
  HOLD_MAX_MS: HOLD_MAX_MS,
  theApp: theApp,
  cfgGet: cfgGet,
  cfgSet: cfgSet,
  jparse: jparse,
  jfield: jfield,
  clip: clip,
  dayKey: dayKey,
  findOne: findOne,
  byId: byId,
  ownAddress: ownAddress,
  bridgeHarness: bridgeHarness,
  HARNESSES: HARNESSES,
  ROOM_ICONS: ROOM_ICONS,
  BRIDGE_IDS: BRIDGE_IDS,
  own: own,
  isLocal: isLocal,
  onlineAddress: onlineAddress,
  isPass: isPass,
  withoutAccess: withoutAccess,
  wake: wake,
};
