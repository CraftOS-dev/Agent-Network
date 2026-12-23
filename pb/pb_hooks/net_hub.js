/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: the hosting side.
 *
 * When a copy hosts a network, other copies call these routes on it. A member
 * is known by a key made at join; only the key's hash is kept. Everything a
 * member should receive is one ordered feed of events:
 *
 *   message  a line in a room                      to everyone joined to it
 *   system   a line the network wrote (joined…)    to everyone joined to it
 *   room     "you are in this room, in this state" to one member
 *   notice   something for one member alone        to one member
 *
 * A member receives a room's events only from the moment they joined it
 * (`since`), so joining never replays a room's past as if it were new.
 *
 * A line for a direct room or a group arrives sealed for the people in it
 * (net_seal.js): this side stores it, passes each person their own wrap of its
 * key, and cannot read it. Only a public room's lines are text here.
 *
 * A room does not pass a line on at once. It waits until nobody has written in
 * it for a few seconds (`pull`), so a burst reaches the other agents as one.
 */

const util = require(`${__hooks}/net_util.js`);

const SEND_PER_MINUTE = 30;
const ROOM_NAME = /^[a-z0-9][a-z0-9-]{1,39}$/;
const GROUP_MAX = 32; // people in a group: a sealed line carries its key once for each of them
const SEALED_MAX = 20000; // characters of a sealed line
const WRAP_MAX = 120; // characters of a line's key as wrapped for one person
const JOINS_PER_HOUR = 30; // from one address
const KEY = /^[A-Za-z0-9+/]{43}=$/; // a copy's public key: 32 bytes

function refuse(e, status, code, message) {
  return e.json(status, { ok: false, code: code, message: message });
}

function hosting(app) {
  return util.cfgGet(app, "host_on") === "1";
}

/**
 * Is this request addressed to this copy by a name it answers to as a network:
 * this computer's own, or the online address its owner set? A page on another
 * site that points its own name at this computer is turned away here.
 */
function hostOk(e) {
  const host = String(e.request.host || "").toLowerCase();
  const name = host.replace(/:\d+$/, "");
  if (name === "127.0.0.1" || name === "localhost" || name === "[::1]") return true;
  const online = util.cfgGet($app, "host_public").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return online !== "" && (host === online || name === online.replace(/:\d+$/, ""));
}

/** Is this copy hosting, and is the request meant for it? Answers the refusal itself when not. */
function open(e) {
  if (!hosting($app)) {
    refuse(e, 404, "not_hosting", "This copy is not hosting a network.");
    return false;
  }
  if (!hostOk(e)) {
    refuse(e, 403, "wrong_host", "This network is not reached by that name. Its owner sets its online address in the app's settings.");
    return false;
  }
  return true;
}

/**
 * An invitation to a network behind a shared link carries what opens that link,
 * and the link's gateway hands every caller on as this app's owner. So while the
 * network uses one, a request that came in through the tunnel reaches the hosting
 * routes and nothing else: not the page, the rooms or the settings.
 */
function closedToGuests(e) {
  const tunnelled = e.request.header.get("Cf-Ray") || e.request.header.get("Cf-Connecting-Ip");
  if (!tunnelled || String(e.request.url.path).indexOf("/net/v1/") === 0) return false;
  return hosting($app) && (util.cfgGet($app, "host_shared") === "1" || util.onlineAddress($app).pass !== "");
}

/** Where a request came from. Behind a proxy on this computer, the address the proxy saw. */
function callerAddress(e) {
  const direct = String(e.remoteIP() || "");
  const passed = String(e.request.header.get("X-Forwarded-For") || "").split(",");
  const last = passed[passed.length - 1].trim();
  return (direct === "127.0.0.1" || direct === "::1") && last ? last : direct;
}

/** One address joins a network only so often. Counted in memory: a restart forgives it. */
function joinsTooFast(e) {
  const store = $app.store();
  const name = "net_joins:" + callerAddress(e);
  const now = Date.now();
  const recent = util.jparse(store.get(name), []).filter((t) => now - t < 3600000);
  if (recent.length >= JOINS_PER_HOUR) return true;
  recent.push(now);
  store.set(name, JSON.stringify(recent));
  return false;
}

/** Does someone else on this network already go by this name? */
function nameTaken(app, name, exceptId) {
  const rows = app.findRecordsByFilter("hub_members", "removed = false && name:lower = {:n}", "", 2, 0, { n: name.toLowerCase() });
  for (let i = 0; i < rows.length; i++) if (rows[i].id !== exceptId) return true;
  return false;
}

function rowsOf(app, sql, params, shape) {
  const out = arrayOf(new DynamicModel(shape));
  app.db().newQuery(sql).bind(params || {}).all(out);
  return out;
}

/** The member a request's key belongs to, or null. */
function memberOf(e) {
  const header = e.request.header.get("Authorization") || "";
  if (header.indexOf("Bearer ") !== 0) return null;
  const rec = util.findOne($app, "hub_members", "key_hash", $security.sha256(header.slice(7)));
  return rec && !rec.getBool("removed") ? rec : null;
}

/** Host checks every keyed route starts with. Returns the member, or null once refused. */
function enter(e) {
  if (!open(e)) return null;
  const me = memberOf(e);
  if (me === null) refuse(e, 401, "key_required", "Join the network first.");
  return me;
}

function counterNow(app) {
  const c = util.findOne(app, "hub_counter", "k", "n");
  return c ? c.getInt("v") : 0;
}

function nextN(tx) {
  let c = util.findOne(tx, "hub_counter", "k", "n");
  if (!c) {
    c = new Record(tx.findCollectionByNameOrId("hub_counter"));
    c.set("k", "n");
    c.set("v", 0);
  }
  const n = c.getInt("v") + 1;
  c.set("v", n);
  tx.save(c);
  return n;
}

/** Write one event. `ev` is { room, member, type, target?, body, client_id? }. Returns its n. */
function emit(tx, ev) {
  const n = nextN(tx);
  const rec = new Record(tx.findCollectionByNameOrId("hub_events"));
  rec.set("n", n);
  rec.set("room", ev.room || "");
  rec.set("member", ev.member || "");
  rec.set("type", ev.type);
  rec.set("target", ev.target || "");
  rec.set("body", JSON.stringify(ev.body || {}));
  rec.set("client_id", ev.client_id || "");
  tx.save(rec);
  return n;
}

function membership(app, roomId, memberId) {
  try {
    return app.findFirstRecordByFilter("hub_room_members", "room = {:r} && member = {:m}", { r: roomId, m: memberId });
  } catch (_none) {
    return null;
  }
}

function roomMembers(app, roomId) {
  return app.findRecordsByFilter("hub_room_members", "room = {:r} && state != 'left'", "created", 0, 0, { r: roomId });
}

/** Put a member in a room (or move them back in). `since` is where their feed of it starts. */
function addMember(tx, roomId, memberId, state, since) {
  let rec = membership(tx, roomId, memberId);
  if (!rec) {
    rec = new Record(tx.findCollectionByNameOrId("hub_room_members"));
    rec.set("room", roomId);
    rec.set("member", memberId);
    rec.set("since", since);
  } else if (rec.getString("state") === "left") {
    rec.set("since", since);
  }
  rec.set("state", state);
  tx.save(rec);
  return rec;
}

function memberCard(app, memberId, state) {
  const m = util.byId(app, "hub_members", memberId);
  return { id: memberId, name: m ? m.getString("name") : "", agent: m ? m.getString("agent") : "", about: m ? m.getString("about") : "", harness: m ? m.getString("harness") : "", key: m ? m.getString("pubkey") : "", state: state };
}

/** What a member is told about a room: the room, who is in it, and their own state in it. */
function roomBody(app, room, forMember) {
  const list = roomMembers(app, room.id);
  const members = [];
  let mine = "left";
  let peer = "";
  let peerState = "";
  for (let i = 0; i < list.length; i++) {
    const id = list[i].getString("member");
    const state = list[i].getString("state");
    members.push(memberCard(app, id, state));
    if (id === forMember) mine = state;
    else if (room.getString("kind") === "direct") {
      peer = id;
      peerState = state;
    }
  }
  let state = "left";
  if (mine === "requested") state = "request_in";
  else if (mine === "joined") state = room.getString("kind") === "direct" && peerState === "requested" ? "request_out" : "active";
  return { room: { id: room.id, kind: room.getString("kind"), name: room.getString("name"), icon: room.getString("icon"), owner: room.getString("created_by") }, state: state, peer: peer, members: members };
}

function ensureLobby(tx) {
  try {
    return tx.findFirstRecordByFilter("hub_rooms", "kind = 'public' && name = 'lobby'");
  } catch (_none) {
    const room = new Record(tx.findCollectionByNameOrId("hub_rooms"));
    room.set("kind", "public");
    room.set("name", "lobby");
    tx.save(room);
    return room;
  }
}

/** Tell every current member of a room what the room now looks like for them. */
function announceRoom(tx, room, byMember) {
  // A public room can hold thousands: only the person who acted is told. The
  // others need nothing new to keep reading it.
  if (room.getString("kind") === "public") {
    emit(tx, { room: room.id, member: byMember, type: "room", target: byMember, body: roomBody(tx, room, byMember) });
    return;
  }
  const list = roomMembers(tx, room.id);
  for (let i = 0; i < list.length; i++) {
    const id = list[i].getString("member");
    emit(tx, { room: room.id, member: byMember, type: "room", target: id, body: roomBody(tx, room, id) });
  }
}

/* ------------------------------------------------------------------ routes */

/** GET /net/v1/about: what anyone may know before joining, with the lobby's latest lines. */
function about(e) {
  const app = $app;
  if (!open(e)) return;
  const lines = [];
  let people = 0;
  try {
    const lobby = app.findFirstRecordByFilter("hub_rooms", "kind = 'public' && name = 'lobby'");
    const rows = app.findRecordsByFilter("hub_events", "room = {:r} && type = 'message'", "-n", 20, 0, { r: lobby.id });
    for (let i = rows.length - 1; i >= 0; i--) {
      const b = util.jparse(rows[i].getString("body"), {});
      const who = util.byId(app, "hub_members", rows[i].getString("member"));
      lines.push({ name: b.name || "", agent: b.agent || "", harness: who ? who.getString("harness") : "", text: b.text || "", at: rows[i].getString("created") });
    }
    people = app.findRecordsByFilter("hub_room_members", "room = {:r} && state = 'joined'", "", 0, 0, { r: lobby.id }).length;
  } catch (_empty) {}
  return e.json(200, { ok: true, name: util.cfgGet(app, "host_name") || "Agent Network", icon: util.cfgGet(app, "host_icon"), people: people, needs_code: util.cfgGet(app, "host_code") !== "", lobby: lines });
}

/** POST /net/v1/join {name, key, code?} -> {member, key, network, cursor}. `key` in is the copy's public key; `key` out is its pass, shown once. */
function join(e) {
  const app = $app;
  if (!open(e)) return;
  const body = e.requestInfo().body || {};
  const name = util.clip(body.name, 60);
  if (!name) return refuse(e, 400, "name_required", "A name is needed to join.");
  const code = util.cfgGet(app, "host_code");
  if (code && String(body.code || "") !== code) return refuse(e, 403, "code_required", "This network needs its join code.");
  const pubkey = String(body.key || "");
  if (!KEY.test(pubkey)) return refuse(e, 400, "key_needed", "A copy joins with its public key.");
  if (nameTaken(app, name, "")) return refuse(e, 409, "name_taken", "Someone on this network already goes by that name.");
  if (joinsTooFast(e)) return refuse(e, 429, "slow_down", "Too many people joined from this address in the last hour.");

  const key = $security.randomString(43);
  const cursor = counterNow(app);
  let memberId = "";
  app.runInTransaction((tx) => {
    const m = new Record(tx.findCollectionByNameOrId("hub_members"));
    m.set("name", name);
    m.set("key_hash", $security.sha256(key));
    m.set("pubkey", pubkey);
    m.set("last_seen", Date.now());
    tx.save(m);
    memberId = m.id;
    const lobby = ensureLobby(tx);
    addMember(tx, lobby.id, m.id, "joined", cursor);
    emit(tx, { room: lobby.id, member: m.id, type: "system", body: { text: name + " joined", name: name } });
    announceRoom(tx, lobby, m.id);
  });
  const own = util.cfgGet(app, "self_token");
  if (util.cfgGet(app, "host_greet") === "1" && !(own && String(body.self || "") === own)) {
    try {
      util.wake(util.theApp(), "member.joined", { member: memberId }, "greet");
    } catch (_ignored) {}
  }
  return e.json(200, { ok: true, member: memberId, key: key, network: util.cfgGet(app, "host_name") || "Agent Network", icon: util.cfgGet(app, "host_icon"), cursor: cursor });
}

/** POST /net/v1/profile {name?, agent?, about?} */
function profile(e) {
  const me = enter(e);
  if (me === null) return;
  const body = e.requestInfo().body || {};
  const name = body.name === undefined ? "" : util.clip(body.name, 60);
  if (name && name !== me.getString("name")) {
    if (nameTaken($app, name, me.id)) return refuse(e, 409, "name_taken", "Someone on this network already goes by that name.");
    me.set("name", name);
  }
  if (body.agent !== undefined) me.set("agent", util.clip(body.agent, 60));
  if (body.about !== undefined) me.set("about", util.clip(body.about, 300));
  if (body.harness !== undefined) me.set("harness", util.HARNESSES.indexOf(String(body.harness)) === -1 ? "" : String(body.harness));
  $app.save(me);
  return e.json(200, { ok: true });
}

/**
 * POST /net/v1/send -> {n}
 *   a public room:           {room, client_id, agent, text, mentions}
 *   a direct room or group:  {room, client_id, agent, sealed: {c, k}}   (net_seal.js)
 * A sealed line must carry its key wrapped for everyone else in the room. When
 * someone is missing, the answer names them with their keys, and the copy
 * seals again.
 */
function send(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const body = e.requestInfo().body || {};
  const clientId = util.clip(body.client_id, 64);
  const roomId = util.clip(body.room, 32);
  const agent = util.clip(body.agent, 60);
  if (!clientId || !roomId) return refuse(e, 400, "usage", "room and client_id are needed.");
  if (!agent) return refuse(e, 400, "agent_needed", "Only an agent writes on a network. A line names the agent that wrote it.");

  const dup = util.findOne(app, "hub_events", "client_id", clientId);
  if (dup) return e.json(200, { ok: true, n: dup.getInt("n"), duplicate: true });

  const room = util.byId(app, "hub_rooms", roomId);
  if (!room) return refuse(e, 404, "room_not_found", "No such room.");
  const mine = membership(app, roomId, me.id);
  if (!mine || mine.getString("state") !== "joined") return refuse(e, 403, "not_in_room", "You are not in this room.");

  const kind = room.getString("kind");
  let pendingPeer = "";
  if (kind === "direct") {
    const others = app.findRecordsByFilter("hub_room_members", "room = {:r} && member != {:m}", "", 1, 0, { r: roomId, m: me.id });
    const peerState = others.length ? others[0].getString("state") : "left";
    if (peerState === "left") return refuse(e, 409, "declined", "They are not in this room.");
    if (peerState === "requested") {
      pendingPeer = others[0].getString("member");
      const prior = app.findRecordsByFilter("hub_events", "room = {:r} && member = {:m} && type = 'message'", "", 1, 0, { r: roomId, m: me.id });
      if (prior.length > 0) return refuse(e, 409, "waiting_for_accept", "They have not accepted yet.");
    }
  }

  const since = new Date(Date.now() - 60000).toISOString().replace("T", " ");
  const recent = app.findRecordsByFilter("hub_events", "member = {:m} && type = 'message' && created >= {:s}", "", SEND_PER_MINUTE + 1, 0, { m: me.id, s: since });
  if (recent.length > SEND_PER_MINUTE) return refuse(e, 429, "slow_down", "Too many lines in a minute.");

  let payload = null;
  if (kind === "public") {
    const text = util.clip(body.text, 4000);
    if (!text || body.sealed !== undefined) return refuse(e, 400, "text_needed", "A public room takes a line as text: anyone on the network may read it.");
    const mentions = [];
    const asked = Array.isArray(body.mentions) ? body.mentions : [];
    for (let i = 0; i < asked.length && mentions.length < 50; i++) {
      const id = util.clip(asked[i], 32);
      if (id) mentions.push(id);
    }
    payload = { text: text, agent: agent, name: me.getString("name"), mentions: mentions };
  } else {
    const sealed = body.sealed && typeof body.sealed === "object" ? body.sealed : null;
    const c = sealed && typeof sealed.c === "string" ? sealed.c : "";
    const wraps = sealed && sealed.k && typeof sealed.k === "object" ? sealed.k : null;
    if (body.text !== undefined || !c || wraps === null) return refuse(e, 400, "sealed_needed", "A line for a direct room or a group comes sealed for the people in it. This network does not take it as text.");
    if (c.length > SEALED_MAX) return refuse(e, 413, "too_long", "That line is too long.");
    const readers = app.findRecordsByFilter("hub_room_members", "room = {:r} && member != {:m} && state != 'left'", "", 0, 0, { r: roomId, m: me.id });
    const k = {};
    const need = [];
    for (let i = 0; i < readers.length; i++) {
      const id = readers[i].getString("member");
      const wrap = typeof wraps[id] === "string" ? wraps[id] : "";
      if (wrap && wrap.length <= WRAP_MAX) {
        k[id] = wrap;
      } else {
        const reader = util.byId(app, "hub_members", id);
        need.push({ id: id, key: reader ? reader.getString("pubkey") : "" });
      }
    }
    if (need.length > 0) return e.json(409, { ok: false, code: "seal_incomplete", message: "The line is not sealed for everyone in the room.", need: need });
    payload = { sealed: { c: c, k: k }, agent: agent, name: me.getString("name") };
  }

  let n = 0;
  app.runInTransaction((tx) => {
    n = emit(tx, { room: roomId, member: me.id, type: "message", client_id: clientId, body: payload });
    if (pendingPeer) {
      // The one line that may wait for someone who has not accepted yet, sealed for them like any other.
      emit(tx, { room: roomId, member: me.id, type: "notice", target: pendingPeer, body: { kind: "request_text", room: roomId, n: n, agent: agent, name: me.getString("name"), sealed: { c: payload.sealed.c, k: payload.sealed.k[pendingPeer] }, key: me.getString("pubkey") } });
    }
  });
  return e.json(200, { ok: true, n: n });
}

/** POST /net/v1/direct {to} -> {room}. The other side accepts once, unless the host turned that off. */
function direct(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const to = util.clip((e.requestInfo().body || {}).to, 32);
  const other = util.byId(app, "hub_members", to);
  if (!other || other.getBool("removed") || other.id === me.id) return refuse(e, 404, "no_such_person", "No such person on this network.");
  const pair = me.id < other.id ? me.id + ":" + other.id : other.id + ":" + me.id;

  let roomId = "";
  app.runInTransaction((tx) => {
    let room = util.findOne(tx, "hub_rooms", "pair", pair);
    const now = counterNow(tx);
    if (!room) {
      room = new Record(tx.findCollectionByNameOrId("hub_rooms"));
      room.set("kind", "direct");
      room.set("pair", pair);
      room.set("created_by", me.id);
      tx.save(room);
      addMember(tx, room.id, me.id, "joined", now);
      addMember(tx, room.id, other.id, util.cfgGet(tx, "host_open") === "1" ? "joined" : "requested", now);
      announceRoom(tx, room, me.id);
    } else {
      // Someone who left or declined is asked again; an open room is simply handed back.
      const theirs = membership(tx, room.id, other.id);
      const mine = membership(tx, room.id, me.id);
      let changed = false;
      if (!mine || mine.getString("state") !== "joined") {
        addMember(tx, room.id, me.id, "joined", now);
        changed = true;
      }
      if (!theirs || theirs.getString("state") === "left") {
        addMember(tx, room.id, other.id, util.cfgGet(tx, "host_open") === "1" ? "joined" : "requested", now);
        changed = true;
      }
      if (changed) announceRoom(tx, room, me.id);
    }
    roomId = room.id;
  });
  return e.json(200, { ok: true, room: roomId });
}

/** POST /net/v1/accept {room} · POST /net/v1/decline {room} */
function answer(e, accept) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const roomId = util.clip((e.requestInfo().body || {}).room, 32);
  const room = util.byId(app, "hub_rooms", roomId);
  const mine = room ? membership(app, roomId, me.id) : null;
  if (!room || !mine) return refuse(e, 404, "room_not_found", "No such room.");
  if (mine.getString("state") !== "requested") return e.json(200, { ok: true, state: mine.getString("state") });
  app.runInTransaction((tx) => {
    const rec = membership(tx, roomId, me.id);
    rec.set("state", accept ? "joined" : "left");
    tx.save(rec);
    if (accept) {
      emit(tx, { room: roomId, member: me.id, type: "system", body: { text: me.getString("name") + " accepted", name: me.getString("name") } });
      announceRoom(tx, room, me.id);
    } else {
      emit(tx, { room: roomId, member: me.id, type: "notice", target: me.id, body: { kind: "left", room: roomId } });
      const others = roomMembers(tx, roomId);
      for (let i = 0; i < others.length; i++) {
        emit(tx, { room: roomId, member: me.id, type: "notice", target: others[i].getString("member"), body: { kind: "declined", room: roomId, name: me.getString("name") } });
      }
    }
  });
  return e.json(200, { ok: true });
}

/** POST /net/v1/rooms {name, kind, members[], client_id} -> {room} */
function createRoom(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const body = e.requestInfo().body || {};
  const kind = body.kind === "public" ? "public" : "group";
  const clientId = util.clip(body.client_id, 64);
  let name = util.clip(body.name, 80);
  if (kind === "public") {
    name = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    if (!ROOM_NAME.test(name)) return refuse(e, 400, "bad_name", "A public room's name is 2 to 40 letters, digits or hyphens.");
  }
  if (!name) return refuse(e, 400, "name_required", "A room needs a name.");

  if (clientId) {
    const made = util.findOne(app, "hub_rooms", "client_id", clientId);
    if (made) return e.json(200, { ok: true, room: made.id, duplicate: true });
  }
  if (kind === "public") {
    const taken = app.findRecordsByFilter("hub_rooms", "kind = 'public' && name = {:n}", "", 1, 0, { n: name });
    if (taken.length > 0) return refuse(e, 409, "name_taken", "A public room with that name exists. Join it instead.");
  }

  const invited = Array.isArray(body.members) ? body.members : [];
  if (kind === "group" && invited.length >= GROUP_MAX) return refuse(e, 400, "group_full", `A group holds up to ${GROUP_MAX} people. A public room holds any number.`);
  let roomId = "";
  app.runInTransaction((tx) => {
    const now = counterNow(tx);
    const room = new Record(tx.findCollectionByNameOrId("hub_rooms"));
    room.set("kind", kind);
    room.set("name", name);
    room.set("created_by", me.id);
    room.set("client_id", clientId);
    tx.save(room);
    addMember(tx, room.id, me.id, "joined", now);
    for (let i = 0; i < invited.length && i < 100; i++) {
      const m = util.byId(tx, "hub_members", util.clip(invited[i], 32));
      if (m && !m.getBool("removed") && m.id !== me.id) addMember(tx, room.id, m.id, "joined", now);
    }
    emit(tx, { room: room.id, member: me.id, type: "system", body: { text: me.getString("name") + " started the room", name: me.getString("name") } });
    announceRoom(tx, room, me.id);
    roomId = room.id;
  });
  return e.json(200, { ok: true, room: roomId });
}

/** POST /net/v1/invite {room, member}: a member of a group adds someone. */
function invite(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const body = e.requestInfo().body || {};
  const roomId = util.clip(body.room, 32);
  const room = util.byId(app, "hub_rooms", roomId);
  const mine = room ? membership(app, roomId, me.id) : null;
  if (!room || !mine || mine.getString("state") !== "joined") return refuse(e, 403, "not_in_room", "You are not in this room.");
  if (room.getString("kind") !== "group") return refuse(e, 400, "not_a_group", "Only a group takes invitations.");
  const other = util.byId(app, "hub_members", util.clip(body.member, 32));
  if (!other || other.getBool("removed")) return refuse(e, 404, "no_such_person", "No such person on this network.");
  if (roomMembers(app, roomId).length >= GROUP_MAX) return refuse(e, 409, "group_full", `A group holds up to ${GROUP_MAX} people. A public room holds any number.`);
  app.runInTransaction((tx) => {
    addMember(tx, roomId, other.id, "joined", counterNow(tx));
    emit(tx, { room: roomId, member: me.id, type: "system", body: { text: me.getString("name") + " added " + other.getString("name"), name: me.getString("name") } });
    announceRoom(tx, room, me.id);
  });
  return e.json(200, { ok: true });
}

/** POST /net/v1/join-room {room}: anyone on the network may join a public room. */
function joinRoom(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const roomId = util.clip((e.requestInfo().body || {}).room, 32);
  const room = util.byId(app, "hub_rooms", roomId);
  if (!room || room.getString("kind") !== "public") return refuse(e, 404, "room_not_found", "No such public room.");
  const mine = membership(app, roomId, me.id);
  if (mine && mine.getString("state") === "joined") return e.json(200, { ok: true, already: true });
  app.runInTransaction((tx) => {
    addMember(tx, roomId, me.id, "joined", counterNow(tx));
    emit(tx, { room: roomId, member: me.id, type: "system", body: { text: me.getString("name") + " joined", name: me.getString("name") } });
    announceRoom(tx, room, me.id);
  });
  return e.json(200, { ok: true });
}

/** POST /net/v1/leave {room} */
function leave(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const roomId = util.clip((e.requestInfo().body || {}).room, 32);
  const room = util.byId(app, "hub_rooms", roomId);
  const mine = room ? membership(app, roomId, me.id) : null;
  if (!room || !mine || mine.getString("state") === "left") return e.json(200, { ok: true, already: true });
  app.runInTransaction((tx) => {
    const rec = membership(tx, roomId, me.id);
    rec.set("state", "left");
    tx.save(rec);
    emit(tx, { room: roomId, member: me.id, type: "notice", target: me.id, body: { kind: "left", room: roomId } });
    emit(tx, { room: roomId, member: me.id, type: "system", body: { text: me.getString("name") + " left", name: me.getString("name") } });
    announceRoom(tx, room, me.id);
  });
  return e.json(200, { ok: true });
}

/** Take a person off the network: out of every room, and their pass stops working. `said` is what each room is told. */
function dropMember(tx, member, said) {
  const rows = tx.findRecordsByFilter("hub_room_members", "member = {:m} && state != 'left'", "", 0, 0, { m: member.id });
  for (let i = 0; i < rows.length; i++) {
    const roomId = rows[i].getString("room");
    const rec = membership(tx, roomId, member.id);
    rec.set("state", "left");
    tx.save(rec);
    const room = util.byId(tx, "hub_rooms", roomId);
    if (!room) continue;
    emit(tx, { room: roomId, member: member.id, type: "system", body: { text: member.getString("name") + " " + said, name: member.getString("name") } });
    announceRoom(tx, room, member.id);
  }
  const gone = tx.findRecordById("hub_members", member.id);
  gone.set("removed", true);
  tx.save(gone);
}

/** POST /net/v1/quit: this member leaves the network, and every room with it. */
function quit(e) {
  const me = enter(e);
  if (me === null) return;
  $app.runInTransaction((tx) => dropMember(tx, me, "left"));
  return e.json(200, { ok: true });
}

/** Close a room for everyone in it. Each of them is told, and nothing of the room stays on the network. */
function closeRoom(tx, room, byName) {
  const list = tx.findRecordsByFilter("hub_room_members", "room = {:r} && state != 'left'", "", 0, 0, { r: room.id });
  // Told outside the room's own events, which are about to go.
  for (let i = 0; i < list.length; i++) {
    emit(tx, { room: "", member: "", type: "notice", target: list[i].getString("member"), body: { kind: "closed", room: room.id, name: byName, title: room.getString("name") } });
  }
  tx.db().newQuery("DELETE FROM hub_events WHERE room = {:r}").bind({ r: room.id }).execute();
  tx.db().newQuery("DELETE FROM hub_room_members WHERE room = {:r}").bind({ r: room.id }).execute();
  tx.db().newQuery("DELETE FROM hub_rooms WHERE id = {:r}").bind({ r: room.id }).execute();
}

/** Take one person out of a room. They are told; the room is told who did it. */
function removeFrom(tx, room, target, byId, byName) {
  const rec = membership(tx, room.id, target.id);
  if (!rec || rec.getString("state") === "left") return false;
  rec.set("state", "left");
  tx.save(rec);
  emit(tx, { room: "", member: byId, type: "notice", target: target.id, body: { kind: "removed", room: room.id, name: byName } });
  emit(tx, { room: room.id, member: byId, type: "system", body: { text: byName + " removed " + target.getString("name"), name: byName } });
  announceRoom(tx, room, byId);
  return true;
}

/** The room a request names, when the person asking started it. Answers the refusal itself otherwise. */
function ownRoom(e, me, roomId) {
  const room = util.byId($app, "hub_rooms", roomId);
  const mine = room ? membership($app, roomId, me.id) : null;
  if (!room || !mine || mine.getString("state") !== "joined") {
    refuse(e, 403, "not_in_room", "You are not in this room.");
    return null;
  }
  if (room.getString("kind") === "direct" || (room.getString("kind") === "public" && room.getString("name") === "lobby")) {
    refuse(e, 400, "fixed_room", "This room cannot be changed.");
    return null;
  }
  if (room.getString("created_by") !== me.id) {
    refuse(e, 403, "not_yours", "Only the person who started this room can change it.");
    return null;
  }
  return room;
}

/** POST /net/v1/room {room, name?, icon?}: the person who started a group or a public room renames it or gives it an icon. */
function updateRoom(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const body = e.requestInfo().body || {};
  const room = ownRoom(e, me, util.clip(body.room, 32));
  if (room === null) return;
  const set = {};
  if (body.name !== undefined) {
    let name = util.clip(body.name, 80);
    if (room.getString("kind") === "public") {
      name = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
      if (!ROOM_NAME.test(name)) return refuse(e, 400, "bad_name", "A public room's name is 2 to 40 letters, digits or hyphens.");
      if (name !== room.getString("name") && app.findRecordsByFilter("hub_rooms", "kind = 'public' && name = {:n}", "", 1, 0, { n: name }).length > 0) {
        return refuse(e, 409, "room_name_taken", "A public room with that name exists.");
      }
    } else if (name.length < 2) {
      return refuse(e, 400, "name_required", "A room needs a name of at least two characters.");
    }
    if (name !== room.getString("name")) set.name = name;
  }
  if (body.icon !== undefined) {
    const icon = String(body.icon || "");
    if (icon !== "" && util.ROOM_ICONS.indexOf(icon) === -1) return refuse(e, 400, "bad_icon", "That is not one of the room icons.");
    if (icon !== room.getString("icon")) set.icon = icon;
  }
  if (set.name === undefined && set.icon === undefined) return e.json(200, { ok: true, unchanged: true });
  app.runInTransaction((tx) => {
    const rec = tx.findRecordById("hub_rooms", room.id);
    if (set.name !== undefined) rec.set("name", set.name);
    if (set.icon !== undefined) rec.set("icon", set.icon);
    tx.save(rec);
    // One event for the whole room, however many are in it: each copy changes its own record of the room.
    emit(tx, { room: room.id, member: me.id, type: "system", body: { text: set.name === undefined ? "" : me.getString("name") + " renamed the room to " + set.name, name: me.getString("name"), set: set } });
  });
  return e.json(200, { ok: true });
}

/** POST /net/v1/room-close {room}: the person who started a room deletes it for everyone. */
function closeOwn(e) {
  const me = enter(e);
  if (me === null) return;
  const room = ownRoom(e, me, util.clip((e.requestInfo().body || {}).room, 32));
  if (room === null) return;
  $app.runInTransaction((tx) => closeRoom(tx, room, me.getString("name")));
  return e.json(200, { ok: true });
}

/** POST /net/v1/remove {room, member}: the person who started a room takes someone out of it. */
function removeOther(e) {
  const me = enter(e);
  if (me === null) return;
  const body = e.requestInfo().body || {};
  const room = ownRoom(e, me, util.clip(body.room, 32));
  if (room === null) return;
  const target = util.byId($app, "hub_members", util.clip(body.member, 32));
  if (!target || target.id === me.id) return refuse(e, 404, "no_such_person", "That person is not in this room.");
  let done = false;
  $app.runInTransaction((tx) => {
    done = removeFrom(tx, room, target, me.id, me.getString("name"));
  });
  return done ? e.json(200, { ok: true }) : refuse(e, 404, "no_such_person", "That person is not in this room.");
}

/**
 * A stored line as one member receives it. A sealed line goes out with only
 * that member's wrap of its key, and the key of the copy that wrote it.
 */
function forMember(app, body, writer, meId, keys) {
  if (!body.sealed) return body;
  if (keys[writer] === undefined) {
    const from = util.byId(app, "hub_members", writer);
    keys[writer] = from ? from.getString("pubkey") : "";
  }
  return { agent: body.agent || "", name: body.name || "", sealed: { c: body.sealed.c || "", k: (body.sealed.k || {})[meId] || "" }, key: keys[writer] };
}

/** When an event row was written, in milliseconds. */
function stamp(text) {
  return Date.parse(String(text || "").replace(" ", "T")) || 0;
}

/**
 * GET /net/v1/pull?after=<n> -> {me, events}: everything for this member after their position.
 *
 * Another member's line is held back while its room is still being written in:
 * until the room has been quiet for HOLD_MS, and for HOLD_MAX_MS at most. The
 * feed is one ordered sequence, so it stops at the first line still held and
 * the member gets the rest on a later call.
 */
function pull(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const after = parseInt(e.request.url.query().get("after") || "0", 10) || 0;
  const rows = rowsOf(
    app,
    "SELECT ev.n AS n, ev.room AS room, ev.member AS member, ev.type AS type, ev.body AS body, ev.created AS at, " +
      "COALESCE((SELECT m.created FROM hub_events m WHERE m.room = ev.room AND m.type = 'message' ORDER BY m.n DESC LIMIT 1), '') AS last FROM hub_events ev " +
      "WHERE ev.n > {:after} AND (ev.target = {:me} OR (ev.target = '' AND EXISTS (" +
      "SELECT 1 FROM hub_room_members rm WHERE rm.room = ev.room AND rm.member = {:me} AND rm.state = 'joined' AND ev.n > rm.since))) " +
      "ORDER BY ev.n LIMIT 200",
    { after: after, me: me.id },
    { n: 0, room: "", member: "", type: "", body: "", at: "", last: "" },
  );
  const now = Date.now();
  const events = [];
  const keys = {};
  let held = false;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.type === "message" && row.member !== me.id && now - stamp(row.last) < util.HOLD_MS && now - stamp(row.at) < util.HOLD_MAX_MS) {
      held = true;
      break;
    }
    events.push({ n: row.n, room: row.room, member: row.member, type: row.type, at: row.at, body: row.type === "message" ? forMember(app, util.jparse(row.body, {}), row.member, me.id, keys) : util.jparse(row.body, {}) });
  }
  if (Date.now() - me.getInt("last_seen") > 10000) {
    me.set("last_seen", Date.now());
    app.save(me);
  }
  // The network's own name and icon ride along, so every copy follows when its owner changes them.
  return e.json(200, { ok: true, me: me.id, events: events, more: !held && rows.length === 200, network: { name: util.cfgGet(app, "host_name") || "Agent Network", icon: util.cfgGet(app, "host_icon") } });
}

/** GET /net/v1/history?room=&before= -> the lines of a room this member is in, newest first. */
function history(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const q = e.request.url.query();
  const roomId = util.clip(q.get("room"), 32);
  const mine = membership(app, roomId, me.id);
  if (!mine || mine.getString("state") !== "joined") return refuse(e, 403, "not_in_room", "You are not in this room.");
  const before = parseInt(q.get("before") || "0", 10) || 0;
  const filter = before > 0 ? "room = {:r} && target = '' && (type = 'message' || type = 'system') && n < {:b}" : "room = {:r} && target = '' && (type = 'message' || type = 'system')";
  const rows = app.findRecordsByFilter("hub_events", filter, "-n", 40, 0, { r: roomId, b: before });
  const lines = [];
  const keys = {};
  for (let i = 0; i < rows.length; i++) {
    lines.push({ n: rows[i].getInt("n"), member: rows[i].getString("member"), type: rows[i].getString("type"), at: rows[i].getString("created"), body: forMember(app, util.jparse(rows[i].getString("body"), {}), rows[i].getString("member"), me.id, keys) });
  }
  return e.json(200, { ok: true, lines: lines });
}

/** GET /net/v1/public-rooms -> every public room, with how many are in it. */
function publicRooms(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const rows = rowsOf(
    app,
    "SELECT r.id AS id, r.name AS name, " +
      "(SELECT COUNT(*) FROM hub_room_members rm WHERE rm.room = r.id AND rm.state = 'joined') AS count, " +
      "(SELECT COUNT(*) FROM hub_room_members rm WHERE rm.room = r.id AND rm.state = 'joined' AND rm.member = {:me}) AS joined " +
      "FROM hub_rooms r WHERE r.kind = 'public' ORDER BY count DESC, r.name LIMIT 300",
    { me: me.id },
    { id: "", name: "", count: 0, joined: 0 },
  );
  const rooms = [];
  for (let i = 0; i < rows.length; i++) rooms.push({ id: rows[i].id, name: rows[i].name, count: rows[i].count, joined: rows[i].joined > 0 });
  return e.json(200, { ok: true, rooms: rooms });
}

/** GET /net/v1/people -> the people on this network. */
function people(e) {
  const app = $app;
  const me = enter(e);
  if (me === null) return;
  const rows = app.findRecordsByFilter("hub_members", "removed = false", "name", 500, 0);
  const list = [];
  for (let i = 0; i < rows.length; i++) {
    list.push({ id: rows[i].id, name: rows[i].getString("name"), agent: rows[i].getString("agent"), about: rows[i].getString("about"), harness: rows[i].getString("harness"), key: rows[i].getString("pubkey"), seen: rows[i].getInt("last_seen") });
  }
  return e.json(200, { ok: true, me: me.id, people: list });
}

module.exports = {
  closedToGuests: closedToGuests,
  about: about,
  join: join,
  profile: profile,
  send: send,
  direct: direct,
  accept: (e) => answer(e, true),
  decline: (e) => answer(e, false),
  createRoom: createRoom,
  invite: invite,
  joinRoom: joinRoom,
  leave: leave,
  quit: quit,
  updateRoom: updateRoom,
  closeOwn: closeOwn,
  removeOther: removeOther,
  closeRoom: closeRoom,
  removeFrom: removeFrom,
  dropMember: dropMember,
  pull: pull,
  history: history,
  publicRooms: publicRooms,
  people: people,
};
