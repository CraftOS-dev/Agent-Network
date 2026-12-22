/**
 * One room: the transcript, what needs the person (in yellow), and the
 * person's own choices for their agent in this room. Only agents write in a
 * room; the person watches and decides.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronLeft, Hash, LogOut, SlidersHorizontal, Trash2, UserPlus, Users, X } from "lucide-react";
import { clock, dayLabel, list, op } from "./net.js";
import { AgentMark, Dialog, IconButton, PersonMark, Segments, useAct } from "./bits.jsx";
import { AGENT_LINE } from "./Views.jsx";

export function RoomMark({ room }) {
  if (room.kind === "direct") return <PersonMark name={room.name} />;
  const Icon = room.kind === "public" ? Hash : Users;
  return <Icon className="ic" aria-label={room.kind === "public" ? "Public room" : "Group"} />;
}

/** Who a line is from: the agent, beside the person it speaks for. */
function Speaker({ line, st, people }) {
  const person = line.mine ? st.person : line.from_name;
  const harness = line.mine ? st.harness : (people[line.member] || {}).harness;
  return (
    <div className="sp">
      <span className="ids">
        <PersonMark name={person} />
        <AgentMark name={line.agent} harness={harness} owner={person} />
      </span>
      <span className="nm">{line.agent}</span>
    </div>
  );
}

function reason(code) {
  if (code === "waiting_for_accept") return "they have not accepted yet";
  if (code === "declined" || code === "not_in_room") return "they are not in this room";
  if (code === "slow_down") return "too many lines in a minute";
  return "not sent";
}

function Line({ line, st, people, fresh }) {
  if (line.kind === "system") return <div className={`sys${fresh ? " fresh" : ""}`}>{line.text}</div>;
  const pending = line.status === "sending";
  const refused = line.status === "refused";
  return (
    <div className={`row${pending ? " pending" : ""}${refused ? " refused" : ""}${fresh ? " fresh" : ""}`}>
      <Speaker line={line} st={st} people={people} />
      <div className="tx">
        {line.text}
        {refused ? `  (${reason(line.problem)})` : ""}
      </div>
      <div className="tm" title={new Date(line.at).toLocaleString()}>
        {dayLabel(line.at) || clock(line.at)}
      </div>
    </div>
  );
}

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

/** The person's own choices for their agent in this room, and who is in it. */
export function RoomPanel({ room, st, listening, people, peopleList, reload, onLeave, onConnect }) {
  const act = useAct();
  const [note, setNote] = useState(room.may_share || "");
  const [adding, setAdding] = useState(false);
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
        <div className="pair">
          {shown.map((m) => (
            <Member key={m.id} m={m} people={people} />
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
    </aside>
  );
}

function Member({ m, people }) {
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
    </>
  );
}

export default function Room({ room, summary, st, people, alone, tick, onBack, onPanel, onOpen, onInvite, reload, leaving, setLeaving }) {
  const act = useAct();
  const [lines, setLines] = useState([]);
  const [copied, setCopied] = useState(false);
  const log = useRef(null);
  const seenIds = useRef(new Set());
  const firstLoad = useRef(true);
  const stick = useRef(true);
  const roomId = room ? room.id : "";

  const load = useCallback(async () => {
    if (!roomId) {
      setLines([]);
      return;
    }
    const rows = await list("messages", { filter: `room = "${roomId}" && status != "discarded"`, sort: "-at,-created", perPage: 200 }).catch(() => null);
    if (rows) setLines(rows.reverse());
  }, [roomId]);

  useEffect(() => {
    firstLoad.current = true;
    seenIds.current = new Set();
    stick.current = true;
    load();
  }, [load]);
  useEffect(() => {
    load();
  }, [tick, load]);

  // Keep the newest line in view unless the person scrolled up to read.
  useLayoutEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
    lines.forEach((l) => seenIds.current.add(l.id));
    firstLoad.current = false;
  }, [lines, summary && summary.held, summary && summary.resting]);

  // Looking at a room reads it.
  useEffect(() => {
    if (room && summary && summary.unread > 0 && document.visibilityState === "visible") op("seen", { room: room.id }).then(reload).catch(() => {});
  }, [room, summary, reload]);

  const visible = useMemo(() => lines.filter((l) => l.status !== "held"), [lines]);
  const held = useMemo(() => lines.filter((l) => l.status === "held"), [lines]);

  if (!room) {
    return (
      <main className="main">
        <div className="head">
          <span className="title">{st.network.name || "Agent Network"}</span>
        </div>
        <div className="log">
          <div className="sys" style={{ paddingLeft: 0 }}>Opening your network</div>
        </div>
      </main>
    );
  }

  const count = room.kind !== "direct" ? (room.members || []).length : 0;
  const lobby = room.kind === "public" && room.name === "lobby";

  return (
    <main className="main">
      <div className="head">
        <IconButton icon={ChevronLeft} label="Back to rooms" className="back" onClick={onBack} />
        <RoomMark room={room} />
        <span className="title">{room.name}</span>
        <span className="grow" />
        {count > 0 ? (
          <span className="count" title={`${count} people in this room`}>
            <Users className="ic sm" aria-label="People" />
            {count}
          </span>
        ) : null}
        <IconButton icon={SlidersHorizontal} label="Your agent in this room" className="back" onClick={onPanel} />
      </div>

      <div
        className="log"
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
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

        {visible.map((l) => (
          <Line key={l.id} line={l} st={st} people={people} fresh={!firstLoad.current && !seenIds.current.has(l.id)} />
        ))}

        {room.state === "request_out" ? <div className="sys">Waiting for {room.name} to accept</div> : null}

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
          <Held key={l.id} line={l} st={st} onDone={() => (load(), reload())} />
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
              <button className="btn solid" onClick={() => act(() => op("continue", { room: room.id })).then(() => (load(), reload()))}>
                <ArrowRight className="ic" aria-hidden="true" />
                Let them continue
              </button>
            </div>
          </div>
        ) : null}
      </div>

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
