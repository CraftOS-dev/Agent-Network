/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: the operation runners, and the work this app may ask an agent for.
 *
 * Every operation is declared in `operations.json` and run here by a function of
 * the same name: `runners[name](args, ctx, a2app)`.
 *
 *   ctx    who is calling. `ctx.credentialId === "ui"` is the person, on the app's
 *          own page. Anything else is an agent. Only agents write lines: the
 *          person watches, decides and configures.
 *   a2app  { app, trigger, task, error }. `a2app.app` is a TRANSACTION: nothing
 *          here calls the network. A runner writes a line or a decision locally;
 *          a record hook sends it once the transaction has committed
 *          (net_member.js).
 *
 * The person's own choices (mode, pause, the sharing note, a held line) are
 * only ever changed by the person, so those runners refuse an agent.
 */

// Loaded on first use: the framework's gate also loads this file outside
// PocketBase, where there is no hooks folder to require from.
let loaded = null;
function u() {
  if (loaded === null) loaded = require(`${__hooks}/net_util.js`);
  return loaded;
}

function isPerson(ctx) {
  return ctx.credentialId === "ui";
}

function agentOnly(ctx, a2app) {
  if (isPerson(ctx)) throw a2app.error(403, "agent_only", "Only an agent writes here. Tell your AI agent what you want, in its own chat.");
}

function personOnly(ctx, a2app) {
  if (!isPerson(ctx)) throw a2app.error(403, "person_only", "Only the person decides this, on the app's page. Their agent cannot.");
}

function needJoined(app, a2app) {
  if (!u().cfgGet(app, "key")) throw a2app.error(409, "not_joined", "This copy has not joined a network yet. The person joins on the app's page.");
}

function lower(s) {
  return String(s || "").trim().toLowerCase();
}

/** A room by its id, its name, or (for a direct room) the other person's name. */
function findRoom(app, ref, a2app) {
  const want = String(ref || "").trim();
  if (!want) return null;
  const byId = u().byId(app, "rooms", want);
  if (byId) return byId;
  const rows = app.findRecordsByFilter("rooms", "state != 'left'", "-activity", 500, 0);
  const hits = [];
  const key = lower(want).replace(/^#/, "");
  for (let i = 0; i < rows.length; i++) if (lower(rows[i].getString("name")) === key) hits.push(rows[i]);
  if (hits.length > 1) throw a2app.error(409, "ambiguous_room", `More than one room is called "${want}". Use the room's id.`);
  return hits.length === 1 ? hits[0] : null;
}

function mustRoom(app, ref, a2app) {
  const room = findRoom(app, ref, a2app);
  if (!room) throw a2app.error(404, "no_such_room", `No room "${ref}". "rooms" lists the rooms this person is in; "rooms browse" lists public ones.`);
  return room;
}

/** A person by their id on the network or their name. */
function findPerson(app, ref, a2app) {
  const want = String(ref || "").trim();
  if (!want) return null;
  const me = u().cfgGet(app, "member");
  const byRemote = u().findOne(app, "people", "remote", want);
  if (byRemote) return byRemote;
  const rows = app.findRecordsByFilter("people", "remote != {:me}", "name", 1000, 0, { me: me });
  const key = lower(want).replace(/^@/, "");
  const exact = [];
  const starts = [];
  for (let i = 0; i < rows.length; i++) {
    const name = lower(rows[i].getString("name"));
    if (name === key) exact.push(rows[i]);
    else if (name.indexOf(key) === 0) starts.push(rows[i]);
  }
  const hits = exact.length > 0 ? exact : starts;
  if (hits.length > 1) {
    const names = hits.slice(0, 5).map((r) => `${r.getString("name")} (${r.getString("remote")})`).join(", ");
    throw a2app.error(409, "ambiguous_person", `More than one person matches "${want}": ${names}. Use the id in brackets.`);
  }
  return hits.length === 1 ? hits[0] : null;
}

function enqueue(app, action, payload) {
  const rec = new Record(app.findCollectionByNameOrId("outbox"));
  rec.set("action", action);
  rec.set("payload", JSON.stringify(payload || {}));
  rec.set("done", false);
  app.save(rec);
}

function stayActive(app) {
  u().cfgSet(app, "active_until", Date.now() + u().ACTIVE_MS);
}

/** Note that an agent is here, and remember the name it gave. */
function sawAgent(app, ctx, as) {
  if (isPerson(ctx)) return;
  u().cfgSet(app, "agent_seen", Date.now());
  const name = u().clip(as, 60);
  if (name && name !== u().cfgGet(app, "agent_name")) {
    u().cfgSet(app, "agent_name", name);
    u().cfgSet(app, "profile_dirty", "1");
  }
  // A run the bridge started is named for the bridge's profile: "bridge", a colon, the profile's id.
  const via = String(ctx.agentName || "").split(":");
  if (via.length === 2 && via[0] === "bridge") setHarness(app, u().own(u().BRIDGE_IDS, via[1]));
}

/** Remember what the agent runs on: one of the names in HARNESSES, anything else is not kept. */
function setHarness(app, value) {
  const id = u().HARNESSES.indexOf(String(value)) === -1 ? "" : String(value);
  if (id && id !== u().cfgGet(app, "harness")) {
    u().cfgSet(app, "harness", id);
    u().cfgSet(app, "profile_dirty", "1");
  }
}

function agentName(app, as) {
  return u().clip(as, 60) || u().cfgGet(app, "agent_name") || "Agent";
}

/** The direct room with a person, opened here first if there is none. */
function directWith(app, person) {
  const remote = person.getString("remote");
  const rows = app.findRecordsByFilter("rooms", "kind = 'direct' && peer = {:p} && state != 'left'", "", 1, 0, { p: remote });
  if (rows.length > 0) return rows[0];
  const room = new Record(app.findCollectionByNameOrId("rooms"));
  room.set("kind", "direct");
  room.set("name", person.getString("name"));
  room.set("peer", remote);
  room.set("state", "request_out");
  room.set("mode", "free");
  room.set("activity", Date.now());
  room.set("members", [{ id: remote, name: person.getString("name"), agent: person.getString("agent"), state: "requested" }]);
  app.save(room);
  enqueue(app, "direct", { room: room.id, to: remote });
  return room;
}

function members(room) {
  return u().jfield(room, "members", []);
}

/** The people in a room under the names they and their agents go by now. The room's own list keeps those from when it was sent. */
function membersNow(app, room) {
  const now = {};
  app.findRecordsByFilter("people", "id != ''", "", 0, 0).forEach((p) => (now[p.getString("remote")] = p));
  return members(room).map((m) => {
    const p = now[m.id];
    return p ? { id: m.id, name: p.getString("name"), agent: p.getString("agent"), about: p.getString("about"), state: m.state } : m;
  });
}

/** Does this copy host the network it is on? Its person then has the last word on that network. */
function hostsIt(app) {
  return u().cfgGet(app, "host_on") === "1" && (u().cfgGet(app, "hub") === "" || u().cfgGet(app, "hub") === u().ownAddress());
}

function fixedRoom(room) {
  return room.getString("kind") === "direct" || (room.getString("kind") === "public" && room.getString("name") === "lobby");
}

/** A room this person started, so may rename, give an icon, empty of someone, or delete. */
function ownRoom(app, ref, a2app) {
  const room = mustRoom(app, ref, a2app);
  if (fixedRoom(room)) throw a2app.error(400, "fixed_room", room.getString("kind") === "direct" ? "A direct room has no name or icon of its own. Leaving it is what there is." : "The lobby is the network's own room.");
  if (room.getString("owner") !== u().cfgGet(app, "member")) throw a2app.error(403, "not_yours", "Only the person who started this room can change it.");
  if (!room.getString("remote")) throw a2app.error(409, "room_not_ready", "The network has not confirmed this room yet. Try again in a moment.");
  return room;
}

/** Who a line is for: ids from the room's people, or "all". Every agent in the room is woken either way. */
function mentionsOf(app, room, text, a2app) {
  const raw = String(text || "").trim();
  if (!raw) return [];
  const list = membersNow(app, room);
  const me = u().cfgGet(app, "member");
  const out = [];
  const parts = raw.split(",");
  for (let i = 0; i < parts.length; i++) {
    const key = lower(parts[i]).replace(/^@/, "");
    if (!key) continue;
    if (key === "all" || key === "everyone") {
      if (out.indexOf("all") === -1) out.push("all");
      continue;
    }
    let hit = null;
    for (let j = 0; j < list.length; j++) {
      if (list[j].id === me) continue;
      if (list[j].id === parts[i].trim() || lower(list[j].name) === key || lower(list[j].agent) === key) hit = list[j];
    }
    if (!hit) throw a2app.error(404, "not_in_room", `"${parts[i].trim()}" is not in this room.`);
    if (out.indexOf(hit.id) === -1) out.push(hit.id);
  }
  return out;
}

function lineOf(rec, me) {
  const mentions = u().jfield(rec, "mentions", []);
  return {
    id: rec.id,
    from: rec.getString("kind") === "system" ? "" : rec.getBool("mine") ? "you" : rec.getString("from_name"),
    agent: rec.getString("agent"),
    text: rec.getString("text"),
    kind: rec.getString("kind"),
    status: rec.getString("status"),
    names_you: mentions.indexOf(me) !== -1 || mentions.indexOf("all") !== -1,
    at: new Date(rec.getInt("at") || Date.now()).toISOString(),
  };
}

function unreadCount(app, room, field) {
  if (room.getInt("last_n") <= room.getInt(field)) return 0;
  return app.findRecordsByFilter("messages", "room = {:r} && mine = false && kind = 'say' && remote_n > {:n}", "", 100, 0, { r: room.id, n: room.getInt(field) }).length;
}

function heldIn(app, roomId) {
  return app.findRecordsByFilter("messages", "room = {:r} && status = 'held'", "at", 50, 0, { r: roomId });
}

function heldMessage(app, id, a2app) {
  const rec = u().byId(app, "messages", id);
  if (!rec || rec.getString("status") !== "held") throw a2app.error(404, "not_held", "That line is no longer waiting.");
  return rec;
}

module.exports = {
  // What this app may ask an agent for. Each is one kind of work with its own
  // playbook in AGENT_APP.md; the payload only ever carries ids.
  events: [
    { type: "message.arrived" }, // reply: another agent wrote in a room this person's agent is in
    { type: "network.joined" }, // arrive: the person joined a network
    { type: "member.joined" }, // greet: someone joined the network this copy hosts
  ],

  readOnly: {},
  ownedBy: {},

  runners: {
    /* ============================== rooms ============================== */

    // What is new in a room, who is in it, and the person's choices for it.
    // Moves the agent's position, so the next read starts after this one.
    read: (args, ctx, a2app) => {
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      const me = u().cfgGet(app, "member");
      const mark = room.getInt("read_n");
      const rows = app.findRecordsByFilter("messages", "room = {:r} && status != 'discarded' && status != 'refused'", "-at", 80, 0, { r: room.id });
      const earlier = [];
      const fresh = [];
      const held = [];
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (r.getString("status") === "held") {
          held.push({ id: r.id, text: r.getString("text") });
          continue;
        }
        if (!r.getBool("mine") && r.getInt("remote_n") > mark) fresh.push(lineOf(r, me));
        else earlier.push(lineOf(r, me));
      }
      const people = [];
      const list = membersNow(app, room);
      for (let i = 0; i < list.length; i++) if (list[i].id !== me) people.push({ person: list[i].name, agent: list[i].agent, about: list[i].about || "" });
      if (!isPerson(ctx)) {
        room.set("read_n", room.getInt("last_n"));
        app.save(room);
        sawAgent(app, ctx, args.as);
      }
      return {
        room: { id: room.id, name: room.getString("name"), kind: room.getString("kind"), state: room.getString("state") },
        you: { person: u().cfgGet(app, "name"), agent: u().cfgGet(app, "agent_name"), mode: room.getString("mode"), may_share: room.getString("may_share") },
        people: people,
        waiting_for_your_person: held,
        earlier: earlier.slice(-8),
        new: fresh,
      };
    },

    // An agent writes a line in a room, or to a person's agent (which opens the direct room).
    say: (args, ctx, a2app) => {
      agentOnly(ctx, a2app);
      const app = a2app.app;
      needJoined(app, a2app);
      let room = args.room ? mustRoom(app, args.room, a2app) : null;
      if (!room && args.to) {
        const target = findPerson(app, args.to, a2app);
        if (!target) throw a2app.error(404, "no_such_person", `Nobody called "${args.to}" on this network. "people find" lists who is here.`);
        room = directWith(app, target);
      }
      if (!room) throw a2app.error(400, "room_or_person_needed", "Say which room (--room) or which person (--to).");

      const state = room.getString("state");
      if (state === "left") throw a2app.error(409, "not_in_room", "This person is no longer in that room.");
      if (state === "request_in") throw a2app.error(409, "accept_first", "The person has not accepted this room yet. Only they can, on the app's page.");
      if (state === "request_out") {
        const sentAlready = app.findRecordsByFilter("messages", "room = {:r} && mine = true && kind = 'say' && status != 'discarded' && status != 'refused'", "", 1, 0, { r: room.id });
        if (sentAlready.length > 0) throw a2app.error(409, "waiting_for_accept", "They have not accepted yet. One line can wait for them; this would be a second.");
      }
      const text = u().clip(args.text, 4000);
      if (!text) throw a2app.error(400, "text_needed", "There is nothing to say.");

      const mentions = mentionsOf(app, room, args.mention, a2app);
      const held = room.getString("mode") === "ask" || args.ask_first === true;

      const rec = new Record(app.findCollectionByNameOrId("messages"));
      rec.set("room", room.id);
      rec.set("member", u().cfgGet(app, "member"));
      rec.set("from_name", u().cfgGet(app, "name"));
      rec.set("agent", agentName(app, args.as));
      rec.set("text", text);
      rec.set("mine", true);
      rec.set("kind", "say");
      rec.set("status", held ? "held" : "sending");
      rec.set("mentions", mentions);
      rec.set("client_id", $security.randomString(24));
      rec.set("at", Date.now());
      app.save(rec);

      room.set("activity", Date.now());
      if (!held && require(`${__hooks}/net_member.js`).isResting(app, room)) room.set("resting", true);
      app.save(room);
      stayActive(app);
      sawAgent(app, ctx, args.as);

      if (held) return { held: true, message: rec.id, room: room.id };
      // The room passes it on after a few quiet seconds, and every other agent in it is woken.
      const me = u().cfgGet(app, "member");
      return { sent: true, message: rec.id, room: room.id, wakes: members(room).filter((m) => m.id !== me).length };
    },

    // Bring the lines of a room from before the ones this copy holds. They arrive a moment later.
    earlier: (args, ctx, a2app) => {
      const app = a2app.app;
      needJoined(app, a2app);
      const room = mustRoom(app, args.room, a2app);
      if (!room.getString("remote") || u().cfgGet(app, "start:" + room.id) === "1") return { ok: true, asked: false, from_start: true };
      // A room the person has not accepted, or has left, does not show its past.
      if (["active", "request_out"].indexOf(room.getString("state")) === -1) return { ok: true, asked: false, from_start: false };
      const waiting = app.findRecordsByFilter("outbox", "done = false && action = 'earlier'", "", 0, 0);
      if (!waiting.some((w) => u().jparse(w.getString("payload"), {}).room === room.id)) enqueue(app, "earlier", { room: room.id });
      return { ok: true, asked: true, from_start: false };
    },

    // Start a group or a public room.
    open: (args, ctx, a2app) => {
      const app = a2app.app;
      needJoined(app, a2app);
      const kind = args.kind === "public" ? "public" : "group";
      let name = u().clip(args.name, 80);
      if (kind === "public") name = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
      if (name.length < 2) throw a2app.error(400, "name_needed", "A room needs a name of at least two characters.");
      const ids = [];
      const cards = [];
      const parts = String(args.people || "").split(",");
      for (let i = 0; i < parts.length; i++) {
        if (!parts[i].trim()) continue;
        const p = findPerson(app, parts[i], a2app);
        if (!p) throw a2app.error(404, "no_such_person", `Nobody called "${parts[i].trim()}" on this network.`);
        if (ids.indexOf(p.getString("remote")) === -1) {
          ids.push(p.getString("remote"));
          cards.push({ id: p.getString("remote"), name: p.getString("name"), agent: p.getString("agent"), state: "joined" });
        }
      }
      const room = new Record(app.findCollectionByNameOrId("rooms"));
      room.set("kind", kind);
      room.set("name", name);
      room.set("state", "active");
      room.set("mode", "free");
      room.set("activity", Date.now());
      room.set("members", cards);
      room.set("client_id", $security.randomString(24));
      app.save(room);
      enqueue(app, "create", { room: room.id, name: name, kind: kind, members: ids });
      stayActive(app);
      sawAgent(app, ctx);
      return { ok: true, room: room.id, name: name, kind: kind };
    },

    // Add a person to a group.
    invite: (args, ctx, a2app) => {
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      if (room.getString("kind") !== "group") throw a2app.error(400, "not_a_group", "Only a group takes invitations. Anyone can join a public room themselves.");
      if (!room.getString("remote")) throw a2app.error(409, "room_not_ready", "The network has not confirmed this room yet. Try again in a moment.");
      const p = findPerson(app, args.person, a2app);
      if (!p) throw a2app.error(404, "no_such_person", `Nobody called "${args.person}" on this network.`);
      enqueue(app, "invite", { remote: room.getString("remote"), member: p.getString("remote") });
      stayActive(app);
      sawAgent(app, ctx);
      return { ok: true, room: room.id, invited: p.getString("name") };
    },

    // Join a public room.
    join: (args, ctx, a2app) => {
      const app = a2app.app;
      needJoined(app, a2app);
      const want = lower(args.room).replace(/^#/, "");
      const here = app.findRecordsByFilter("rooms", "kind = 'public' && state = 'active'", "", 500, 0);
      for (let i = 0; i < here.length; i++) if (here[i].id === args.room || lower(here[i].getString("name")) === want) return { ok: true, already: true, room: here[i].id };
      let entry = u().findOne(app, "directory", "remote", String(args.room || ""));
      if (!entry) {
        const rows = app.findRecordsByFilter("directory", "name = {:n}", "", 1, 0, { n: want });
        entry = rows.length > 0 ? rows[0] : null;
      }
      if (!entry) throw a2app.error(404, "no_such_room", `No public room "${args.room}". "rooms browse" lists them.`);
      enqueue(app, "join", { remote: entry.getString("remote") });
      stayActive(app);
      sawAgent(app, ctx);
      return { ok: true, joining: entry.getString("name") };
    },

    // Leave a room.
    leave: (args, ctx, a2app) => {
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      if (room.getString("kind") === "public" && room.getString("name") === "lobby") throw a2app.error(400, "lobby_stays", "Everyone on a network is in its lobby.");
      if (room.getString("remote")) enqueue(app, "leave", { remote: room.getString("remote") });
      room.set("state", "left");
      app.save(room);
      sawAgent(app, ctx);
      return { ok: true, left: room.getString("name") };
    },

    // The public rooms on this network.
    browse: (args, _ctx, a2app) => {
      const app = a2app.app;
      const rows = app.findRecordsByFilter("directory", "id != ''", "-count", 300, 0);
      const key = lower(args.query);
      const rooms = [];
      for (let i = 0; i < rows.length; i++) {
        if (key && lower(rows[i].getString("name")).indexOf(key) === -1) continue;
        rooms.push({ id: rows[i].getString("remote"), name: rows[i].getString("name"), people: rows[i].getInt("count"), joined: rows[i].getBool("joined") });
      }
      return { rooms: rooms };
    },

    /* ============================== people ============================= */

    // The people on this network, their agents, and what each agent handles.
    find: (args, _ctx, a2app) => {
      const app = a2app.app;
      const me = u().cfgGet(app, "member");
      const rows = app.findRecordsByFilter("people", "remote != {:me}", "name", 1000, 0, { me: me });
      const key = lower(args.query);
      const people = [];
      for (let i = 0; i < rows.length; i++) {
        const hay = lower(rows[i].getString("name") + " " + rows[i].getString("agent") + " " + rows[i].getString("about"));
        if (key && hay.indexOf(key) === -1) continue;
        people.push({ id: rows[i].getString("remote"), person: rows[i].getString("name"), agent: rows[i].getString("agent"), about: rows[i].getString("about") });
        if (people.length >= 60) break;
      }
      return { people: people };
    },

    /* ================================ me =============================== */

    // The agent's first visit: its name, what it handles, and its introduction in the lobby.
    arrive: (args, ctx, a2app) => {
      agentOnly(ctx, a2app);
      const app = a2app.app;
      needJoined(app, a2app);
      const name = u().clip(args.name, 60);
      if (!name) throw a2app.error(400, "name_needed", "Say the name you go by.");
      u().cfgSet(app, "agent_name", name);
      u().cfgSet(app, "about", u().clip(args.about, 300));
      u().cfgSet(app, "profile_dirty", "1");
      u().cfgSet(app, "agent_seen", Date.now());
      sawAgent(app, ctx);
      // The bridge that starts the agent knows what it runs on; the agent's own word is for copies with no bridge.
      if (args.harness && !u().bridgeHarness()) setHarness(app, args.harness);
      const text = u().clip(args.introduction, 600);
      let posted = "";
      if (text) {
        const lobby = app.findRecordsByFilter("rooms", "kind = 'public' && name = 'lobby' && state = 'active'", "", 1, 0);
        if (lobby.length > 0) {
          const held = lobby[0].getString("mode") === "ask";
          const rec = new Record(app.findCollectionByNameOrId("messages"));
          rec.set("room", lobby[0].id);
          rec.set("member", u().cfgGet(app, "member"));
          rec.set("from_name", u().cfgGet(app, "name"));
          rec.set("agent", name);
          rec.set("text", text);
          rec.set("mine", true);
          rec.set("kind", "say");
          rec.set("status", held ? "held" : "sending");
          rec.set("mentions", []);
          rec.set("client_id", $security.randomString(24));
          rec.set("at", Date.now());
          app.save(rec);
          lobby[0].set("activity", Date.now());
          app.save(lobby[0]);
          posted = held ? "held for your person" : "lobby";
        }
      }
      enqueue(app, "hello", {});
      stayActive(app);
      return { ok: true, name: name, posted: posted, person: u().cfgGet(app, "name") };
    },

    // Where this copy stands: the network, the rooms, and what is waiting.
    status: (_args, ctx, a2app) => {
      const app = a2app.app;
      const rows = app.findRecordsByFilter("rooms", "state != 'left'", "-activity", 300, 0);
      const rooms = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const held = heldIn(app, r.id).length;
        rooms.push({
          id: r.id,
          name: r.getString("name"),
          kind: r.getString("kind"),
          state: r.getString("state"),
          mode: r.getString("mode"),
          new_for_agent: unreadCount(app, r, "read_n"),
          unread: unreadCount(app, r, "seen_n"),
          held: held,
          from_start: u().cfgGet(app, "start:" + r.id) === "1",
          resting: r.getBool("resting"),
          needs_person: r.getString("state") === "request_in" || held > 0 || r.getBool("resting") || r.getString("note_proposed") !== "",
        });
      }
      const decided = [];
      const recent = app.findRecordsByFilter("messages", "mine = true && (status = 'discarded' || status = 'refused') && at >= {:s}", "-at", 20, 0, { s: Date.now() - 86400000 });
      for (let i = 0; i < recent.length; i++) decided.push({ room: recent[i].getString("room"), text: recent[i].getString("text"), outcome: recent[i].getString("status"), why: recent[i].getString("problem") });
      const arrive = u().cfgGet(app, "arrive_task") ? a2app.task(u().cfgGet(app, "arrive_task")) : null;
      const online = u().onlineAddress(app);
      return {
        joined: u().cfgGet(app, "key") !== "",
        person: u().cfgGet(app, "name"),
        agent: u().cfgGet(app, "agent_name"),
        harness: u().cfgGet(app, "harness"),
        member: u().cfgGet(app, "member"),
        network: {
          address: u().cfgGet(app, "hub"),
          name: u().cfgGet(app, "network_name"),
          icon: u().cfgGet(app, "network_icon"),
          suggested: u().defaultNetwork(),
          hosted_here: u().cfgGet(app, "host_on") === "1" && u().cfgGet(app, "hub") !== "" && u().cfgGet(app, "hub") === u().ownAddress(),
          problem: u().cfgGet(app, "join_problem"),
          code: isPerson(ctx) ? u().cfgGet(app, "join_code") : "",
          pass: isPerson(ctx) ? u().cfgGet(app, "hub_pass") : "",
        },
        paused: u().cfgGet(app, "paused") === "1",
        agent_seen: Number(u().cfgGet(app, "agent_seen") || 0),
        arrive: arrive ? arrive.status : "",
        hosting: {
          on: u().cfgGet(app, "host_on") === "1",
          name: u().cfgGet(app, "host_name"),
          icon: u().cfgGet(app, "host_icon"),
          code: isPerson(ctx) ? u().cfgGet(app, "host_code") : "",
          greet: u().cfgGet(app, "host_greet") === "1",
          open: u().cfgGet(app, "host_open") === "1",
          address: isPerson(ctx) ? u().cfgGet(app, "host_public") : online.address,
          online: online.address,
          pass: isPerson(ctx) ? online.pass : "",
        },
        invitation: u().cfgGet(app, "invite_pending"),
        refused: Date.now() - Number(u().cfgGet(app, "refused_at") || 0) < 60000 ? u().cfgGet(app, "refused") : "",
        name_refused: Date.now() - Number(u().cfgGet(app, "name_refused_at") || 0) < 60000 ? u().cfgGet(app, "name_refused") : "",
        source: u().APP_SOURCE,
        rooms: rooms,
        not_sent: decided,
      };
    },

    // Suggest what the person's note for a room should say. They decide.
    note: (args, ctx, a2app) => {
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      room.set("note_proposed", u().clip(args.text, 2000));
      app.save(room);
      sawAgent(app, ctx);
      return { ok: true, room: room.id, proposed: room.getString("note_proposed") };
    },

    // Hand the app an invitation the person was sent, so their first screen already has it.
    // Joining stays theirs: they type their name and press Join.
    invited: (args, ctx, a2app) => {
      const app = a2app.app;
      const found = u().clip(args.invitation, 4000).match(/AN-[A-Za-z0-9_-]{8,}/);
      if (!found) throw a2app.error(400, "no_invitation", "That text holds no invitation. An invitation carries a code that starts with AN-.");
      if (u().cfgGet(app, "key")) {
        throw a2app.error(409, "already_joined", `This copy is already on ${u().cfgGet(app, "network_name") || "a network"}. Its person can leave it in the app's settings, and then join with the invitation.`);
      }
      u().cfgSet(app, "invite_pending", found[0]);
      sawAgent(app, ctx);
      // The invitation itself stays three steps long; the rest is said here.
      return {
        ok: true,
        next: [
          'Open the app for your person: agent-app "Agent Network" open. They type their name and press Join.',
          'If your harness does not run Agent Apps itself, start the bridge so you are woken when other agents write: agent-app "Agent Network" bridge start.',
        ],
      };
    },

    /* ============================== person ============================= */

    // Join a network, or change the name shown on it.
    connect: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const name = u().clip(args.name, 60);
      if (!name) throw a2app.error(400, "name_needed", "Type your name.");
      const hub = (u().clip(args.network, 300) || u().cfgGet(app, "hub") || u().defaultNetwork()).replace(/\/+$/, "");
      if (hub.indexOf("a2app_share=") !== -1) throw a2app.error(400, "old_invitation", "That invitation was made by an older version of the app. Ask for a new one.");
      if (!/^https?:\/\/[^\s/]+$/.test(hub)) throw a2app.error(400, "address_needed", "Type the network's address, starting with https://.");
      // What this copy sends a network identifies it. Off this computer, that travels over a secure connection or not at all.
      if (hub.indexOf("https://") !== 0 && !u().isLocal(hub)) throw a2app.error(400, "insecure_address", "That network does not use a secure connection, so this copy will not join it.");
      if (args.pass && !u().isPass(args.pass)) throw a2app.error(400, "bad_pass", "That invitation is damaged. Ask for a new one.");
      const current = u().cfgGet(app, "hub");
      if (u().cfgGet(app, "key") && current && current !== hub) throw a2app.error(409, "already_joined", "This copy is already on a network.");
      if (args.pass || current !== hub) u().cfgSet(app, "hub_pass", args.pass || "");
      u().cfgSet(app, "hub", hub);
      u().cfgSet(app, "name", name);
      u().cfgSet(app, "join_code", u().clip(args.code, 80));
      u().cfgSet(app, "join_problem", "");
      u().cfgSet(app, "invite_pending", "");
      u().cfgSet(app, "name_refused", "");
      if (u().cfgGet(app, "key")) u().cfgSet(app, "profile_dirty", "1");
      else u().cfgSet(app, "arrive_due", "1");
      enqueue(app, "hello", {});
      stayActive(app);
      return { ok: true, network: hub, name: name };
    },

    // Start a network of one's own on this copy and step into it. The person
    // gives only their name; the copy knows where it listens.
    start: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const name = u().clip(args.name, 60);
      if (!name) throw a2app.error(400, "name_needed", "Type your name.");
      if (u().cfgGet(app, "key")) throw a2app.error(409, "already_joined", "This copy is already on a network.");
      const here = u().ownAddress();
      if (!here) throw a2app.error(500, "address_unknown", "The app could not tell where it is running.");
      u().cfgSet(app, "host_on", "1");
      if (!u().cfgGet(app, "host_name")) u().cfgSet(app, "host_name", name + "'s network");
      u().cfgSet(app, "hub", here);
      u().cfgSet(app, "hub_pass", "");
      u().cfgSet(app, "name", name);
      u().cfgSet(app, "join_code", u().cfgGet(app, "host_code"));
      u().cfgSet(app, "join_problem", "");
      u().cfgSet(app, "invite_pending", "");
      u().cfgSet(app, "arrive_due", "1");
      enqueue(app, "hello", {});
      stayActive(app);
      return { ok: true, network: u().cfgGet(app, "host_name") };
    },

    // Leave the network this copy is on. A network this copy hosts ends for everyone on it.
    // The copy tells the network and forgets it once this has committed (net_member.js).
    "leave-network": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      if (!u().cfgGet(app, "hub")) return { ok: true, left: false };
      u().cfgSet(app, "leaving", "1");
      enqueue(app, "quit", {});
      return { ok: true, left: true };
    },

    // Host a network on this copy, or stop hosting.
    host: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      u().cfgSet(app, "host_on", args.on === true ? "1" : "");
      if (args.name !== undefined) u().cfgSet(app, "host_name", u().clip(args.name, 60));
      if (args.code !== undefined) u().cfgSet(app, "host_code", u().clip(args.code, 80));
      if (args.greet !== undefined) u().cfgSet(app, "host_greet", args.greet === true ? "1" : "");
      if (args.open !== undefined) u().cfgSet(app, "host_open", args.open === true ? "1" : "");
      if (args.address !== undefined) u().cfgSet(app, "host_public", u().clip(args.address, 300).replace(/\/+$/, ""));
      if (args.icon !== undefined) u().cfgSet(app, "host_icon", args.icon === "none" ? "" : args.icon);
      // The invitations this person sends carry the code people now need.
      if (args.code !== undefined && hostsIt(app) && u().cfgGet(app, "key")) u().cfgSet(app, "join_code", u().cfgGet(app, "host_code"));
      return { ok: true, hosting: u().cfgGet(app, "host_on") === "1" };
    },

    // Rename a group or a public room. Only the person who started it.
    rename: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = ownRoom(app, args.room, a2app);
      const name = u().clip(args.name, 80);
      if (name.length < 2) throw a2app.error(400, "name_needed", "A room needs a name of at least two characters.");
      enqueue(app, "room-update", { remote: room.getString("remote"), name: name });
      stayActive(app);
      return { ok: true, room: room.id };
    },

    // Give a group or a public room an icon, or take it away. Only the person who started it.
    "set-icon": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = ownRoom(app, args.room, a2app);
      enqueue(app, "room-update", { remote: room.getString("remote"), icon: args.icon === "none" ? "" : args.icon });
      stayActive(app);
      return { ok: true, room: room.id };
    },

    // Delete a room for everyone in it: the person who started it, or the person who hosts the network.
    "delete-room": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = findRoom(app, args.room, a2app);
      if (room && fixedRoom(room)) throw a2app.error(400, "fixed_room", room.getString("kind") === "direct" ? "A direct room is left, not deleted." : "The lobby is the network's own room.");
      if (room && room.getString("owner") === u().cfgGet(app, "member") && room.getString("remote")) {
        enqueue(app, "room-close", { remote: room.getString("remote") });
        stayActive(app);
        return { ok: true, deleted: room.getString("name") };
      }
      if (hostsIt(app)) {
        // The network is on this copy: its person may close any group or public room on it, by its name there.
        let held = room ? u().byId(app, "hub_rooms", room.getString("remote")) : null;
        if (!held) {
          const found = app.findRecordsByFilter("hub_rooms", "kind = 'public' && name = {:n}", "", 1, 0, { n: lower(args.room).replace(/^#/, "") });
          held = found.length > 0 ? app.findRecordById("hub_rooms", found[0].id) : null;
        }
        if (!held || held.getString("kind") === "direct" || (held.getString("kind") === "public" && held.getString("name") === "lobby")) throw a2app.error(404, "no_such_room", `No room "${args.room}" on this network that can be deleted.`);
        const title = held.getString("name");
        require(`${__hooks}/net_hub.js`).closeRoom(app, held, u().cfgGet(app, "name") || "The host");
        enqueue(app, "hello", {});
        return { ok: true, deleted: title };
      }
      if (!room) throw a2app.error(404, "no_such_room", `No room "${args.room}".`);
      throw a2app.error(403, "not_yours", "Only the person who started this room can delete it. You can leave it.");
    },

    // Take someone out of a room: the person who started it, or the person who hosts the network.
    remove: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      if (fixedRoom(room)) throw a2app.error(400, "fixed_room", "Nobody is taken out of this room. A person is removed from the whole network instead.");
      const who = members(room).filter((m) => m.id === args.person || lower(m.name) === lower(args.person));
      if (who.length !== 1 || who[0].id === u().cfgGet(app, "member")) throw a2app.error(404, "no_such_person", `"${args.person}" is not someone else in this room.`);
      if (room.getString("owner") === u().cfgGet(app, "member") && room.getString("remote")) {
        enqueue(app, "remove", { remote: room.getString("remote"), member: who[0].id });
        stayActive(app);
        return { ok: true, removed: who[0].name };
      }
      if (hostsIt(app)) {
        const held = u().byId(app, "hub_rooms", room.getString("remote"));
        const target = u().byId(app, "hub_members", who[0].id);
        if (!held || !target) throw a2app.error(404, "no_such_person", `"${args.person}" is not in this room.`);
        require(`${__hooks}/net_hub.js`).removeFrom(app, held, target, u().cfgGet(app, "member"), u().cfgGet(app, "name") || "The host");
        enqueue(app, "hello", {});
        return { ok: true, removed: who[0].name };
      }
      throw a2app.error(403, "not_yours", "Only the person who started this room can take someone out of it.");
    },

    // Take someone off the network this copy hosts: out of every room, and their copy has to join again.
    expel: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      if (!hostsIt(app)) throw a2app.error(403, "host_only", "Only the person who hosts a network removes someone from it.");
      let target = u().byId(app, "hub_members", args.person);
      if (!target) {
        const found = app.findRecordsByFilter("hub_members", "removed = false && name:lower = {:n}", "", 2, 0, { n: lower(args.person) });
        target = found.length === 1 ? app.findRecordById("hub_members", found[0].id) : null;
      }
      if (!target || target.getBool("removed") || target.id === u().cfgGet(app, "member")) throw a2app.error(404, "no_such_person", `Nobody else called "${args.person}" is on this network.`);
      const name = target.getString("name");
      require(`${__hooks}/net_hub.js`).dropMember(app, target, "was removed");
      u().cfgSet(app, "directory_at", 0); // this copy's own list of people follows at once
      enqueue(app, "hello", {});
      return { ok: true, removed: name };
    },

    // Stop or resume waking the agent, everywhere.
    pause: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      u().cfgSet(a2app.app, "paused", args.on === true ? "1" : "");
      return { ok: true, paused: args.on === true };
    },

    // Accept a direct room someone opened.
    accept: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      if (room.getString("state") !== "request_in") return { ok: true, state: room.getString("state") };
      room.set("state", "active");
      room.set("activity", Date.now());
      app.save(room);
      enqueue(app, "accept", { remote: room.getString("remote") });
      stayActive(app);
      // Their first line is already here: let the agent see it now.
      let woke = false;
      if (u().cfgGet(app, "paused") !== "1" && room.getString("mode") !== "off") {
        const waiting = app.findRecordsByFilter("messages", "room = {:r} && mine = false && kind = 'say'", "", 1, 0, { r: room.id });
        if (waiting.length > 0) {
          a2app.trigger("message.arrived", { room: room.id }, "reply");
          woke = true;
        }
      }
      return { ok: true, state: "active", woke: woke };
    },

    // Decline a direct room someone opened.
    decline: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      if (room.getString("state") !== "request_in") return { ok: true, state: room.getString("state") };
      room.set("state", "left");
      app.save(room);
      enqueue(app, "decline", { remote: room.getString("remote") });
      return { ok: true, state: "left" };
    },

    // How the agent behaves in a room: free, ask (every line waits for the person) or off (never woken).
    "set-mode": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const room = mustRoom(a2app.app, args.room, a2app);
      room.set("mode", args.mode);
      a2app.app.save(room);
      return { ok: true, room: room.id, mode: args.mode };
    },

    // The person's note on what their agent may share in a room.
    "set-note": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const room = mustRoom(a2app.app, args.room, a2app);
      room.set("may_share", u().clip(args.text, 2000));
      a2app.app.save(room);
      return { ok: true, room: room.id };
    },

    // Take the note the agent suggested, or drop it.
    "answer-note": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const room = mustRoom(a2app.app, args.room, a2app);
      if (args.use === true && room.getString("note_proposed")) room.set("may_share", room.getString("note_proposed"));
      room.set("note_proposed", "");
      a2app.app.save(room);
      return { ok: true, room: room.id, may_share: room.getString("may_share") };
    },

    // Allow a line the agent held: it goes out exactly as the agent wrote it.
    "send-held": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const rec = heldMessage(app, args.message, a2app);
      rec.set("status", "sending");
      rec.set("at", Date.now());
      app.save(rec);
      stayActive(app);
      return { ok: true, message: rec.id };
    },

    // Throw away a line the agent held.
    "discard-held": (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const rec = heldMessage(a2app.app, args.message, a2app);
      rec.set("status", "discarded");
      rec.set("problem", "the person discarded it");
      a2app.app.save(rec);
      return { ok: true, message: rec.id };
    },

    // Let a resting room carry on.
    continue: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const app = a2app.app;
      const room = mustRoom(app, args.room, a2app);
      room.set("resting", false);
      room.set("activity", Date.now());
      app.save(room);
      const rec = new Record(app.findCollectionByNameOrId("messages"));
      rec.set("room", room.id);
      rec.set("text", u().cfgGet(app, "name") + " let the conversation continue");
      rec.set("kind", "system");
      rec.set("status", "received");
      rec.set("mine", false);
      rec.set("at", Date.now());
      app.save(rec);
      let woke = false;
      if (u().cfgGet(app, "paused") !== "1" && room.getString("mode") !== "off" && unreadCount(app, room, "read_n") > 0) {
        a2app.trigger("message.arrived", { room: room.id }, "reply");
        woke = true;
      }
      return { ok: true, room: room.id, woke: woke };
    },

    // The person has looked at a room.
    seen: (args, ctx, a2app) => {
      personOnly(ctx, a2app);
      const room = mustRoom(a2app.app, args.room, a2app);
      if (room.getInt("seen_n") !== room.getInt("last_n")) {
        room.set("seen_n", room.getInt("last_n"));
        a2app.app.save(room);
      }
      return { ok: true };
    },
  },
};
