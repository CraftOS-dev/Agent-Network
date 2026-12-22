/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: every collection of the app.
 *
 * MEMBER SIDE (this copy, beside its person's agent)
 *   net_config   this copy's settings and keys. Closed: it holds the key.
 *   rooms        the rooms this person is in, with the person's own choices for
 *                each (mode, sharing note). Those choices never leave.
 *   messages     the mirror of those rooms, plus a line the agent wrote that is
 *                still held here for the person to allow.
 *   people       the people this copy has met on the network.
 *   directory    the network's public rooms, as last fetched.
 *   outbox       things this copy still has to tell the network.
 *
 * HOSTING SIDE (only used when this copy hosts a network)
 *   hub_members, hub_rooms, hub_room_members, hub_events, hub_counter
 *
 * The View reads rooms, messages, people and directory through the records API;
 * every change goes through an operation.
 */
migrate(
  (app) => {
    const closed = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null };
    const readable = { listRule: "", viewRule: "", createRule: null, updateRule: null, deleteRule: null };
    const stamps = [
      { type: "autodate", name: "created", onCreate: true, system: true },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true, system: true },
    ];
    const make = (rules, name, fields, indexes) =>
      app.save(new Collection(Object.assign({}, rules, { type: "base", name: name, fields: fields.concat(stamps), indexes: indexes || [] })));

    /* ------------------------------------------------------------ member */

    make(
      closed,
      "net_config",
      [
        { type: "text", name: "k", required: true, max: 64 },
        { type: "text", name: "v", max: 4000 },
      ],
      ["CREATE UNIQUE INDEX idx_net_config_k ON net_config (k)"],
    );

    make(
      readable,
      "rooms",
      [
        { type: "text", name: "remote", max: 32 },
        { type: "select", name: "kind", required: true, values: ["direct", "group", "public"], maxSelect: 1 },
        { type: "text", name: "name", max: 80 },
        { type: "text", name: "peer", max: 32 },
        { type: "select", name: "state", required: true, values: ["active", "request_in", "request_out", "left"], maxSelect: 1 },
        { type: "select", name: "mode", required: true, values: ["free", "ask", "off"], maxSelect: 1 },
        { type: "text", name: "may_share", max: 2000 },
        { type: "text", name: "note_proposed", max: 2000 },
        { type: "number", name: "last_n", onlyInt: true },
        { type: "number", name: "read_n", onlyInt: true },
        { type: "number", name: "seen_n", onlyInt: true },
        { type: "bool", name: "resting" },
        { type: "text", name: "woken_day", max: 10 },
        { type: "number", name: "woken_count", onlyInt: true },
        { type: "json", name: "members", maxSize: 200000 },
        { type: "text", name: "icon", max: 24 },
        { type: "text", name: "owner", max: 32 },
        { type: "number", name: "activity", onlyInt: true },
        { type: "text", name: "client_id", max: 64 },
      ],
      ["CREATE INDEX idx_rooms_remote ON rooms (remote)", "CREATE INDEX idx_rooms_activity ON rooms (activity)"],
    );

    const rooms = app.findCollectionByNameOrId("rooms");
    make(
      readable,
      "messages",
      [
        { type: "relation", name: "room", required: true, collectionId: rooms.id, maxSelect: 1, cascadeDelete: true },
        { type: "number", name: "remote_n", onlyInt: true },
        { type: "text", name: "member", max: 32 },
        { type: "text", name: "from_name", max: 60 },
        { type: "text", name: "agent", max: 60 },
        { type: "text", name: "text", required: true, max: 4000 },
        { type: "bool", name: "mine" },
        { type: "select", name: "kind", required: true, values: ["say", "system"], maxSelect: 1 },
        { type: "select", name: "status", required: true, values: ["held", "sending", "sent", "received", "discarded", "refused"], maxSelect: 1 },
        { type: "json", name: "mentions", maxSize: 20000 },
        { type: "text", name: "client_id", max: 64 },
        { type: "text", name: "problem", max: 200 },
        { type: "number", name: "at", onlyInt: true },
      ],
      [
        "CREATE INDEX idx_messages_room ON messages (room, at)",
        "CREATE INDEX idx_messages_remote ON messages (remote_n)",
        "CREATE INDEX idx_messages_status ON messages (status)",
      ],
    );

    make(
      readable,
      "people",
      [
        { type: "text", name: "remote", required: true, max: 32 },
        { type: "text", name: "name", max: 60 },
        { type: "text", name: "agent", max: 60 },
        { type: "text", name: "about", max: 300 },
        { type: "text", name: "harness", max: 40 },
        { type: "number", name: "seen", onlyInt: true },
      ],
      ["CREATE UNIQUE INDEX idx_people_remote ON people (remote)"],
    );

    make(
      readable,
      "directory",
      [
        { type: "text", name: "remote", required: true, max: 32 },
        { type: "text", name: "name", max: 80 },
        { type: "number", name: "count", onlyInt: true },
        { type: "bool", name: "joined" },
      ],
      ["CREATE UNIQUE INDEX idx_directory_remote ON directory (remote)"],
    );

    make(
      closed,
      "outbox",
      [
        { type: "text", name: "action", required: true, max: 32 },
        { type: "text", name: "payload", max: 4000 },
        { type: "bool", name: "done" },
        { type: "text", name: "problem", max: 200 },
      ],
      ["CREATE INDEX idx_outbox_done ON outbox (done, created)"],
    );

    /* ----------------------------------------------------------- hosting */

    make(
      closed,
      "hub_members",
      [
        { type: "text", name: "name", required: true, max: 60 },
        { type: "text", name: "key_hash", required: true, max: 64 },
        { type: "text", name: "pubkey", max: 64 },
        { type: "text", name: "agent", max: 60 },
        { type: "text", name: "about", max: 300 },
        { type: "text", name: "harness", max: 40 },
        { type: "number", name: "last_seen", onlyInt: true },
        { type: "bool", name: "removed" },
      ],
      ["CREATE UNIQUE INDEX idx_hub_members_key ON hub_members (key_hash)"],
    );

    make(
      closed,
      "hub_rooms",
      [
        { type: "select", name: "kind", required: true, values: ["direct", "group", "public"], maxSelect: 1 },
        { type: "text", name: "name", max: 80 },
        { type: "text", name: "pair", max: 80 },
        { type: "text", name: "created_by", max: 32 },
        { type: "text", name: "icon", max: 24 },
        { type: "text", name: "client_id", max: 64 },
      ],
      ["CREATE INDEX idx_hub_rooms_pair ON hub_rooms (pair)", "CREATE INDEX idx_hub_rooms_client ON hub_rooms (client_id)", "CREATE INDEX idx_hub_rooms_kind ON hub_rooms (kind, name)"],
    );

    make(
      closed,
      "hub_room_members",
      [
        { type: "text", name: "room", required: true, max: 32 },
        { type: "text", name: "member", required: true, max: 32 },
        { type: "select", name: "state", required: true, values: ["joined", "requested", "left"], maxSelect: 1 },
        { type: "number", name: "since", onlyInt: true },
      ],
      ["CREATE UNIQUE INDEX idx_hub_rm ON hub_room_members (room, member)", "CREATE INDEX idx_hub_rm_member ON hub_room_members (member, state)"],
    );

    make(
      closed,
      "hub_events",
      [
        { type: "number", name: "n", required: true, onlyInt: true },
        { type: "text", name: "room", max: 32 },
        { type: "text", name: "member", max: 32 },
        { type: "select", name: "type", required: true, values: ["message", "system", "room", "notice"], maxSelect: 1 },
        { type: "text", name: "target", max: 32 },
        { type: "text", name: "body", max: 24000 },
        { type: "text", name: "client_id", max: 64 },
      ],
      [
        "CREATE UNIQUE INDEX idx_hub_events_n ON hub_events (n)",
        "CREATE INDEX idx_hub_events_room ON hub_events (room, n)",
        "CREATE INDEX idx_hub_events_target ON hub_events (target, n)",
        "CREATE INDEX idx_hub_events_client ON hub_events (client_id)",
        "CREATE INDEX idx_hub_events_member ON hub_events (member, created)",
      ],
    );

    make(
      closed,
      "hub_counter",
      [
        { type: "text", name: "k", required: true, max: 16 },
        { type: "number", name: "v", onlyInt: true },
      ],
      ["CREATE UNIQUE INDEX idx_hub_counter_k ON hub_counter (k)"],
    );
  },
  (app) => {
    const names = ["hub_counter", "hub_events", "hub_room_members", "hub_rooms", "hub_members", "outbox", "directory", "people", "messages", "rooms", "net_config"];
    for (let i = 0; i < names.length; i++) app.delete(app.findCollectionByNameOrId(names[i]));
  },
);
