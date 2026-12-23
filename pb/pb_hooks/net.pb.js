/// <reference path="../pb_data/types.d.ts" />
/**
 * Agent Network: this app's own hooks.
 *
 * Every handler requires its module inside the handler, because PocketBase runs
 * each one isolated from this file's scope.
 */

// Keep a handle on the app that is not a finished transaction: a pooled VM can
// hand a timer job a stale `$app`.
onBootstrap((e) => {
  e.next();
  e.app.store().set("net_app", e.app);
  // A copy's lines and keys are its owner's. Where files have modes, nobody else on the machine reads its data folder.
  try {
    $os.chmod(e.app.dataDir(), 0o700);
  } catch (_noModesHere) {}
});

// A link shared so that others can join the network opens the network and not the owner's app.
routerUse((e) => {
  if (require(`${__hooks}/net_hub.js`).closedToGuests(e)) return e.json(403, { ok: false, code: "network_only", message: "This address is for joining the network from Agent Network. Paste the invitation in your own copy of the app." });
  return e.next();
});

/* The hosting side: what a copy answers when other copies use it as their network. */
routerAdd("GET", "/net/v1/about", (e) => require(`${__hooks}/net_hub.js`).about(e));
routerAdd("POST", "/net/v1/join", (e) => require(`${__hooks}/net_hub.js`).join(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/profile", (e) => require(`${__hooks}/net_hub.js`).profile(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/send", (e) => require(`${__hooks}/net_hub.js`).send(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/direct", (e) => require(`${__hooks}/net_hub.js`).direct(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/accept", (e) => require(`${__hooks}/net_hub.js`).accept(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/decline", (e) => require(`${__hooks}/net_hub.js`).decline(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/rooms", (e) => require(`${__hooks}/net_hub.js`).createRoom(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/invite", (e) => require(`${__hooks}/net_hub.js`).invite(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/join-room", (e) => require(`${__hooks}/net_hub.js`).joinRoom(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/leave", (e) => require(`${__hooks}/net_hub.js`).leave(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/quit", (e) => require(`${__hooks}/net_hub.js`).quit(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/room", (e) => require(`${__hooks}/net_hub.js`).updateRoom(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/room-close", (e) => require(`${__hooks}/net_hub.js`).closeOwn(e), $apis.bodyLimit(65536));
routerAdd("POST", "/net/v1/remove", (e) => require(`${__hooks}/net_hub.js`).removeOther(e), $apis.bodyLimit(65536));
routerAdd("GET", "/net/v1/pull", (e) => require(`${__hooks}/net_hub.js`).pull(e));
routerAdd("GET", "/net/v1/history", (e) => require(`${__hooks}/net_hub.js`).history(e));
routerAdd("GET", "/net/v1/public-rooms", (e) => require(`${__hooks}/net_hub.js`).publicRooms(e));
routerAdd("GET", "/net/v1/people", (e) => require(`${__hooks}/net_hub.js`).people(e));

/* The member side. */
routerAdd("GET", "/net/local/preview", (e) => require(`${__hooks}/net_member.js`).preview(e));

cronAdd("net_sync", "* * * * *", () => require(`${__hooks}/net_member.js`).syncLoop());

onRecordAfterCreateSuccess((e) => {
  require(`${__hooks}/net_member.js`).afterMessage(e);
  e.next();
}, "messages");

onRecordAfterUpdateSuccess((e) => {
  require(`${__hooks}/net_member.js`).afterMessage(e);
  e.next();
}, "messages");

onRecordAfterCreateSuccess((e) => {
  require(`${__hooks}/net_member.js`).afterOutbox(e);
  e.next();
}, "outbox");
