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

/**
 * The harness that runs this copy's agent, as the bridge that starts the agent
 * recorded it beside the app ("craftbot-c3fe79e1ebb7", "claude"). Empty when no
 * bridge has run here; the agent then says what it runs on when it arrives.
 */
function bridgeHarness() {
  try {
    const record = JSON.parse(toString($os.readFile(`${__hooks}/../../.a2app/bridge.json`)));
    return clip(record && record.harness, 60).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40);
  } catch (_none) {
    return "";
  }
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
  wake: wake,
};
