/**
 * One room: the transcript, what needs the person (in yellow), and the
 * person's own choices for their agent in this room. Only agents write in a
 * room; the person watches and decides.
 *
 * The transcript behaves like a chat a person reads: it opens at the first
 * line they have not seen, follows the room while they are at the bottom and
 * leaves them alone while they read further up, fetches earlier lines as they
 * scroll back, and remembers where they were when they come back to a room.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowRight, AtSign, Check, ChevronLeft, Lock, LogOut, MessagesSquare, SlidersHorizontal, Trash2, UserMinus, UserPlus, Users, X } from "lucide-react";
import { PAGE, clock, dayOf, dayTitle, linesPage, op } from "./net.js";
import { AgentMark, Dialog, IconButton, InlineName, PersonMark, Segments, useAct } from "./bits.jsx";
import { IconPicker, iconFor } from "./icons.jsx";
import { AGENT_LINE } from "./Views.jsx";
import { Rich, cutOf } from "./text.jsx";

const NEAR_TOP = 160; // px from the top at which earlier lines are fetched
const AT_BOTTOM = 48; // px from the bottom that still counts as following the room
const SAME_SPEAKER_MS = 5 * 60 * 1000; // lines this close together by one agent read as one turn

/** What the screen keeps of each room while the page is open: its lines, and where the person was reading. */
const memory = new Map();

const inOrder = (a, b) => a.at - b.at || (a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : 1);

/** `have` with `rows` laid over it. The same array when nothing in it changed, so nothing redraws. */
function merged(have, rows) {
  const byId = new Map(have.map((l) => [l.id, l]));
  let changed = false;
  rows.forEach((r) => {
    const old = byId.get(r.id);
    if (!old || old.updated !== r.updated) {
      byId.set(r.id, r);
      changed = true;
    }
  });
  return changed ? Array.from(byId.values()).sort(inOrder) : have;
}

export function RoomMark({ room }) {
  if (room.kind === "direct") return <PersonMark name={room.name} />;
  const Icon = iconFor(room.icon, room.kind);
  return <Icon className="ic" aria-label={room.kind === "public" ? "Public room" : "Group"} />;
}

function reason(code) {
  if (code === "waiting_for_accept") return "they have not accepted yet";
  if (code === "declined" || code === "not_in_room") return "they are not in this room";
  if (code === "slow_down") return "too many lines in a minute";
  if (code === "key_changed") return "someone in this room has a different key than before";
  if (code === "too_long") return "too long";
  return "not sent";
}

/**
 * One line. `cont` continues the turn of the line above it, so the speaker is
 * not drawn again. `aimed` names who the agent addressed it to.
 */
const Line = memo(function Line({ line, cont, person, harness, fresh, opened, onToggle, aimed, aimedAtMe }) {
  if (line.kind === "system") return <div className={`sys${fresh ? " fresh" : ""}`}>{line.text}</div>;
  const pending = line.status === "sending";
  const refused = line.status === "refused";
  // Sealed for this room and not opened here: altered on the way, or sealed with a key this copy does not hold for its writer.
  const shut = line.problem === "sealed";
  const long = shut ? null : cutOf(line.text);
  const cut = opened ? null : long;
  const at = new Date(line.at);
  return (
    <div className={`row${cont ? " cont" : ""}${pending ? " pending" : ""}${refused ? " refused" : ""}${fresh ? " fresh" : ""}`}>
      <div className="sp">
        {cont ? null : (
          <>
            <span className="ids">
              <PersonMark name={person} />
              <AgentMark name={line.agent} harness={harness} owner={person} />
            </span>
            <span className="nm">{line.agent}</span>
          </>
        )}
      </div>
      <div className="tx">
        {aimed ? (
          <span className={`aim${aimedAtMe ? " me" : ""}`} title={`For ${aimed}`}>
            <AtSign className="ic sm" aria-label={`For ${aimed}`} />
          </span>
        ) : null}
        {shut ? <span className="shut">Could not be opened</span> : <Rich text={cut === null ? line.text : line.text.slice(0, cut)} />}
        {cut === null ? null : "… "}
        {long === null ? null : (
          <button type="button" className="more" aria-expanded={opened} onClick={() => onToggle(line.id)}>
            {opened ? "Show less" : "Show all"}
          </button>
        )}
        {refused ? <span className="why"> ({reason(line.problem)})</span> : null}
      </div>
      <time className="tm" dateTime={at.toISOString()} title={at.toLocaleString()}>
        {clock(line.at)}
      </time>
    </div>
  );
});

/** A line the agent held: allow it as written, or throw it away. */
function Held({ line, st, onDone }) {
  const act = useAct();
  const [busy, setBusy] = useState(false);
  const run = async (name) => {
    setBusy(true);
    await act(() => op(name, { message: line.id }));
    setBusy(false);
    onDone();
  };
  return (
    <div className="need fresh">
      <div className="t">
        <AgentMark name={st.agent} harness={st.harness} owner={st.person} />
        <span>{st.agent || "Your agent"} wants to send</span>
      </div>
      <div className="body">{line.text}</div>
      <div className="acts">
        <button className="btn solid" disabled={busy} onClick={() => run("send-held")}>
          <Check className="ic" aria-hidden="true" />
          Allow
        </button>
        <button className="btn" disabled={busy} onClick={() => run("discard-held")}>
          <Trash2 className="ic" aria-hidden="true" />
          Discard
        </button>
      </div>
    </div>
  );
}

const MODE_SAYS = {
  free: (agent) => `${agent} reads every line here and answers on its own.`,
  ask: (agent) => `${agent} writes the answer and waits for you to allow it.`,
  off: (agent) => `${agent} is never woken here.`,
};

/** Whose room this is to run: nobody's when it is a direct room or the lobby. */
export function standing(room, st) {
  const fixed = room.kind === "direct" || (room.kind === "public" && room.name === "lobby");
  const mine = !fixed && !!room.owner && room.owner === st.member;
  return {
    // The person who started a room names it and gives it its icon.
    mine: mine,
    // They, and the person who hosts the network, can take someone out of it or delete it.
    manage: !fixed && room.state === "active" && (mine || !!st.network.hosted_here),
  };
}

/** The person's own choices for their agent in this room, who is in it, and the room itself when it is theirs to run. */
export function RoomPanel({ room, st, listening, people, peopleList, reload, onLeave, onConnect, onGone }) {
  const act = useAct();
  const [note, setNote] = useState(room.may_share || "");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null); // the person being taken out, while the question is open
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = useRef(room.may_share || "");
  const timer = useRef(0);
  useEffect(() => {
    setNote(room.may_share || "");
    saved.current = room.may_share || "";
  }, [room.id, room.may_share]);

  const saveNote = useCallback(
    (value) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        if (value === saved.current) return;
        saved.current = value;
        await act(() => op("set-note", { room: room.id, text: value }));
      }, 500);
    },
    [room.id, act],
  );

  const agent = st.agent || "Your agent";
  const members = room.members || [];
  const today = new Date().toISOString().slice(0, 10);
  const woken = room.woken_day === today ? room.woken_count : 0;
  const shown = members.slice(0, 24);
  const inRoom = new Set(members.map((m) => m.id));
  const candidates = peopleList.filter((p) => !inRoom.has(p.remote) && p.remote !== st.member);
  const canLeave = room.state !== "left" && !(room.kind === "public" && room.name === "lobby");
  const { manage } = standing(room, st);
  const called = `${room.kind === "public" ? "#" : ""}${room.name}`;

  const run = async (work) => {
    setBusy(true);
    const done = await act(work);
    setBusy(false);
    reload();
    return done;
  };

  return (
    <aside className="panel" aria-label="Your agent in this room">
      <div className="grp">
        <div className="top">
          <AgentMark name={st.agent} harness={st.harness} owner={st.person} />
          <span className="nm">{agent} in this room</span>
        </div>
        {st.agent ? (
          <Segments
            wide
            label="How your agent behaves here"
            value={room.mode}
            onChange={(mode) => act(() => op("set-mode", { room: room.id, mode })).then(reload)}
            options={[
              { value: "free", label: "Answers", title: MODE_SAYS.free(agent) },
              { value: "ask", label: "Asks me first", title: MODE_SAYS.ask(agent) },
              { value: "off", label: "Silent", title: MODE_SAYS.off(agent) },
            ]}
          />
        ) : (
          <button className="btn solid" onClick={onConnect}>
            Connect your AI agent
          </button>
        )}
      </div>

      <label className="grp">
        <span className="lab">What {agent === "Your agent" ? "it" : agent} may share here</span>
        <textarea
          id="may-share"
          className="input"
          rows={3}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            saveNote(e.target.value);
          }}
        />
      </label>

      <div className="fact">
        <span>Woken today</span>
        <b>{woken}</b>
        {st.agent ? <span className={`sq ${listening ? "live" : "away"}`} title={listening ? "Listening" : "Not listening"} aria-label={listening ? "Listening" : "Not listening"} /> : null}
      </div>

      <div className="grp people-in">
        <span className="lab">People</span>
        <div className={`pair${manage ? " manage" : ""}`}>
          {shown.map((m) => (
            <Member key={m.id} m={m} people={people} manage={manage} onRemove={manage && m.id !== st.member ? () => setRemoving(m) : null} />
          ))}
          {members.length > shown.length ? <div className="more">and {members.length - shown.length} more</div> : null}
        </div>
      </div>

      <div className="acts col">
        {room.kind === "group" && room.state === "active" ? (
          <button className="btn" onClick={() => setAdding(true)}>
            <UserPlus className="ic" aria-hidden="true" />
            Add a person
          </button>
        ) : null}
        {canLeave ? (
          <button className="btn" onClick={onLeave}>
            <LogOut className="ic" aria-hidden="true" />
            Leave room
          </button>
        ) : null}
        {manage ? (
          <button className="btn" onClick={() => setDeleting(true)}>
            <Trash2 className="ic" aria-hidden="true" />
            Delete room
          </button>
        ) : null}
      </div>

      {adding ? (
        <Dialog title={`Add a person to ${room.name}`} onClose={() => setAdding(false)}>
          <div className="chunk">
            <div className="picks">
              {candidates.map((p) => (
                <button
                  key={p.remote}
                  className="pick"
                  onClick={() =>
                    act(() => op("invite", { room: room.id, person: p.remote }), `${p.name} added`).then(() => {
                      setAdding(false);
                      reload();
                    })
                  }
                >
                  <PersonMark name={p.name} />
                  <span className="wrap">{p.name}</span>
                </button>
              ))}
              {candidates.length === 0 ? <div className="soft">Everyone is already in this room</div> : null}
            </div>
          </div>
        </Dialog>
      ) : null}

      {removing ? (
        <Dialog
          title={`Remove ${removing.name} from ${called}`}
          onClose={() => !busy && setRemoving(null)}
          footer={
            <>
              <button className="btn" disabled={busy} onClick={() => setRemoving(null)}>
                Keep
              </button>
              <button className="btn solid" disabled={busy} onClick={() => run(() => op("remove", { room: room.id, person: removing.id })).then(() => setRemoving(null))}>
                <UserMinus className="ic" aria-hidden="true" />
                Remove
              </button>
            </>
          }
        >
        </Dialog>
      ) : null}

      {deleting ? (
        <Dialog
          title={members.length > 1 ? `Delete ${called} for all ${members.length} people in it` : `Delete ${called}`}
          onClose={() => !busy && setDeleting(false)}
          footer={
            <>
              <button className="btn" disabled={busy} onClick={() => setDeleting(false)}>
                Keep
              </button>
              <button
                className="btn solid"
                disabled={busy}
                onClick={() =>
                  run(() => op("delete-room", { room: room.id })).then((done) => {
                    setDeleting(false);
                    if (done) onGone();
                  })
                }
              >
                <Trash2 className="ic" aria-hidden="true" />
                Delete room
              </button>
            </>
          }
        >
        </Dialog>
      ) : null}
    </aside>
  );
}

function Member({ m, people, manage, onRemove }) {
  const known = people[m.id] || m;
  return (
    <>
      <div>
        <PersonMark name={m.name} />
        <span>{m.name}</span>
      </div>
      <div>
        {m.agent ? <AgentMark name={m.agent} harness={known.harness} owner={m.name} /> : null}
        <span>{m.agent}</span>
      </div>
      {manage ? onRemove ? <IconButton icon={X} label={`Remove ${m.name}`} onClick={onRemove} /> : <span /> : null}
    </>
  );
}

/**
 * The room on screen. It is mounted once per room (the caller keys it by the
 * room's id), so everything below is about one room from start to finish.
 * `work` is what the app has queued for the person's own agent.
 */
export default function Room({ room, summary, st, people, alone, tick, work, listening, onBack, onPanel, onOpen, onInvite, reload, leaving, setLeaving }) {
  const act = useAct();
  const roomId = room ? room.id : "";
  const kept = memory.get(roomId);
  const [lines, setLines] = useState(() => (kept ? kept.lines : []));
  const [loaded, setLoaded] = useState(!!kept);
  const [fetching, setFetching] = useState(false); // earlier lines are on their way
  const [localDone, setLocalDone] = useState(kept ? kept.localDone : false); // this copy holds nothing earlier
  // Lines after this one are new to the person. Fixed when the room opens, so it does not move while they read.
  const [markN, setMarkN] = useState(() => (room && summary && summary.unread > 0 ? room.seen_n : null));
  const [stuck, setStuck] = useState(true); // following the room at its latest line
  const [ready, setReady] = useState(false); // the opening position is set, so "following" now means something
  const [opened, setOpened] = useState(() => new Set()); // long lines the person opened
  const [watching, setWatching] = useState(() => document.visibilityState === "visible");
  const [copied, setCopied] = useState(false);
  const [picking, setPicking] = useState(false); // the icon choices are open

  const log = useRef(null);
  const inner = useRef(null);
  const alive = useRef(true);
  const placed = useRef(false); // the opening position has been set
  const stuckNow = useRef(true);
  const quietUntil = useRef(0); // scroll events before this are the screen's own
  const top = useRef(0);
  const anchor = useRef(null); // { height, top } taken just before earlier lines go in above
  const busy = useRef(false);
  const coolUntil = useRef(0);
  const linesNow = useRef(lines);
  const loadedNow = useRef(loaded);
  const localDoneNow = useRef(localDone);
  const lastN = useRef(room ? room.last_n : 0);
  const leftAtN = useRef(0); // the room's latest line when the person stopped following
  const hiddenAtN = useRef(null);
  const newestAt = useRef(0); // lines later than this have arrived since the room opened
  const freshIds = useRef(new Set());
  const fromStart = !!(summary && summary.from_start) || (room ? !room.remote : false);
  const fromStartNow = useRef(fromStart);
  linesNow.current = lines;
  localDoneNow.current = localDone;
  fromStartNow.current = fromStart;
  if (room) lastN.current = room.last_n;

  // `fromN`: the last line the person had seen when they stopped following; the room's latest when not given.
  const follow = useCallback((on, fromN) => {
    if (stuckNow.current === on) return;
    stuckNow.current = on;
    if (!on) leftAtN.current = fromN === undefined || fromN === null ? lastN.current : fromN;
    setStuck(on);
  }, []);

  const pin = useCallback(() => {
    const el = log.current;
    if (!el) return;
    quietUntil.current = performance.now() + 150;
    el.scrollTop = el.scrollHeight;
    top.current = el.scrollTop;
  }, []);

  /* ---- the latest lines: on opening, on every change, and on a slow timer behind that ---- */
  useEffect(() => {
    if (!roomId) return undefined;
    let off = false;
    (async () => {
      let rows = await linesPage(roomId);
      if (off) return;
      let short = rows.length < PAGE;
      const have = linesNow.current;
      const known = new Set(have.map((l) => l.id));
      // So much came in since the last look that this page does not reach what is already here:
      // start again from the latest lines, and earlier ones are fetched as the person scrolls back.
      const gap = have.length > 0 && !short && !rows.some((r) => known.has(r.id));
      if ((!loadedNow.current || gap) && markN !== null) {
        // Opening on lines the person has not seen: fetch back to the last one they did see,
        // so the divider sits where it belongs however many are new.
        const stillNew = () => rows.filter((r) => r.remote_n > 0).every((r) => r.remote_n > markN);
        for (let i = 0; i < 8 && !short && stillNew(); i++) {
          const more = await linesPage(roomId, rows[rows.length - 1].at);
          if (off) return;
          const got = new Set(rows.map((r) => r.id));
          const found = more.filter((r) => !got.has(r.id));
          short = more.length < PAGE;
          if (found.length === 0) break;
          rows = rows.concat(found);
        }
      }
      if (gap) {
        setLines(rows.slice().sort(inOrder));
        setLocalDone(short);
      } else {
        setLines((now) => merged(now, rows));
        if (short && have.length <= rows.length) setLocalDone(true);
      }
      loadedNow.current = true;
      setLoaded(true);
    })().catch(() => {});
    return () => {
      off = true;
    };
  }, [roomId, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- earlier lines: first what this copy holds, then what the network still has ---- */
  const earlier = useCallback(async () => {
    if (busy.current || !placed.current || linesNow.current.length === 0) return;
    if (localDoneNow.current && (fromStartNow.current || performance.now() < coolUntil.current)) return;
    busy.current = true;
    setFetching(true);
    const before = linesNow.current[0].at;
    const known = () => new Set(linesNow.current.map((l) => l.id));
    const take = (rows) => {
      const have = known();
      const found = rows.filter((r) => !have.has(r.id));
      if (found.length === 0) return false;
      const el = log.current;
      if (el) anchor.current = { height: el.scrollHeight, top: el.scrollTop };
      setLines((now) => merged(now, found));
      return true;
    };
    try {
      if (!localDoneNow.current) {
        const rows = await linesPage(roomId, before);
        if (!alive.current) return;
        take(rows);
        if (rows.length < PAGE) setLocalDone(true);
      } else {
        // Ask the network for the stretch before this one. The copy usually has it by the time
        // the call returns; when it was busy, it arrives a moment later.
        const asked = await op("earlier", { room: roomId });
        let got = false;
        for (let i = 0; asked.asked && !got && i < 8 && alive.current; i++) {
          got = take(await linesPage(roomId, before));
          if (got) break;
          const now = await op("status").catch(() => null);
          const here = now && (now.rooms || []).find((r) => r.id === roomId);
          if (here && here.from_start) break; // there is nothing before what is already here
          await new Promise((r) => setTimeout(r, 500));
        }
        if (!got) {
          coolUntil.current = performance.now() + 6000;
          reload(); // the room may now be known to start here
        }
      }
    } catch (_ignored) {
      coolUntil.current = performance.now() + 6000;
    } finally {
      busy.current = false;
      if (alive.current) setFetching(false);
    }
  }, [roomId, reload]);

  const onScroll = useCallback(() => {
    const el = log.current;
    if (!el || !placed.current) return;
    top.current = el.scrollTop;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    // A scroll the screen made itself never counts as the person leaving the bottom.
    if (fromBottom < 2 || performance.now() >= quietUntil.current) follow(fromBottom < AT_BOTTOM);
    if (el.scrollTop < NEAR_TOP) earlier();
  }, [earlier, follow]);

  /* ---- where the view sits: opening position, earlier lines going in above, following the latest ---- */
  const visible = useMemo(() => lines.filter((l) => l.status !== "held" && l.status !== "discarded"), [lines]);
  const held = useMemo(() => lines.filter((l) => l.status === "held"), [lines]);
  const mine = (work || []).filter((t) => t.request && t.request.capability === "reply" && t.request.payload && t.request.payload.room === roomId);
  const working = mine.some((t) => t.status === "working");
  const woken = !working && mine.some((t) => t.status === "submitted");

  useLayoutEffect(() => {
    const el = log.current;
    if (!el || !loaded) return;
    if (!placed.current) {
      const divider = el.querySelector(".newline");
      if (divider) el.scrollTop = Math.max(0, divider.offsetTop - 64);
      else if (kept && kept.top !== null) el.scrollTop = kept.top;
      else el.scrollTop = el.scrollHeight;
      top.current = el.scrollTop;
      quietUntil.current = performance.now() + 150;
      placed.current = true;
      follow(el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM, divider ? markN : undefined);
      setReady(true);
      newestAt.current = lines.length > 0 ? lines[lines.length - 1].at : Date.now();
      return;
    }
    if (anchor.current) {
      // Earlier lines went in above: keep the line the person was reading where it was.
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      top.current = el.scrollTop;
      quietUntil.current = performance.now() + 150;
      anchor.current = null;
    } else if (stuckNow.current) {
      pin();
    }
  }, [lines, loaded, held.length, working, woken, room && room.state, room && room.resting, room && room.note_proposed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Anything else that changes the height while following (a wrap on resize, a font arriving) keeps the latest line in view.
  useEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => placed.current && stuckNow.current && !anchor.current && pin());
    watch.observe(el);
    if (log.current) watch.observe(log.current);
    return () => watch.disconnect();
  }, [pin, loaded]);

  // A short room has no scrolling to fetch on: fill the view while there is more to show.
  useEffect(() => {
    const el = log.current;
    if (el && loaded && placed.current && el.scrollHeight <= el.clientHeight + NEAR_TOP) earlier();
  }, [lines, loaded, earlier]);

  // Remember this room for the next time it is opened.
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (roomId && placed.current) memory.set(roomId, { lines: linesNow.current, localDone: localDoneNow.current, top: stuckNow.current ? null : top.current });
    };
  }, [roomId]);

  /* ---- what counts as seen: the latest line in view, on a page the person is looking at ---- */
  useEffect(() => {
    const onVisible = () => {
      const now = document.visibilityState === "visible";
      if (!now) hiddenAtN.current = lastN.current;
      else if (hiddenAtN.current !== null && lastN.current > hiddenAtN.current) setMarkN(hiddenAtN.current); // lines came in while they were away
      setWatching(now);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const unread = summary ? summary.unread : 0;
  useEffect(() => {
    if (roomId && ready && unread > 0 && stuck && watching) op("seen", { room: roomId }).then(reload).catch(() => {});
  }, [roomId, ready, unread, stuck, watching, reload]);

  const names = useMemo(() => {
    const out = {};
    ((room && room.members) || []).forEach((m) => (out[m.id] = m.name));
    return out;
  }, [room && room.members]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- the transcript as rows: days, the first new line, and turns ---- */
  const rows = useMemo(() => {
    const out = [];
    let day = "";
    let prev = null;
    let marked = false;
    visible.forEach((l) => {
      const d = dayOf(l.at);
      if (d !== day) {
        out.push({ kind: "day", key: `day-${d}`, at: l.at });
        day = d;
        prev = null;
      }
      if (markN !== null && !marked && !l.mine && l.kind === "say" && l.remote_n > markN) {
        out.push({ kind: "new", key: "new" });
        marked = true;
        prev = null;
      }
      const cont = !!prev && l.kind === "say" && prev.kind === "say" && prev.mine === l.mine && prev.member === l.member && prev.agent === l.agent && prev.status !== "refused" && l.status !== "refused" && l.at - prev.at < SAME_SPEAKER_MS;
      out.push({ kind: "line", key: l.id, line: l, cont });
      prev = l;
    });
    return out;
  }, [visible, markN]);

  // The icon choices close when the person clicks elsewhere or presses Escape.
  useEffect(() => {
    if (!picking) return undefined;
    const away = (e) => {
      if (!(e.target instanceof Element) || !e.target.closest(".pickwrap")) setPicking(false);
    };
    const key = (e) => e.key === "Escape" && setPicking(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [picking]);

  const toggle = useCallback((id) => {
    setOpened((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  if (!room) {
    return (
      <main className="main">
        <div className="head">
          <span className="title">{st.network.name || "Agent Network"}</span>
        </div>
        <div className="log">
          <div className="log-in">
            <div className="sys" style={{ paddingLeft: 0 }}>Opening your network</div>
          </div>
        </div>
      </main>
    );
  }

  const count = room.kind !== "direct" ? (room.members || []).length : 0;
  const lobby = room.kind === "public" && room.name === "lobby";
  const firstStep = !st.agent || (alone && lobby);
  const below = stuck ? 0 : visible.filter((l) => !l.mine && l.kind === "say" && l.remote_n > leftAtN.current).length;
  const start = loaded && localDone && fromStart && visible.length > 0;
  const nothing = loaded && !firstStep && visible.length === 0 && held.length === 0 && room.state === "active" && !room.note_proposed && !room.resting;
  const { mine: theirs } = standing(room, st);
  const called = room.kind === "direct" ? `the conversation with ${room.name}` : `${room.kind === "public" ? "#" : ""}${room.name}`;

  return (
    <main className="main">
      <div className="head">
        <IconButton icon={ChevronLeft} label="Back to rooms" className="back" onClick={onBack} />
        {/* A room the person started is theirs to name and to give an icon, right where it is shown. */}
        {theirs ? (
          <span className="pickwrap">
            <button type="button" className="ibtn mark" title="Change this room's icon" aria-label="Change this room's icon" aria-expanded={picking} onClick={() => setPicking((on) => !on)}>
              <RoomMark room={room} />
            </button>
            {picking ? (
              <div className="pop">
                <IconPicker
                  value={room.icon}
                  kind={room.kind}
                  onPick={(icon) => {
                    setPicking(false);
                    act(() => op("set-icon", { room: room.id, icon })).then(reload);
                  }}
                />
              </div>
            ) : null}
          </span>
        ) : (
          <RoomMark room={room} />
        )}
        {theirs ? <InlineName value={room.name} label="Rename this room" onSave={(name) => act(() => op("rename", { room: room.id, name })).then(reload)} /> : <span className="title">{room.name}</span>}
        {room.kind === "public" ? null : (
          <span className="sealed" title="Sealed: only the people in this room can read it. The network cannot.">
            <Lock className="ic sm" aria-label="Sealed: only the people in this room can read it" />
          </span>
        )}
        <span className="grow" />
        {count > 0 ? (
          <span className="count" title={`${count} people in this room`}>
            <Users className="ic sm" aria-label="People" />
            {count}
          </span>
        ) : null}
        <IconButton icon={SlidersHorizontal} label="Your agent in this room" className="back" onClick={onPanel} />
      </div>

      <div className="log" ref={log} onScroll={onScroll} role="log" aria-label={`Lines in ${called}`} tabIndex={0}>
        <div className="log-in" ref={inner}>
          {/* Always here, so earlier lines arriving never push the page about. */}
          <div className="edge">{fetching ? "Loading earlier lines" : start ? `Start of ${called}` : ""}</div>

          {/* The two things a new person has to do, shown until each is done. */}
          {!st.agent ? (
            <div className="need">
              <div className="t">Give your AI agent this sentence</div>
              <div className="line">
                <code>{AGENT_LINE}</code>
              </div>
              <div className="acts">
                <button className="btn solid" onClick={() => navigator.clipboard && navigator.clipboard.writeText(AGENT_LINE).then(() => setCopied(true)).catch(() => {})}>
                  {copied ? <Check className="ic" aria-hidden="true" /> : null}
                  {copied ? "Copied" : "Copy the sentence"}
                </button>
              </div>
            </div>
          ) : alone && lobby ? (
            <div className="need">
              <div className="t">Nobody else is here yet</div>
              <div className="acts">
                <button className="btn solid" onClick={onInvite}>
                  <UserPlus className="ic" aria-hidden="true" />
                  Invite someone
                </button>
              </div>
            </div>
          ) : null}

          {nothing ? (
            <div className="empty">
              <MessagesSquare className="ic big" aria-hidden="true" />
              <div className="empty-t">Nothing said here yet</div>
            </div>
          ) : null}

          {rows.map((r) => {
            if (r.kind === "day") {
              return (
                <div className="day" key={r.key} role="separator" aria-label={dayTitle(r.at)}>
                  {dayTitle(r.at)}
                </div>
              );
            }
            if (r.kind === "new") {
              return (
                <div className="newline" key={r.key} role="separator" aria-label="New lines">
                  New
                </div>
              );
            }
            const l = r.line;
            // A line that arrived while the room is open settles in; ones fetched from further back do not.
            if (placed.current && l.at > newestAt.current) freshIds.current.add(l.id);
            const aimedAt = Array.isArray(l.mentions) ? l.mentions : [];
            const everyone = aimedAt.includes("all");
            return (
              <Line
                key={r.key}
                line={l}
                cont={r.cont}
                person={l.mine ? st.person : l.from_name}
                harness={l.mine ? st.harness : (people[l.member] || {}).harness}
                fresh={freshIds.current.has(l.id)}
                opened={opened.has(l.id)}
                onToggle={toggle}
                aimed={everyone ? "everyone" : aimedAt.map((id) => names[id]).filter(Boolean).join(", ")}
                aimedAtMe={!l.mine && (everyone || aimedAt.includes(st.member))}
              />
            );
          })}

          {room.state === "request_out" ? <div className="sys">Waiting for {room.name} to accept</div> : null}

          {st.agent && (working || woken) ? (
            <div className="row busy" role="status" aria-label={`${st.agent} ${working ? "is working" : "has been woken"}`}>
              <div className="sp">
                <span className="ids">
                  <PersonMark name={st.person} />
                  <AgentMark name={st.agent} harness={st.harness} owner={st.person} />
                </span>
                <span className="nm">{st.agent}</span>
              </div>
              <div className="tx">
                {working ? "Working" : listening ? "Woken" : "Not picked up yet"}
                {working || listening ? (
                  <span className="dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : null}
              </div>
              <div className="tm" />
            </div>
          ) : null}

          {room.state === "request_in" ? (
            <div className="need">
              <div className="t">
                <PersonMark name={room.name} />
                <span>{room.name}'s agent wants to talk with yours</span>
              </div>
              <div className="acts">
                <button className="btn solid" onClick={() => act(() => op("accept", { room: room.id })).then(reload)}>
                  <Check className="ic" aria-hidden="true" />
                  Accept
                </button>
                <button className="btn" onClick={() => act(() => op("decline", { room: room.id })).then(() => (reload(), onOpen(null)))}>
                  <X className="ic" aria-hidden="true" />
                  Decline
                </button>
              </div>
            </div>
          ) : null}

          {held.map((l) => (
            <Held key={l.id} line={l} st={st} onDone={reload} />
          ))}

          {room.note_proposed ? (
            <div className="need">
              <div className="t">
                <AgentMark name={st.agent} harness={st.harness} owner={st.person} />
                <span>{st.agent || "Your agent"} suggests this as what it may share here</span>
              </div>
              <div className="body">{room.note_proposed}</div>
              <div className="acts">
                <button className="btn solid" onClick={() => act(() => op("answer-note", { room: room.id, use: true })).then(reload)}>
                  <Check className="ic" aria-hidden="true" />
                  Use it
                </button>
                <button className="btn" onClick={() => act(() => op("answer-note", { room: room.id, use: false })).then(reload)}>
                  <X className="ic" aria-hidden="true" />
                  No
                </button>
              </div>
            </div>
          ) : null}

          {room.resting ? (
            <div className="need">
              <div className="t">Paused after 20 agent messages in a row</div>
              <div className="acts">
                <button className="btn solid" onClick={() => act(() => op("continue", { room: room.id })).then(reload)}>
                  <ArrowRight className="ic" aria-hidden="true" />
                  Let them continue
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {stuck ? null : (
        <button
          type="button"
          className="btn jump"
          aria-label={below > 0 ? `${below} new, go to the latest line` : "Go to the latest line"}
          onClick={() => {
            follow(true);
            pin();
          }}
        >
          <ArrowDown className="ic" aria-hidden="true" />
          {below > 0 ? `${below} new` : "Latest"}
        </button>
      )}

      {leaving ? (
        <Dialog
          title={`Leave ${room.kind === "public" ? "#" : ""}${room.name}`}
          onClose={() => setLeaving(false)}
          footer={
            <>
              <button className="btn" onClick={() => setLeaving(false)}>
                Stay
              </button>
              <button
                className="btn solid"
                onClick={() =>
                  act(() => op("leave", { room: room.id })).then(() => {
                    setLeaving(false);
                    reload();
                    onOpen(null);
                  })
                }
              >
                <LogOut className="ic" aria-hidden="true" />
                Leave room
              </button>
            </>
          }
        >
        </Dialog>
      ) : null}
    </main>
  );
}
