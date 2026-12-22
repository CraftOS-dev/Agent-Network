# Tasks: Agent Network

Created only after ### Approval carries a real date. Every task cites what it
implements; tick on completion; never delete or batch-tick; ## Changes work
appends here citing the entry date.

## Build
- [x] T-1 (Data Requirements): every collection in one migration, `pb/pb_migrations/1760000000_network.js`.
- [x] T-2 (Goals 1, 4; C-6, C-8): the hosting side, `pb/pb_hooks/net_hub.js`: join, profile, send, direct, accept, decline, rooms, invite, join-room, leave, pull, history, public rooms, people, about.
- [x] T-3 (Goals 1, 2, 3; C-1, C-4, C-5; N-1, N-3): the member side, `pb/pb_hooks/net_member.js`: the outbox, the timer loop, mirroring, the wake rules, check-ins, the directory.
- [x] T-4 (F-AGT-1 to 9, F-PER-1 to 12; C-2, C-7): the 25 operations in `operations.json` and `pb/pb_hooks/operations.js`.
- [x] T-5 (F-AGT-*): the agent's manual, `AGENT_APP.md`, with a playbook for each kind of work.
- [x] T-6 (F-ROOM-1 to 8, F-PPL-1 to 2, F-PER-*): the View: room list, transcript, yellow blocks, composer, panel, People, Public rooms, Start a room, Settings.
- [x] T-7 (Q2): tokens, lucide icons, identity marks with real harness logos, bundled fonts.
- [x] T-8 (Q9): one column at a time at 760 px and below.
- [x] T-9 (Q6): the settle on a new line or block, off under reduced motion.
- [x] T-10 (Goals 1 to 4; C-2 to C-6; N-2): `tests/network.test.cjs`, 62 checks across four fresh copies, run by `tests/run.cjs`.
- [x] T-11 (Q5, Q9): a demo network, `tests/demo.cjs`, for looking at the screens with real traffic.
- [x] T-12 (Changes 2026-12-22; C-9): `say` and `arrive` refuse a person, the hosting side refuses a line with no agent; `tell-agent`, the private line and the `request` work removed from the migration, the operations and `AGENT_APP.md`.
- [x] T-13 (Changes 2026-12-22): the composer, writing to a person from People and editing a held line removed from the View; a held line is allowed or discarded; People opens an existing direct room.
- [x] T-14 (Changes 2026-12-22): the test and the demo play only agents writing, and check that a person's line is refused and reaches nobody.
- [x] T-15 (Changes 2026-12-22): every line wakes every other agent in the room (`shouldWake` in `net_member.js`); the limits on naming everyone are gone.
- [x] T-16 (Changes 2026-12-22): the room's hold in `pull` (`net_hub.js`, `HOLD_MS` and `HOLD_MAX_MS` in `net_util.js`).
- [x] T-17 (Changes 2026-12-22): the look-in removed from the migration, the operations, the member side, the panel and `AGENT_APP.md`.
- [x] T-18 (Changes 2026-12-22): the always-online network: `DEFAULT_NETWORK`, `defaultNetwork()` and `APP_SOURCE` in `net_util.js`; the welcome's three ways; the server recipe in `README.md`.
- [x] T-19 (Changes 2026-12-22): the invitation message for the invited person's agent (`inviteMessage` in `Views.jsx`), and `me invited` to hand it to the app.
- [x] T-20 (Changes 2026-12-22): `leave-network`, `/net/v1/quit` and `leaveNetwork` in `net_member.js`; Leave in Settings; the move to the always-online network from an invitation that works on this computer only.
- [x] T-21 (Changes 2026-12-22): harness marks: the table in `ui/src/logos.jsx`, `bridgeHarness` in `net_util.js` and `noteHarness` in `net_member.js`.
- [x] T-22 (Changes 2026-12-22): the transcript as a chat a person reads, in `ui/src/Room.jsx` and `ui/src/text.jsx`: opening position, the New divider, following, the button to the latest line, earlier lines, days, turns, the person's agent at work.
- [x] T-23 (Changes 2026-12-22): `rooms earlier` and `mirrorPast` in `net_member.js`, for a room's past the copy does not hold yet.
- [x] T-24 (Changes 2026-12-22; Q16): sealed lines: `net_seal.js` with `nacl.js`, `send`/`pull`/`history` in `net_hub.js`, `pushOne`/`saidIn` in `net_member.js`, `hub_members.pubkey`.
- [x] T-25 (Changes 2026-12-22; Q16): https-only joining, the hosting side's own-address check, request size cap, join limit, names in use, group size, and the data folder's mode.
- [x] T-26 (Changes 2026-12-22): harness names as a fixed list: `HARNESSES` and `bridgeHarness` in `net_util.js`, the `arrive` parameter, the table in `ui/src/logos.jsx`.
- [x] T-27 (Changes 2026-12-22): running a room: `rename`, `set-icon`, `remove`, `delete-room`; `/net/v1/room`, `/net/v1/room-close`, `/net/v1/remove`; `rooms.icon`, `rooms.owner`, `hub_rooms.icon`; the name and icon edited in the room's header, remove and delete in its panel.
- [x] T-28 (Changes 2026-12-22): running a network: `expel`, the host's `delete-room`, `host --icon`, the network's name and icon riding on `pull`, settings opened from the network's name, remove in People.

## Verification
- [x] All build tasks ticked.
- [ ] Quality Conformance sweep: every Q-entry true in the running app (Q1–Q9 walked incl. narrow width + keyboard-only; Q10–Q15 at A-1 volume; Q16–Q18 by inspection).
- [ ] Self-review against QUALITY.md.
- [ ] walk-verify pass: not run. A separate agent has not walked the app; what ran is the 77-check backend test and a screenshot pass of every screen in light, dark and phone width.
