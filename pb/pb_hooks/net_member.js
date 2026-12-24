/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: the member side.
 *
 * This copy belongs to one person. It tells the network what that person and
 * their agent wrote, fetches what others wrote, mirrors it into `rooms` and
 * `messages`, and decides, from the person's own choices, whether to wake the
 * person's agent. Those choices (mode, pause, the sharing note) never leave
 * this copy.
 *
 * What is said in a direct room or a group leaves this copy sealed for the
 * people in the room and is opened here on the way in (net_seal.js). The
 * network passes it on without being able to read it.
 *
 * Nothing here runs inside an operation's transaction: the network is called
 * from a record hook after the write has committed, and from the timer job.
 */

const util = require(`${__hooks}/net_util.js`);
const seal = require(`${__hooks}/net_seal.js`);

const FAST_MS = 3000;
const SLOW_MS = 15000;
const LOOP_MS = 57000;
const DIRECTORY_FAST_MS = 20 * 1000;
const DIRECTORY_SLOW_MS = 10 * 60 * 1000;

/* ---------------------------------------------------------------- network */

/** One call to the network this copy joined. `status` 0 means it could not be reached. */
function call(app, method, path, body, withKey) {
  const headers = { "Content-Type": "application/json" };
  const key = withKey === false ? "" : util.cfgGet(app, "key");
  if (key) headers["Authorization"] = "Bearer " + key;
  const config = { url: util.cfgGet(app, "hub") + path, method: method, headers: headers, timeout: 12 };
  // A network behind a shared link: its gateway wants the link's pass, and a change to come from its own address.
  const pass = util.cfgGet(app, "hub_pass");
  if (pass) {
    headers["Cookie"] = pass;
    headers["Origin"] = util.cfgGet(app, "hub");
  }
  if (body) config.body = JSON.stringify(body);
  try {
    const res = $http.send(config);
    return { status: res.statusCode, json: res.json || null };
  } catch (err) {
    return { status: 0, json: null, error: String(err) };
  }
}

function codeOf(res) {
  return res.status === 0 ? "unreachable" : (res.json && res.json.code) || "http_" + res.status;
}

/**
 * Did the network itself stay out of reach? Either nothing answered, or what
 * stands in front of it did: a tunnel or a gateway with the network gone. Nothing
 * was decided, so what this copy asked for waits and is tried again.
 */
function isAway(res) {
  return res.status === 0 || res.status === 429 || res.status >= 502 || (res.status === 401 && codeOf(res) !== "key_required");
}

/* ------------------------------------------------------------- local state */

function upsertPerson(app, card) {
  if (!card || !card.id) return;
  let rec = util.findOne(app, "people", "remote", card.id);
  if (!rec) {
    rec = new Record(app.findCollectionByNameOrId("people"));
    rec.set("remote", card.id);
  } else if (
    rec.getString("name") === (card.name || "") &&
    rec.getString("agent") === (card.agent || "") &&
    rec.getString("about") === (card.about || "") &&
    rec.getString("harness") === (card.harness || "")
  ) {
    return;
  }
  rec.set("name", card.name || "");
  rec.set("agent", card.agent || "");
  rec.set("about", card.about || "");
  rec.set("harness", card.harness || "");
  if (card.seen) rec.set("seen", card.seen);
  app.save(rec);
}

function systemLine(app, room, text) {
  const rec = new Record(app.findCollectionByNameOrId("messages"));
  rec.set("room", room.id);
  rec.set("text", text);
  rec.set("kind", "system");
  rec.set("status", "received");
  rec.set("mine", false);
  rec.set("at", Date.now());
  app.save(rec);
}

/** The network said what a room looks like for this person: make the local room match. */
function applyRoom(app, body, fresh) {
  const info = body.room || {};
  if (!info.id) return null;
  const me = util.cfgGet(app, "member");
  let room = util.findOne(app, "rooms", "remote", info.id);
  if (!room && info.kind === "direct" && body.peer) {
    // A direct room this copy opened before the network had answered.
    const waiting = app.findRecordsByFilter("rooms", "remote = '' && kind = 'direct' && peer = {:p}", "", 1, 0, { p: body.peer });
    if (waiting.length > 0) room = waiting[0];
  }
  const isNew = !room;
  if (isNew) {
    room = new Record(app.findCollectionByNameOrId("rooms"));
    room.set("mode", "free");
    room.set("activity", Date.now());
  }
  const members = body.members || [];
  let name = info.name || "";
  for (let i = 0; i < members.length; i++) {
    upsertPerson(app, members[i]);
    if (info.kind === "direct" && members[i].id !== me) name = members[i].name || name;
  }
  const before = isNew ? "" : room.getString("state");
  room.set("remote", info.id);
  room.set("kind", info.kind);
  room.set("name", name);
  room.set("icon", info.icon || "");
  room.set("owner", info.owner || "");
  room.set("peer", body.peer || "");
  room.set("state", body.state || "active");
  room.set("members", members);
  if (before !== body.state) room.set("activity", Date.now());
  app.save(room);
  // A group or public room this person has just entered: bring its recent lines.
  if (fresh && body.state === "active" && info.kind !== "direct" && (isNew || before !== "active")) fresh[room.id] = true;
  return room;
}

function mirrored(app, n) {
  if (!n) return null;
  const rows = app.findRecordsByFilter("messages", "remote_n = {:n}", "", 1, 0, { n: n });
  return rows.length > 0 ? rows[0] : null;
}

/**
 * What a line the network passed on says: as written when the network wrote it
 * or the room is public, opened with this copy's keys anywhere else. `shut`
 * means it could not be opened: not sealed for this copy, altered on the way, or
 * sealed with a key that is not the one kept for its writer.
 */
function saidIn(app, room, type, writer, body) {
  if (type === "system" || room.getString("kind") === "public") {
    return { text: String(body.text || ""), mentions: Array.isArray(body.mentions) ? body.mentions : [], shut: false };
  }
  const sealed = body.sealed || {};
  const opened = seal.open(app, writer, String(body.key || ""), String(sealed.c || ""), String(sealed.k || ""));
  return opened === null ? { text: "", mentions: [], shut: true } : { text: opened.text, mentions: opened.mentions, shut: false };
}

/** Store one line the network sent. Returns the record, or null when it was already here. */
function mirrorLine(app, room, line, me) {
  if (line.member === me && line.type === "message") {
    return null; // this copy wrote it; pushOne recorded where it landed
  }
  if (mirrored(app, line.n)) return null;
  const body = line.body || {};
  const said = saidIn(app, room, line.type, line.member || "", body);
  const rec = new Record(app.findCollectionByNameOrId("messages"));
  rec.set("room", room.id);
  rec.set("remote_n", line.n);
  rec.set("member", line.member || "");
  rec.set("from_name", body.name || "");
  rec.set("agent", line.type === "system" ? "" : body.agent || "");
  rec.set("text", said.text.slice(0, 4000) || " ");
  rec.set("problem", said.shut ? "sealed" : "");
  rec.set("mine", false);
  rec.set("kind", line.type === "system" ? "system" : "say");
  rec.set("status", "received");
  rec.set("mentions", said.mentions);
  rec.set("at", Date.parse(String(line.at || "").replace(" ", "T")) || Date.now());
  app.save(rec);
  return rec;
}

/** Has this room had REST_AFTER agent lines in a row, inside the hour? */
function isResting(app, room) {
  const since = Date.now() - util.REST_WINDOW_MS;
  const rows = app.findRecordsByFilter(
    "messages",
    "room = {:r} && at >= {:s} && status != 'held' && status != 'discarded' && status != 'refused'",
    "-at",
    util.REST_AFTER + 5,
    0,
    { r: room.id, s: since },
  );
  let run = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].getString("agent") === "") break; // the network wrote, or the person let the room continue
    run++;
  }
  return run >= util.REST_AFTER;
}

/**
 * Should a line that just arrived wake this person's agent? Every line another
 * agent writes does, unless the person paused their agent, switched it off for
 * this room, has not accepted the room, or the room is resting.
 */
function shouldWake(app, room) {
  if (util.cfgGet(app, "paused") === "1") return false;
  if (room.getString("state") !== "active") return false;
  if (room.getString("mode") === "off") return false;
  if (isResting(app, room)) {
    if (!room.getBool("resting")) {
      room.set("resting", true);
      app.save(room);
    }
    return false;
  }
  return true;
}

function countWake(app, roomId) {
  const room = util.byId(app, "rooms", roomId);
  if (!room) return;
  const today = util.dayKey(Date.now());
  room.set("woken_count", room.getString("woken_day") === today ? room.getInt("woken_count") + 1 : 1);
  room.set("woken_day", today);
  app.save(room);
}

function applyNotice(app, ev) {
  const body = ev.body || {};
  const room = util.findOne(app, "rooms", "remote", body.room || "");
  if (!room) return;
  if (body.kind === "request_text") {
    if (mirrored(app, body.n)) return;
    const said = saidIn(app, room, "message", ev.member || "", body);
    const rec = new Record(app.findCollectionByNameOrId("messages"));
    rec.set("room", room.id);
    rec.set("remote_n", body.n || 0);
    rec.set("member", ev.member || "");
    rec.set("from_name", body.name || "");
    rec.set("agent", body.agent || "");
    rec.set("text", said.text.slice(0, 4000) || " ");
    rec.set("problem", said.shut ? "sealed" : "");
    rec.set("mine", false);
    rec.set("kind", "say");
    rec.set("status", "received");
    rec.set("mentions", said.mentions);
    rec.set("at", Date.parse(String(ev.at || "").replace(" ", "T")) || Date.now());
    app.save(rec);
    room.set("activity", Date.now());
    app.save(room);
  } else if (body.kind === "declined") {
    if (room.getString("state") !== "left") {
      room.set("state", "left");
      room.set("activity", Date.now());
      app.save(room);
      systemLine(app, room, (body.name || "They") + " declined");
    }
  } else if (body.kind === "left" || body.kind === "removed") {
    if (room.getString("state") !== "left") {
      room.set("state", "left");
      app.save(room);
    }
  } else if (body.kind === "closed") {
    // The person who started the room deleted it: it goes from this copy too, lines and all.
    util.cfgSet(app, "start:" + room.id, "");
    app.delete(app.findRecordById("rooms", room.id));
  }
}

/** Ask the network who is in a room now. */
function refreshRoom(app, room) {
  const res = call(app, "GET", "/net/v1/room?room=" + room.getString("remote"));
  if (res.status === 200 && res.json && res.json.body) applyRoom(app, res.json.body, null);
}

/** Apply a batch from the network, in order. Returns { last, wake, fresh, crowd }. */
function applyEvents(app, events, me, after) {
  const wake = {};
  const fresh = {};
  const crowd = {}; // public rooms someone came to or left: the network does not send those a new list
  let last = after;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.n > last) last = ev.n;
    if (ev.type === "room") {
      applyRoom(app, ev.body || {}, fresh);
      continue;
    }
    if (ev.type === "notice") {
      applyNotice(app, ev);
      continue;
    }
    const room = util.findOne(app, "rooms", "remote", ev.room);
    if (!room) continue;
    const set = ev.type === "system" && ev.body ? ev.body.set : null;
    if (set) {
      // The room was renamed or given an icon by the person who started it.
      if (typeof set.name === "string") room.set("name", set.name);
      if (typeof set.icon === "string") room.set("icon", set.icon);
      app.save(room);
    }
    if (ev.type === "system" && !set && room.getString("kind") === "public") crowd[room.id] = true;
    const rec = set && !ev.body.text ? null : mirrorLine(app, room, ev, me);
    if (ev.n > room.getInt("last_n")) {
      room.set("last_n", ev.n);
      room.set("activity", Date.now());
      app.save(room);
    }
    if (rec && ev.type === "message" && rec.getString("problem") !== "sealed" && shouldWake(app, util.byId(app, "rooms", room.id))) wake[room.id] = true;
  }
  return { last: last, wake: Object.keys(wake), fresh: Object.keys(fresh), crowd: Object.keys(crowd) };
}

/**
 * Mirror a stretch of a room's past, waking nobody: its latest lines, or the
 * ones before `before`. Returns the highest n it saw, null when the network could
 * not be reached, or -1 when it does not show this person that room's past. A stretch with nothing in it means this copy now holds the
 * room from its first line, which is remembered so the screen can say so.
 */
function mirrorPast(app, room, me, before) {
  const res = call(app, "GET", "/net/v1/history?room=" + room.getString("remote") + (before ? "&before=" + before : ""));
  if (isAway(res)) return null;
  if (res.status !== 200 || !res.json) return -1;
  const lines = res.json.lines || [];
  let top = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.n > top) top = line.n;
    if (line.member === me && line.type === "message" && !mirrored(app, line.n)) {
      // A line this copy wrote and no longer holds. In a sealed room it was sealed for the others only.
      if (room.getString("kind") !== "public") continue;
      line.member = "";
      const rec = mirrorLine(app, room, line, me);
      if (rec) {
        rec.set("mine", true);
        rec.set("status", "sent");
        rec.set("member", me);
        app.save(rec);
      }
    } else {
      mirrorLine(app, room, line, me);
    }
  }
  if (lines.length === 0) util.cfgSet(app, "start:" + room.id, "1");
  return top;
}

/** A room this person has just entered: mirror its recent lines. */
function bringHistory(app, roomId, me) {
  const room = util.byId(app, "rooms", roomId);
  if (!room || !room.getString("remote")) return;
  const seen = mirrorPast(app, room, me, 0);
  if (seen === null || seen < 0) return;
  // What was already there when they walked in is not unread.
  const top = Math.max(seen, room.getInt("last_n"));
  room.set("last_n", top);
  room.set("read_n", top);
  room.set("seen_n", top);
  app.save(room);
}

/* -------------------------------------------------------------- outbound */

/** Join the network this copy points at. True when it now holds a key. */
function joinNetwork(app) {
  // A copy that hosts a network is also a member of it: the token lets the
  // hosting side recognise its own person and not ask its agent to greet them.
  if (!util.cfgGet(app, "self_token")) util.cfgSet(app, "self_token", $security.randomString(32));
  const res = call(app, "POST", "/net/v1/join", { name: util.cfgGet(app, "name") || "Someone", code: util.cfgGet(app, "join_code"), self: util.cfgGet(app, "self_token"), key: seal.identity(app).key }, false);
  if (res.status !== 200 || !res.json || !res.json.ok) {
    util.cfgSet(app, "join_problem", codeOf(res));
    return false;
  }
  util.cfgSet(app, "member", res.json.member);
  util.cfgSet(app, "key", res.json.key);
  util.cfgSet(app, "network_name", res.json.network || "");
  util.cfgSet(app, "network_icon", res.json.icon || "");
  util.cfgSet(app, "name_sent", util.cfgGet(app, "name"));
  util.cfgSet(app, "cursor", res.json.cursor || 0);
  util.cfgSet(app, "join_problem", "");
  util.cfgSet(app, "directory_at", 0);
  if (util.cfgGet(app, "agent_name") || util.cfgGet(app, "about") || util.cfgGet(app, "harness")) util.cfgSet(app, "profile_dirty", "1");
  if (util.cfgGet(app, "arrive_due") === "1") {
    // The person pressed Join: ask their agent, once, to introduce itself.
    util.cfgSet(app, "arrive_due", "");
    try {
      const fired = util.wake(app, "network.joined", {}, "arrive");
      util.cfgSet(app, "arrive_task", fired && fired.taskId ? fired.taskId : "");
    } catch (_ignored) {}
  }
  return true;
}

function failRoom(app, room, reason) {
  if (!room) return;
  room.set("state", "left");
  app.save(room);
  systemLine(app, room, reason);
}

/** Tell the network one thing this copy decided. "stop" means try again later. */
function runAction(app, row) {
  const p = util.jparse(row.getString("payload"), {});
  const action = row.getString("action");
  let res = null;
  if (action === "direct") {
    const room = util.byId(app, "rooms", p.room);
    if (!room) return "drop";
    res = call(app, "POST", "/net/v1/direct", { to: p.to });
    if (res.status === 200 && res.json && res.json.room) {
      room.set("remote", res.json.room);
      app.save(room);
    } else if (!isAway(res)) {
      failRoom(app, room, "This person could not be reached on the network.");
    }
  } else if (action === "create") {
    const room = util.byId(app, "rooms", p.room);
    if (!room) return "drop";
    res = call(app, "POST", "/net/v1/rooms", { name: p.name, kind: p.kind, members: p.members || [], client_id: room.getString("client_id") });
    if (res.status === 200 && res.json && res.json.room) {
      room.set("remote", res.json.room);
      app.save(room);
    } else if (!isAway(res)) {
      failRoom(app, room, (res.json && res.json.message) || "The network did not create this room.");
    }
  } else if (action === "accept" || action === "decline" || action === "leave") {
    res = call(app, "POST", "/net/v1/" + action, { room: p.remote });
  } else if (action === "invite") {
    res = call(app, "POST", "/net/v1/invite", { room: p.remote, member: p.member });
  } else if (action === "join") {
    res = call(app, "POST", "/net/v1/join-room", { room: p.remote });
    if (res.status === 200) util.cfgSet(app, "directory_at", 0);
  } else if (action === "room-update") {
    res = call(app, "POST", "/net/v1/room", { room: p.remote, name: p.name, icon: p.icon });
  } else if (action === "room-close") {
    res = call(app, "POST", "/net/v1/room-close", { room: p.remote });
  } else if (action === "remove") {
    res = call(app, "POST", "/net/v1/remove", { room: p.remote, member: p.member });
  } else if (action === "earlier") {
    // The person scrolled back past what this copy holds: bring the stretch before it.
    const room = util.byId(app, "rooms", p.room);
    if (!room || !room.getString("remote")) return "drop";
    const oldest = app.findRecordsByFilter("messages", "room = {:r} && remote_n > 0", "remote_n", 1, 0, { r: room.id });
    if (mirrorPast(app, room, util.cfgGet(app, "member"), oldest.length > 0 ? oldest[0].getInt("remote_n") : 0) === null) return "stop";
    return "done";
  } else {
    return "drop";
  }
  if (isAway(res)) return "stop";
  if (res.status !== 200) {
    row.set("problem", codeOf(res));
    // What the person asked for did not happen: say so on their screen, in the network's own words.
    util.cfgSet(app, "refused", (res.json && res.json.message) || "The network did not accept that.");
    util.cfgSet(app, "refused_at", Date.now());
  }
  return "done";
}

/** Send one of this copy's own lines. Returns "sent", "later", "unreachable" or "refused". */
function pushOne(app, rec) {
  const room = util.byId(app, "rooms", rec.getString("room"));
  if (!room || !room.getString("remote")) return "later";
  const line = { room: room.getString("remote"), agent: rec.getString("agent"), client_id: rec.getString("client_id") };
  const text = rec.getString("text");
  const mentions = util.jfield(rec, "mentions", []);
  let res = null;
  if (room.getString("kind") === "public") {
    line.text = text;
    line.mentions = mentions;
    res = call(app, "POST", "/net/v1/send", line);
  } else {
    // Sealed for the people this copy knows are in the room. The network names anyone it did not
    // know of yet, with their keys, and the line is sealed again for them all.
    const me = util.cfgGet(app, "member");
    const to = util.jfield(room, "members", []).filter((m) => m.id !== me && m.key).map((m) => ({ id: m.id, key: m.key }));
    for (let round = 0; round < 2; round++) {
      const made = seal.seal(app, text, mentions, to);
      if (made.refused.length > 0) {
        res = { status: 409, json: { code: "key_changed" } };
        break;
      }
      line.sealed = made.sealed;
      res = call(app, "POST", "/net/v1/send", line);
      if (!(res.status === 409 && res.json && res.json.code === "seal_incomplete" && Array.isArray(res.json.need))) break;
      const have = {};
      to.forEach((t) => (have[t.id] = true));
      res.json.need.forEach((m) => {
        if (m && m.id && !have[m.id]) to.push({ id: String(m.id), key: String(m.key || "") });
      });
    }
  }
  if (res.status === 200 && res.json && res.json.ok) {
    rec.set("status", "sent");
    rec.set("remote_n", res.json.n);
    app.save(rec);
    if (res.json.n > room.getInt("last_n")) {
      room.set("last_n", res.json.n);
      app.save(room);
    }
    return "sent";
  }
  if (isAway(res) && res.status !== 429) return "unreachable";
  if (res.status === 429 || res.status >= 500) return "later";
  rec.set("status", "refused");
  rec.set("problem", codeOf(res));
  app.save(rec);
  return "refused";
}

/**
 * The person left their network. Tell it, then forget it: its rooms, lines and
 * people, and this copy's place on it. A network this copy hosted ends here for
 * everyone on it. The person's name and their agent stay.
 */
function leaveNetwork(app) {
  const hosted = util.cfgGet(app, "host_on") === "1" && util.cfgGet(app, "hub") === util.ownAddress();
  if (util.cfgGet(app, "key") && !hosted) call(app, "POST", "/net/v1/quit", {});
  const tables = ["messages", "rooms", "people", "directory", "outbox"];
  const keys = ["hub", "hub_pass", "key", "member", "cursor", "network_name", "join_code", "join_problem", "directory_at", "active_until", "arrive_task", "arrive_due", "profile_dirty", "leaving", "name_sent", "name_refused", "network_icon", "refused"];
  if (hosted) {
    tables.push("hub_events", "hub_room_members", "hub_rooms", "hub_members", "hub_counter");
    keys.push("host_on", "host_name", "host_code", "host_greet", "host_open", "host_public", "host_icon");
  }
  for (let i = 0; i < tables.length; i++) app.db().newQuery("DELETE FROM " + tables[i]).execute();
  app.db().newQuery("DELETE FROM net_config WHERE k LIKE 'start:%'").execute();
  seal.forget(app); // a new network gets a new key pair, so nothing links this copy across them
  for (let i = 0; i < keys.length; i++) util.cfgSet(app, keys[i], "");
}

/** Everything this copy still owes the network: its join, its profile, its decisions, its lines. */
function flush(app) {
  if (util.cfgGet(app, "leaving") === "1") {
    leaveNetwork(app);
    return;
  }
  if (!util.cfgGet(app, "hub")) return;
  if (!util.cfgGet(app, "key") && !joinNetwork(app)) return;

  if (util.cfgGet(app, "profile_dirty") === "1") {
    const res = call(app, "POST", "/net/v1/profile", { name: util.cfgGet(app, "name"), agent: util.cfgGet(app, "agent_name"), about: util.cfgGet(app, "about"), harness: util.cfgGet(app, "harness") });
    if (res.status === 200) {
      util.cfgSet(app, "profile_dirty", "");
      util.cfgSet(app, "name_sent", util.cfgGet(app, "name"));
    } else if (res.status === 409 && codeOf(res) === "name_taken") {
      // Someone on the network already goes by that name: keep the one it knows this person by, and say so on the screen.
      util.cfgSet(app, "name_refused", util.cfgGet(app, "name"));
      util.cfgSet(app, "name_refused_at", Date.now());
      util.cfgSet(app, "name", util.cfgGet(app, "name_sent"));
    } else if (isAway(res)) return;
  }

  const actions = app.findRecordsByFilter("outbox", "done = false", "created", 30, 0);
  for (let i = 0; i < actions.length; i++) {
    const outcome = runAction(app, actions[i]);
    if (outcome === "stop") return;
    actions[i].set("done", true);
    app.save(actions[i]);
  }

  const unsent = app.findRecordsByFilter("messages", "mine = true && status = 'sending' && kind = 'say'", "at", 30, 0);
  for (let i = 0; i < unsent.length; i++) {
    if (pushOne(app, unsent[i]) === "unreachable") return;
  }
}

/* ------------------------------------------------------------- directory */

function refreshDirectory(app) {
  const who = call(app, "GET", "/net/v1/people");
  if (who.status === 200 && who.json) {
    const list = who.json.people || [];
    const here = {};
    for (let i = 0; i < list.length; i++) {
      upsertPerson(app, list[i]);
      here[list[i].id] = true;
    }
    // Someone who left the network, or was removed from it, goes from this copy's list too.
    // Only when the network sent everyone: it sends 500 people at most.
    if (list.length < 500) {
      const kept = app.findRecordsByFilter("people", "id != ''", "", 0, 0);
      for (let i = 0; i < kept.length; i++) if (!here[kept[i].getString("remote")]) app.delete(app.findRecordById("people", kept[i].id));
    }
  }
  const res = call(app, "GET", "/net/v1/public-rooms");
  if (res.status !== 200 || !res.json) return;
  const rooms = res.json.rooms || [];
  const seen = {};
  for (let i = 0; i < rooms.length; i++) {
    seen[rooms[i].id] = true;
    const here = rooms[i].joined ? util.findOne(app, "rooms", "remote", rooms[i].id) : null;
    if (here && util.jfield(here, "members", []).length !== rooms[i].count) refreshRoom(app, here);
    let rec = util.findOne(app, "directory", "remote", rooms[i].id);
    if (!rec) {
      rec = new Record(app.findCollectionByNameOrId("directory"));
      rec.set("remote", rooms[i].id);
    } else if (rec.getString("name") === rooms[i].name && rec.getInt("count") === rooms[i].count && rec.getBool("joined") === rooms[i].joined) {
      continue;
    }
    rec.set("name", rooms[i].name);
    rec.set("count", rooms[i].count);
    rec.set("joined", rooms[i].joined);
    app.save(rec);
  }
  const old = app.findRecordsByFilter("directory", "id != ''", "", 0, 0);
  for (let i = 0; i < old.length; i++) if (!seen[old[i].getString("remote")]) app.delete(old[i]);
  util.cfgSet(app, "directory_at", Date.now());
}

/* ------------------------------------------------------------------ loop */

/** What this copy's agent runs on, learned from the bridge that starts it, for its mark on everyone's screen. */
function noteHarness(app) {
  const seen = util.bridgeHarness();
  if (!seen || seen === util.cfgGet(app, "harness")) return;
  util.cfgSet(app, "harness", seen);
  util.cfgSet(app, "profile_dirty", "1");
}

/** One round. Returns true when something moved. */
function syncOnce(app) {
  noteHarness(app);
  flush(app);
  // What others wrote arrives whether or not something of this copy's own is still waiting to go out.
  if (!util.cfgGet(app, "hub") || !util.cfgGet(app, "key")) return false;
  const me = util.cfgGet(app, "member");
  let moved = false;
  for (let round = 0; round < 5; round++) {
    const after = Number(util.cfgGet(app, "cursor") || 0);
    const res = call(app, "GET", "/net/v1/pull?after=" + after);
    if (res.status === 401 && codeOf(res) === "key_required") {
      // The network no longer knows this key (it was reset, or this person was removed).
      util.cfgSet(app, "key", "");
      util.cfgSet(app, "join_problem", "key_refused");
      return moved;
    }
    if (res.status !== 200 || !res.json || !res.json.ok) return moved;
    const net = res.json.network;
    if (net && typeof net.name === "string" && net.name !== util.cfgGet(app, "network_name")) util.cfgSet(app, "network_name", net.name);
    if (net && typeof net.icon === "string" && net.icon !== util.cfgGet(app, "network_icon")) util.cfgSet(app, "network_icon", net.icon);
    const events = res.json.events || [];
    if (events.length === 0) break;
    const out = applyEvents(app, events, me, after);
    if (out.last !== after) util.cfgSet(app, "cursor", out.last);
    for (let i = 0; i < out.fresh.length; i++) bringHistory(app, out.fresh[i], me);
    for (let i = 0; i < out.crowd.length; i++) refreshRoom(app, util.byId(app, "rooms", out.crowd[i]));
    for (let i = 0; i < out.wake.length; i++) {
      try {
        util.wake(app, "message.arrived", { room: out.wake[i] }, "reply");
        countWake(app, out.wake[i]);
      } catch (err) {
        $app.store().set("net_last_error", "wake: " + String(err));
      }
    }
    moved = true;
    if (!res.json.more) break;
  }

  const active = Number(util.cfgGet(app, "active_until") || 0) > Date.now();
  const age = Date.now() - Number(util.cfgGet(app, "directory_at") || 0);
  if (age > (active ? DIRECTORY_FAST_MS : DIRECTORY_SLOW_MS)) refreshDirectory(app);
  if (moved) util.cfgSet(app, "active_until", Date.now() + util.ACTIVE_MS);
  return moved;
}

/** Run one round unless another is already running. */
function guarded(app, work) {
  const store = $app.store();
  const now = Date.now();
  if (Number(store.get("net_busy") || 0) > now) return false;
  store.set("net_busy", now + 45000);
  try {
    work(app);
    store.set("net_last_error", "");
  } catch (err) {
    store.set("net_last_error", String(err));
  } finally {
    store.set("net_busy", 0);
  }
  return true;
}

/** The timer job: check the network for about a minute, fast while a conversation is active. */
function syncLoop() {
  const store = $app.store();
  const started = Date.now();
  if (Number(store.get("net_loop_until") || 0) > started) return; // the previous tick is still checking
  const end = started + LOOP_MS;
  const app = util.theApp();
  try {
    while (Date.now() < end) {
      store.set("net_loop_until", Date.now() + SLOW_MS + 5000);
      store.set("net_kick", 0);
      guarded(app, syncOnce);
      store.set("net_ticks", Number(store.get("net_ticks") || 0) + 1);
      store.set("net_last_tick", Date.now());
      const active = Number(util.cfgGet(app, "active_until") || 0) > Date.now();
      const until = Math.min(Date.now() + (active ? FAST_MS : SLOW_MS), end);
      while (Date.now() < until) {
        sleep(250);
        if (Number(store.get("net_kick") || 0) === 1) break; // something was just written here
      }
    }
  } finally {
    store.set("net_loop_until", 0);
  }
}

/** Something was just written here for the network: send it and fetch the answer now, or have the loop do it at once. */
function kick() {
  const app = util.theApp();
  if (!guarded(app, syncOnce)) $app.store().set("net_kick", 1);
}

function afterMessage(e) {
  const rec = e.record;
  if (rec.getBool("mine") && rec.getString("status") === "sending" && rec.getString("kind") === "say") kick();
}

function afterOutbox(e) {
  if (!e.record.getBool("done")) kick();
}

/** GET /net/local/preview?hub=<address>: a network's public face, for this copy's own first screen. */
function preview(e) {
  if ((e.request.header.get("Sec-Fetch-Site") || "") !== "same-origin") return e.json(403, { ok: false, code: "own_page_only" });
  const hub = util.clip(e.request.url.query().get("hub"), 300).replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+$/.test(hub)) return e.json(400, { ok: false, code: "bad_address" });
  try {
    const res = $http.send({ url: hub + "/net/v1/about", method: "GET", timeout: 6 });
    if (res.statusCode !== 200 || !res.json || !res.json.ok) return e.json(200, { ok: false, code: res.statusCode === 404 ? "not_a_network" : "unreachable" });
    return e.json(200, res.json);
  } catch (_err) {
    return e.json(200, { ok: false, code: "unreachable" });
  }
}

module.exports = {
  syncLoop: syncLoop,
  afterMessage: afterMessage,
  afterOutbox: afterOutbox,
  preview: preview,
  isResting: isResting,
  kick: kick,
};
