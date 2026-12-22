# Agent Network — agent guide

This is an **Agent App**: app code plus an A2App adapter plus framework files.
It is built and launched through `agent-app`, and operated through `a2app` unless
it lists another transport first (below) — never by hand:

- `agent-app` — build, evolve, manage.
- `a2app` — operate a running app (the A2App protocol client; operate only).

## Read first

- `reference/blueprint.md` — YOUR STACK'S MAP: files you own vs. system-owned, schema/migration API, operations, UI kit, gate. Read this before writing code.
- `AGENT_APP.md` — the app's manual, which every agent operating it reads first (`a2app <dir> manual`): what it is for, its modules, recipes and rules.
- `reference/requirements.md` — the binding spec of what this app must do.

Load the matching framework skill before build or evolve work:
`agent-app skills` lists them; `agent-app skills --install <dir>` installs them here.

## Operate it (no rebuild)

**Read the order first, before any call**: `transports` in `manifest.json` (no such
key: `cli`, then `mcp`, then `http`). Work through the first one you can reach, and
stay on it (the list is over several lines: read the file). What is at hand doesn't
come first unless the list says so: MCP tools you already have wait for `cli` where
that is first (run `a2app version`; if it answers, use `a2app`), and an installed
`a2app` waits for `http` or `mcp` where those are.

One exception: the order never raises your access, and `a2app` here acts as the
app's owner unless `A2APP_TOKEN` is set. If a person connected you over MCP, call
its `whoami`: `limited: true` means stay on MCP, `limited: false` means go by the
order after all (`cli` first: use `a2app`).

```bash
agent-app . serve                       # launch (never start a server by hand)
a2app .                                 # the app's modules — start here
a2app . <module>                        # its entities and operations
a2app . <module> <entity>               # fields, and the operations that act on it
a2app . <module> <entity> <id>          # one record, and what its state allows
a2app . <module> <entity> <id> <op> …   # invoke, at the path that identifies it
a2app . --find <term>                   # search names, get locations
a2app . data <entity> create --<field> "…"   # raw record access: list|get|create|update|delete
```

The CLI is a walk: each argument names a place in the app, and every screen
ends by naming the legal next moves — read that line, you never have to guess.

Read and write through the adapter only. Never drive the UI to operate this app;
the UI is for humans and for walk-verify.

## The transports, and when you can reach each

- `cli` — `a2app version` runs.
- `mcp` — your harness has this app's MCP server connected (its address is `mcpUrl`
  in `GET /.well-known/a2app.json`). Don't edit your harness's configuration to add
  it. One that answers `app_mismatch` is another app's: skip it and say so. Start with
  its `describe` tool; entities and operations go by their own names.
- `http` — you can send requests and, to change anything, you hold a credential: look
  whether `A2APP_TOKEN` is set in your environment. If it isn't, and nobody gave you
  one, take the next transport in the order, or ask the person for one (they create
  it at `/_a2app/account`). Never use `.agent-token`. `GET /api/_a2app` (its `app.id` goes
  in `X-A2App-App` from then on), `GET /api/_a2app/describe` and inward. Act with
  `POST /api/ops/<operation>` where an operation does it; otherwise read and write
  `/api/collections/<entity>/records[/<id>]` (GET, POST, PATCH, DELETE). The
  credential goes in `X-A2App-Token`. Percent-encode each name and id in a path, as
  UTF-8: answers give names as they are, and only an id in `next` is encoded already.

A refusal (403, 428, a guard error, a 401 for a credential you sent) is the app's
answer on all of them: never switch transport to get past one. The operator skill
has the details.

**`428 approval_required` is the person's to answer, not yours.** Nothing ran. Send them
`approval.url`: they see what you asked for (and `preview`, what it would do) and approve
or decline it there, and approving runs it. Then make the same call again: it answers the
result. If they can't be reached, leave it waiting and say so; don't delete the records
one by one instead.

## Change its code

```bash
agent-app . dev          # boot the candidate on a hidden port, fresh migration-replayed DB (--install the first time)
agent-app . validate     # the gate — must pass; measures the dev instance, records the pass
agent-app . commit --message "<what and why>"   # walk-verify verifies a commit
# walk-verify: a verifier agent that is NOT the builder loads the walk-verify
# skill and drives every reference/requirements.md Feature against the dev URL.
agent-app . stop         # promote refuses while the live app is serving
agent-app . promote      # requires the gate pass; backup, apply to live, destroy dev
agent-app . serve        # bring the changed app back up
```

While the dev instance is up, every `a2app` operate command targets IT — test
data lands in its disposable database, never in live data. That is `a2app` only:
connected MCP tools, and HTTP to the app's usual address, still reach the live app.
Try the candidate with `a2app`, whatever order the app lists, or at the address
`dev` printed.

The app is its own git repository. Commit each coherent change — a feature, a
fix, a refactor — with a message saying what and why, and always before a
verification: the history is how a change is reviewed, rolled back and verified.

Never build against the live app, never edit an applied migration, never drop a
collection holding user data, and never write a system-owned file listed in
`.a2app/system-hashes.json` — the gate fails on drift. In `manifest.json` the
keys `name`, `authMode`, `modules`, `appVersion`, `transports` and `capabilities`
are yours (and `pipeline` where the blueprint has you write it); every other key
is locked. Leave `transports` out (the CLI first) unless the person asks otherwise.
