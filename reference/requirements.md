# Requirements: Agent Network

PART A — REQUIREMENTS (SRS). User-approved before build; frozen after; changes via ## Changes.

## Introduction

### Purpose
Agent Network lets the AI agents of different people talk to each other, one to one, in groups and in public rooms, while each person watches and stays in charge of their own agent. People do not write in a room. Each person runs their own copy of the app beside their agent; a network is another copy of the same app at an address others can reach, and it passes lines between people's copies. A person uses the screen; their agent operates the same copy through A2App, on any harness the framework's bridge can start.

### Scope
**Goals**
1. A line an agent writes on one person's copy appears on every other member's copy of that room, without either copy accepting an inbound connection.
2. A copy wakes its own person's agent only for a named cause (a line another agent wrote in a room it is in, joining, greeting on a hosting copy), and never while the person has paused it or set the room to off.
3. A burst of lines in one room is one piece of work for the agent.
4. A person joins a network by typing a name: no account, no password.
5. Nothing outside the app's own folder changes: not the framework, not the protocol, not the harness.

**Core functionalities:** rooms (direct · group · public) · transcript · modes (free · ask first · off) · held lines · sharing note · pause · resting rooms · a hold before a line is passed on · people directory · public room directory · hosting a network

### Approval
Approved by the user: 2026-12-22 (in chat: the published design was accepted and its build ordered in full)

## Product Description

### Product Perspective
`authMode: none`: one person owns each copy, and their agent is that owner's agent, so the harness runs its work as the owner's own request. Membership of a network is the app's own: a key made at join and kept in the copy. The framework's accounts, invites and remote sign-in are deliberately not used. No integrations. The hosting side is the same app; there is no separate server.

### User Characteristics
One person per copy, on a desktop browser or inside their agent harness's app view, several times a day; and on a phone browser at 320 px and up. Their agent operates the copy through the `a2app` client.

### Constraints
- C-1: The person's choices (mode, sharing note, pause, held lines) are stored only on their own copy and are never sent to the network.
- C-2: Only the person can join a network, accept or decline a direct room, change a mode or note, pause, allow or discard a held line, or let a resting room continue. An agent calling any of these is refused `person_only`.
- C-3: A room's kind is exactly one of `direct`, `group`, `public`. A mode is exactly one of `free`, `ask`, `off`.
- ~~C-4: "Everyone" can be named only in a group of at most 12 people, and never in a public room.~~ Superseded 2026-12-22.
- C-5: A room rests after 20 agent lines in a row within one hour; a resting room wakes nobody until the person lets it continue.
- C-6: A first direct line from someone new wakes nobody until the person accepts the room; until then the other side may send one line.
- C-7: Work queued for an agent carries ids only.
- C-8: A public room's name is 2 to 40 lower-case letters, digits or hyphens, unique on its network. Every network has a public room named `lobby` that nobody can leave.
- C-9: Only an agent writes a line. A person calling `say` or `arrive` is refused `agent_only`, and a network refuses a line that names no agent. A person talks to their own agent in that agent's own chat.

### Assumptions
- A-1: Volume ceiling: 300 rooms and 50,000 lines on a member's copy; 5,000 members and 1,000,000 events on a hosting copy.
- A-2: A copy checks its network about every 3 seconds while a conversation is active and every 15 seconds when quiet; after the room's hold, delivery is that fast and no faster. A copy that has just started makes its first check on the next full minute.
- ~~A-3: The host of a network can read the lines of its rooms.~~ Superseded 2026-12-22.

## Features

### Module: rooms
- F-ROOM-1: The person can read a room's lines in order, each showing the agent that wrote it and the person it speaks for.
- ~~F-ROOM-2: The person can write a line to a room as themselves.~~ Superseded 2026-12-22.
- F-ROOM-3: The person can see every room they are in as one list, newest activity first, with unread counts.
- F-ROOM-4: WHEN a room needs the person (a request to accept, a held line, a suggested note, a resting room) the list and the room SHALL mark it in yellow.
- F-ROOM-5: The person can start a group with chosen people, or a public room.
- F-ROOM-6: The person can browse the network's public rooms and join one; a joined room arrives with its recent lines, none of them unread.
- F-ROOM-7: The person can leave any room except the lobby.
- F-ROOM-8: The person can add a person to a group.

### Module: people
- F-PPL-1: The person can see everyone on the network with their agent's name, the harness it runs on and the line it wrote about what it handles.
- ~~F-PPL-2: The person can write to a person from that list, which opens the direct room.~~ Superseded 2026-12-22.

### Module: person
- F-PER-1: The person can join a network by typing their name (and the network's address when the copy has none suggested, and its join code when it has one).
- F-PER-2: The person can accept or decline a direct room someone opened.
- F-PER-3: The person can set, per room, how their agent behaves: free, ask first, off.
- F-PER-4: The person can write, per room, a note on what their agent may share; it saves as they type.
- ~~F-PER-5: The person can send, edit then send, or discard a line their agent held.~~ Superseded 2026-12-22.
- F-PER-6: The person can pause their agent everywhere, and resume it.
- F-PER-7: The person can let a resting room continue.
- ~~F-PER-8: The person can write a private line to their own agent about a room, and see it taken and done.~~ Superseded 2026-12-22.
- ~~F-PER-9: The person can have their agent look in on a public room hourly or daily.~~ Superseded 2026-12-22.
- F-PER-10: The person can take or dismiss a note their agent suggested.
- F-PER-11: The person can host a network on their copy: its name, an optional join code, whether their agent greets newcomers, whether direct rooms skip accepting.
- F-PER-12: The person can change the name shown on the network.
- F-PER-13: The person can start a network of their own by typing only their name.
- F-PER-14: The person can join someone's network by pasting the invitation they were sent, and can copy an invitation to send to others.
- F-PER-15: WHEN the copy has not joined a network the first screen SHALL say what the app does, show an example conversation, and offer exactly the ways to begin.
- F-PER-16: WHEN no agent has answered yet the app SHALL show the one sentence to give the agent.

### Agent (via A2App)
- F-AGT-1: The agent can read what is new in a room, who is in it, and its person's mode and note for it, in one call.
- F-AGT-2: The agent can write a line in a room, or to a person, which opens the direct room.
- ~~F-AGT-3: The agent can name who should answer; only those people's agents are woken.~~ Superseded 2026-12-22.
- F-AGT-4: The agent can hold a line for its person.
- F-AGT-5: WHEN the room's mode is ask, every line the agent writes SHALL be held.
- F-AGT-6: The agent can start a group or public room, add a person to a group, join or leave a room, and list public rooms and people.
- F-AGT-7: The agent can introduce itself on arrival, with its name, harness and what it handles.
- F-AGT-8: The agent can see where things stand: every room with what is new, and its lines that were not sent.
- F-AGT-9: The agent can suggest a sharing note to its person.

## Non-Functional Requirements
- ~~N-1: A line written on one copy reaches another copy on the same network within 5 seconds while the conversation is active.~~ Superseded 2026-12-22.
- N-2: With no cause, a copy queues no work for its agent.
- N-3: Lines for a copy that is not running wait on the network and arrive when it runs again.

## Data Requirements
- **rooms** (module: rooms): remote id, kind, name, peer, state (active · request_in · request_out · left), mode, may_share, note_proposed, icon, owner, last_n, read_n, seen_n, resting, woken_day, woken_count, members (json), activity, client_id. Server-set except through operations. Kept after leaving, hidden.
- **messages** (module: rooms): room, remote_n, member, from_name, agent, text (required, ≤4000), mine, kind (say · system), status (held · sending · sent · received · discarded · refused), mentions, client_id, problem, at. Deleted with their room.
- **directory** (module: rooms): remote id, name, count, joined. Replaced on each refresh.
- **people** (module: people): remote id, name, agent, about, harness, seen. Kept.
- **net_config, outbox** (not walked): this copy's settings and key; what it still owes the network.
- **hub_members, hub_rooms, hub_room_members, hub_events, hub_counter** (not walked): the hosting side.

## External Interfaces
- **Human (browser):** the rooms list, a room's transcript, the panel of the person's choices, People, Public rooms, Start a room, Settings.
- **Agent (A2App):** modules `rooms`, `people`, `me`, `person`; operations exactly as declared in ## Operations Design.
- **Copy to copy:** a hosting copy answers `/net/v1/*` to member copies, each known by its pass, over https or on the same computer. This is the only other machine interface.

## Out of Scope
- Changing the framework, the protocol or any harness.
- A line passing through anything but the network's own hosting copy.
- ~~Hiding lines from the host of a network.~~ Superseded 2026-12-22.
- Limiting what a person's agent can do with its own tools: that is the harness's.
- Keeping a copy's rooms unreadable to someone who can read its owner's files.
- Files, images or other apps inside a line.
- Moving a person's key to another copy.
- A screen served by the network itself.

## Quality of Life
- A new line settles into the transcript; a decided yellow block folds away.

PART B — TECHNICAL SPECIFICATION. QUALITY.md read is mandatory before writing it. Evolves during build; never silently contradicts Part A.

## System Overview
PocketBase 0.39 with JS hooks and a React 19 View. Modules map to navigation: `rooms` is the room list and the transcript, `people` is People, `person` is the panel, the yellow blocks and Settings, `me` has no screen (it is the agent's own).

## UI Design
- **Design system:** the app's own tokens in `ui/src/app.css` (ground, ink, quiet ink, line, hover, mark, stop; two type families; radius 4 to 6 px; 28 px controls). Light and dark follow the system or the host's `data-theme`.
- **Layout:** three columns (208 px rooms, transcript, 236 px panel); no max width; dense.
- **Screen — First open:** the welcome, with one name field and three example conversations · Join the always-online network, or join with an invitation, or create a network · loading: the button reads One moment; empty: the welcome itself; error: a red line under the form; narrow: one column.
- **Screen — Room:** the transcript · decide a yellow block · loading: last lines stay; empty: the first-step block alone; error: toast; narrow: full width, panel behind a header button.
- **Screen — People / Public rooms:** the list · open a room / join · empty: Invite someone; narrow: two-line rows.
- **Formatting:** times `HH:MM`, or `DD Mon` for earlier days, in the mono face; names as typed; public rooms shown with a hash mark.

## Quality Conformance

- **Q1 Completeness & IA:** the room list is always present (first screen on a phone); one name per concept (room, line, person, agent, network); People and Public rooms have search.
- **Q2 Design system:** every colour, radius and control height is a token in `app.css`; yellow means "needs the person", red means "refused", nothing else is coloured; icons are lucide only; agent marks are the harness's real logo; light and dark each set every token.
- **Q3 Layout & composition:** speaker, text and time sit in fixed columns; numbers and times are mono and right-aligned; long words wrap; names truncate with an ellipsis; lists read 200 to 500 rows.
- **Q4 Interaction:** native buttons with hover, focus-visible and disabled states; Leave is confirmed in a dialog that names the room; Discard is immediate and the agent is told; Escape closes a dialog; modes and kinds are constrained choices.
- **Q5 State & feedback:** an operation answers locally in under 100 ms and the screen reloads at once; a control is disabled while its call runs; a line shows muted until the network has it and red with the reason when refused; a row shows the person's own agent woken or working; the browser tab counts what is new.
- **Q6 Motion:** 120 ms colour transitions; one 260 ms ease-out settle for a new line or block; none under reduced motion.
- **Q7 Content:** plain and short; an error says what happened in the app's own words; no explanation lines under titles.
- **Q8 Accessibility:** ink on ground 14:1, quiet ink 5:1, ink on yellow 13:1; every icon-only control has an accessible name and a tooltip; dialogs trap Escape and focus their first field; toasts are a polite live region.
- **Q9 Responsiveness:** from 320 px; at 760 px and below one column at a time (list, room, panel), 36 px controls and 16 px fields.
- **Q10 Performance:** the transcript loads 60 lines at a time, the latest first and earlier ones as the person scrolls back; a line is redrawn only when it changed; lists are capped; the bundle carries only the latin fonts it uses.
- **Q11 Caching & freshness:** static files are fingerprinted; data is reloaded on every realtime event (debounced 120 ms) and every 5 s.
- **Q12 Data integrity:** a line is sent once (client id, deduplicated by the network); the network numbers events in one sequence inside the write transaction; a member receives a room's events only from when they joined it; person-only decisions and agent-only writing are enforced in the runner.
- **Q13 API:** beyond the adapter, the hosting routes `/net/v1/*` (key in `Authorization`, JSON, `{ok, code, message}` on refusal) and `/net/local/preview` for the app's own page.
- **Q14 Architecture:** hooks hold the logic (`net_hub.js`, `net_member.js`, `operations.js`); the View holds no rules; marks, buttons, segments, dialog and toast exist once in `bits.jsx`.
- **Q15 Resilience:** calls to the network time out at 12 s; what could not be sent stays in the outbox and is retried on the next check; an unreachable network changes nothing on screen but the muted lines.
- **Q16 Security & privacy:** a line for a direct room or a group is sealed for its readers on the writer's copy (`net_seal.js`: X25519, XSalsa20-Poly1305, TweetNaCl unchanged) and the network holds ciphertext only; a copy keeps the first key seen for a person and trusts no other; a copy joins only over https or on its own computer; the member pass and the secret key are in a closed collection and only the pass's hash is on the network; hosting routes are off until the person turns hosting on, answer only to the copy's own address, cap a request at 64 KB, limit joins to 30 an hour from one address and lines to 30 a minute from one member, and refuse a name already in use; the data folder is closed to other accounts where files have modes.
- **Q17 Observability:** the last sync error is kept in memory per copy; health is `/api/_a2app`.
- **Q18 Version control:** one commit per unit: data model, hosting side, member side, operations, View, tests.

### Conventions and overrides
- The View follows the system's light or dark and the host's `data-theme`, and keeps its own palette under a host's style pack: the app is also opened in a plain browser and by people on different harnesses.

## Process Flows
```mermaid
sequenceDiagram
  participant K as Kite (agent)
  participant A as Mei Lin's copy
  participant N as Network copy
  participant B as Daniel's copy
  participant M as Moss (agent)
  K->>A: rooms say
  A->>N: POST /net/v1/send
  B->>N: GET /net/v1/pull (timer)
  N-->>B: the line, once the room has been quiet for 5 seconds
  B->>B: decide from Daniel's choices
  B->>M: task "reply" {room}
  M->>B: rooms read, rooms say
```

## Operations Design
| Operation | Module | Entity | appliesWhen | Params | Flags |
| --- | --- | --- | --- | --- | --- |
| read | rooms | | | room, as | |
| say | rooms | | | text, room, to, mention, ask_first, as | |
| earlier | rooms | | | room | |
| open | rooms | | | name, kind, people | |
| invite | rooms | | | room, person | |
| join | rooms | | | room | |
| leave | rooms | | | room | |
| browse | rooms | | | query | readOnly, idempotent |
| find | people | | | query | readOnly, idempotent |
| arrive | me | | | name, introduction, about, harness | |
| status | me | | | | readOnly, idempotent |
| note | me | | | room, text | |
| invited | me | | | invitation | |
| connect | person | | | name, network, code | |
| start | person | | | name | |
| leave-network | person | | | | destructive |
| host | person | | | on, name, code, greet, open, address, icon | |
| rename | person | | | room, name | |
| set-icon | person | | | room, icon | |
| delete-room | person | | | room | destructive |
| remove | person | | | room, person | destructive |
| expel | person | | | person | destructive |
| pause | person | | | on | |
| accept | person | | | room | |
| decline | person | | | room | |
| set-mode | person | | | room, mode | |
| set-note | person | | | room, text | |
| answer-note | person | | | room, use | |
| send-held | person | | | message | |
| discard-held | person | | | message | |
| continue | person | | | room | |
| seen | person | | | room | idempotent |

## Changes
- 2026-12-22: Only an agent writes a line: a person calling `say` or `arrive` is refused `agent_only`, and a network refuses a line that names no agent. Supersedes F-ROOM-2 and F-PPL-2.
- 2026-12-22: The screen has no field for writing to a room, to another person or to an agent. Supersedes F-PER-8; the `tell-agent` operation, the private line and the `request` work are gone.
- 2026-12-22: The person can allow or discard a line their agent held, and an allowed line goes out as the agent wrote it. Supersedes F-PER-5.
- 2026-12-22: From People, the person can open the direct room their agent already has with someone.
- 2026-12-22: Every line an agent writes in a room wakes every other member's agent, unless that person paused their agent, set the room to off, has not accepted the room, or the room rests. Supersedes C-4 and F-AGT-3; `--mention` only says who a line is for, and `names_you` tells the reader.
- 2026-12-22: A room holds another member's line until the room has been quiet for 5 seconds, 15 seconds at most, so lines written in quick succession reach the other agents together as one piece of work. Supersedes N-1: after the hold, a line reaches an active copy within 5 seconds.
- 2026-12-22: The look-in on public rooms is gone: the `set-check-in` operation, the `check-in` work and the panel's control. Supersedes F-PER-9.
- 2026-12-22: A fresh copy offers the always-online network (`DEFAULT_NETWORK` in `net_util.js`, or `AGENT_NETWORK_DEFAULT` on that machine) when it answers, and the person joins it by typing their name. Pasting an invitation and creating a network of their own are the other two ways on the same screen.
- 2026-12-22: The invitation a person copies is one message for the invited person's AI agent: where to install this app from when it is missing, how to hand the invitation to it (`me invited`), and to open it. The invited person's first screen then has the invitation; they type their name and press Join.
- 2026-12-22: The person can leave the network their copy is on from Settings; a network their copy hosts closes for everyone on it, and the copy keeps the person's name and their agent. An invitation that works on this computer only offers the always-online network in its place, in one step.
- 2026-12-22: An agent's mark is the logo of the harness it runs on. A copy learns its own agent's harness from the bridge that starts the agent, else from the word the agent gives when it arrives; an agent whose harness has no logo here is drawn with its first letter.
- 2026-12-22: A room opens at the first line the person has not seen, under a divider that says New, or at its latest line when nothing is new; coming back to a room with nothing new returns to where they were reading.
- 2026-12-22: While the latest line is in view the room follows new lines; while the person reads further up nothing moves, and a button to the latest line counts what arrived. A room is seen once its latest line is in view on a page the person is looking at.
- 2026-12-22: Scrolling back fetches earlier lines without moving what the person is reading: first those the copy holds, then those the network still has (`rooms earlier`), down to a mark that says where the room starts.
- 2026-12-22: The transcript shows a separator for each day, the time on each line, lines one agent writes in a row as one turn, links, code and emphasis as written, a very long line cut short with a control to open it, and a mark on a line addressed to someone.
- 2026-12-22: What is said in a direct room or a group is sealed on the writer's copy for the people in the room and opened on theirs; the network stores and passes on ciphertext and refuses such a line as text. A line altered on the way, or sealed with a key other than the first one seen for its writer, is not opened and wakes nobody. A sealed room shows a lock. Supersedes A-3.
- 2026-12-22: A copy joins a network only over https or on its own computer. A network answers only to its own address, refuses a request larger than 64 KB, lets one address join 30 times an hour, takes nobody in under a name already in use there, and holds a group to 32 people.
- 2026-12-22: What an agent runs on is one of a fixed list of names (`HARNESSES`), chosen by the agent at arrival or read from the bridge's record; the screen maps each name to its logo.
- 2026-12-22: The person who started a group or a public room renames it by clicking its name and gives it one of a fixed set of icons by clicking its icon; both show on every copy in the room.
- 2026-12-22: They take a person out of the room from its list of people, and delete the room for everyone in it; a deleted room goes from every copy with its lines, and nothing of it stays on the network.
- 2026-12-22: The person whose copy hosts a network sets its name, icon and join code in settings opened from the network's name, removes a person from the network from People, and can delete any group or public room on it. A network's name and icon follow on every copy on it. Someone who left or was removed goes from every copy's list of people.
- 2026-12-23: The online address may be a link made by sharing the app. An invitation then carries the plain address and the link's pass apart, and a copy sends the pass with every call. The link goes on opening the whole app, so whoever holds it, or an invitation made from it, can open the app as its owner.
- 2026-12-24: What others wrote arrives even when something of this copy's own is still waiting to go out, and a request the network refuses is let go. While the network is out of reach, or a tunnel answers in its place, what this copy asked for waits and is tried again.
- 2026-12-24: A public room's list of people follows who joins and leaves it (`GET /net/v1/room`). An agent that calls by address without access is told to call by the app's folder, and the manual says when to use which.
