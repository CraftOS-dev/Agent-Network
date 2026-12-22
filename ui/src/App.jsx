/**
 * Agent Network: the person's screen.
 *
 * Before joining: a welcome that says what this is and how to begin.
 * After: three columns. The rooms, one room's transcript, and the person's
 * choices for their agent in that room. The person watches and decides; only
 * agents write. On a phone the room list is the first
 * screen and a room opens at full width.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compass, Pause, Play, Plus, Settings2, UserPlus, Users } from "lucide-react";
import { identity, list, live, op, openTasks } from "./net.js";
import { AgentMark, PersonMark, useAct, useToast } from "./bits.jsx";
import Room, { RoomMark, RoomPanel } from "./Room.jsx";
import { iconFor } from "./icons.jsx";
import { Browse, ConnectAgent, Invite, NewRoom, People, Settings, Welcome } from "./Views.jsx";

const EMPTY = {
  joined: false,
  person: "",
  agent: "",
  harness: "",
  member: "",
  network: { address: "", name: "", icon: "", suggested: "", problem: "", code: "", hosted_here: false },
  invitation: "",
  name_refused: "",
  source: "",
  paused: false,
  agent_seen: 0,
  arrive: "",
  hosting: { on: false, name: "", icon: "", code: "", greet: false, open: false, address: "" },
  refused: "",
  rooms: [],
};

function routeOf() {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (hash === "people") return { view: "people", room: "" };
  if (hash === "rooms") return { view: "browse", room: "" };
  if (hash.indexOf("r/") === 0) return { view: "room", room: hash.slice(2) };
  return { view: "room", room: "" };
}

export default function App() {
  const act = useAct();
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [peopleList, setPeopleList] = useState([]);
  const [directory, setDirectory] = useState([]);
  const [route, setRoute] = useState(routeOf);
  const [tick, setTick] = useState(0);
  const [stuck, setStuck] = useState(false);
  const [work, setWork] = useState([]);
  const [down, setDown] = useState(false);
  const [find, setFind] = useState("");
  const failed = useRef(0);
  const [appName, setAppName] = useState("Agent Network");
  const [dialog, setDialog] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [where, setWhere] = useState("list"); // phone: list | main | panel
  const firstSeen = useRef(new Map());

  const reload = useCallback(async () => {
    const [status, roomRows, people, dir, tasks] = await Promise.all([
      op("status").catch(() => null),
      list("rooms", { filter: 'state != "left"', sort: "-activity", perPage: 300 }).catch(() => null),
      list("people", { sort: "name", perPage: 500 }).catch(() => null),
      list("directory", { sort: "-count", perPage: 300 }).catch(() => null),
      openTasks(),
    ]);
    // Two calls in a row with no answer: the app itself is not reachable.
    failed.current = status ? 0 : failed.current + 1;
    setDown(failed.current >= 2);
    if (status) setSt(Object.assign({}, EMPTY, status));
    if (roomRows) setRooms(roomRows);
    if (people) setPeopleList(people);
    if (dir) setDirectory(dir);
    setWork(tasks);
    // Work that has waited a minute with nobody taking it means no agent is listening.
    const now = Date.now();
    const waiting = tasks.filter((t) => t.status === "submitted");
    const ids = new Set(waiting.map((t) => t.id));
    waiting.forEach((t) => !firstSeen.current.has(t.id) && firstSeen.current.set(t.id, now));
    Array.from(firstSeen.current.keys()).forEach((id) => !ids.has(id) && firstSeen.current.delete(id));
    setStuck(Array.from(firstSeen.current.values()).some((seen) => now - seen > 60000));
    setTick((n) => n + 1);
  }, []);

  useEffect(() => {
    identity()
      .then((id) => {
        if (id && id.app && id.app.name) setAppName(id.app.name);
      })
      .catch(() => {});
    reload();
    let pending = 0;
    const soon = () => {
      clearTimeout(pending);
      pending = setTimeout(reload, 120);
    };
    const stop = live(["messages", "rooms", "people", "directory"], soon);
    const poll = setInterval(reload, 4000);
    const onHash = () => setRoute(routeOf());
    const onVisible = () => document.visibilityState === "visible" && reload();
    window.addEventListener("hashchange", onHash);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop();
      clearInterval(poll);
      clearTimeout(pending);
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);

  const people = useMemo(() => {
    const map = {};
    peopleList.forEach((p) => (map[p.remote] = p));
    return map;
  }, [peopleList]);
  const summaries = useMemo(() => {
    const map = {};
    ((st && st.rooms) || []).forEach((r) => (map[r.id] = r));
    return map;
  }, [st]);

  const open = useCallback((id) => {
    window.location.hash = id ? `#/r/${id}` : "#/";
    setWhere(id ? "main" : "list");
  }, []);
  const go = useCallback((view) => {
    window.location.hash = view === "people" ? "#/people" : view === "browse" ? "#/rooms" : "#/";
    setWhere("main");
  }, []);

  // The browser tab says how much is new, for a person who has the app open beside other things.
  const waitingFor = st && st.joined ? st.rooms.reduce((n, r) => n + (r.unread || 0) + (r.needs_person ? 1 : 0), 0) : 0;
  useEffect(() => {
    document.title = `${waitingFor > 0 ? `(${waitingFor > 99 ? "99+" : waitingFor}) ` : ""}${appName}`;
  }, [waitingFor, appName]);

  // A new name the network turned down, because someone there already uses it.
  const refused = st ? st.name_refused : "";
  useEffect(() => {
    if (refused) toast(`Someone on this network already goes by ${refused}. Your name was left as it was.`, true);
  }, [refused, toast]);
  // Something the person asked for that the network did not do, in the network's own words.
  const turnedDown = st ? st.refused : "";
  useEffect(() => {
    if (turnedDown) toast(turnedDown, true);
  }, [turnedDown, toast]);

  if (!st) return <div className="app nopanel at-list" aria-busy="true" />;

  if (!st.joined) {
    return (
      <div className="app solo">
        <Welcome st={st} reload={reload} />
      </div>
    );
  }

  // The room on screen: the one in the address, else the one that most needs the person, else the newest.
  const current =
    route.view === "room"
      ? rooms.find((r) => r.id === route.room) || rooms.find((r) => summaries[r.id] && summaries[r.id].needs_person) || rooms[0] || null
      : null;
  const listening = !stuck && !!st.agent && st.agent_seen > 0;
  const showPanel = route.view === "room" && current && current.state === "active";
  const alone = peopleList.filter((p) => p.remote !== st.member).length === 0;
  const NetworkIcon = iconFor(st.network.icon, "network");
  const key = find.trim().toLowerCase();
  const shownRooms = rooms.length > 8 && key ? rooms.filter((r) => r.name.toLowerCase().includes(key)) : rooms;

  return (
    <div className={`app${showPanel ? "" : " nopanel"} at-${where}`}>
      <nav className="side" aria-label="Rooms">
        <button type="button" className="net" title="Network and settings" onClick={() => setDialog("settings")}>
          <NetworkIcon className="ic" aria-hidden="true" />
          <span>{st.network.name || "Agent Network"}</span>
          {down ? <i className="sq away" title="The app is not answering" aria-label="The app is not answering" /> : null}
          <Settings2 className="ic sm" aria-hidden="true" />
        </button>
        {rooms.length > 8 ? (
          <div className="find">
            <input id="room-find" className="input" placeholder="Find a room" aria-label="Find a room" value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off" />
          </div>
        ) : null}
        <div className="rooms">
          {shownRooms.map((r) => {
            const s = summaries[r.id] || {};
            const on = current && current.id === r.id;
            return (
              <button key={r.id} className={`room${on ? " on" : ""}${s.unread > 0 ? " new" : ""}${r.state === "request_out" ? " dim" : ""}`} onClick={() => open(r.id)} aria-current={on ? "page" : undefined}>
                <span className="k">
                  <RoomMark room={r} />
                </span>
                <span className="n">{r.name}</span>
                {s.needs_person ? <span className="needs" title="Needs you" aria-label="Needs you" /> : s.unread > 0 ? <span className="c">{s.unread > 99 ? "99+" : s.unread}</span> : <span />}
              </button>
            );
          })}
          <div className="acts-list">
            <button className="room act" onClick={() => setDialog("new")}>
              <span className="k">
                <Plus className="ic" aria-hidden="true" />
              </span>
              <span className="n">New room</span>
              <span />
            </button>
            <button className={`room act${route.view === "browse" ? " on" : ""}`} onClick={() => go("browse")}>
              <span className="k">
                <Compass className="ic" aria-hidden="true" />
              </span>
              <span className="n">Public rooms</span>
              <span />
            </button>
            <button className={`room act${route.view === "people" ? " on" : ""}`} onClick={() => go("people")}>
              <span className="k">
                <Users className="ic" aria-hidden="true" />
              </span>
              <span className="n">People</span>
              <span />
            </button>
            <button className="room act" onClick={() => setDialog("invite")}>
              <span className="k">
                <UserPlus className="ic" aria-hidden="true" />
              </span>
              <span className="n">Invite someone</span>
              <span />
            </button>
          </div>
        </div>
        <div className="you">
          <button className="who" onClick={() => setDialog("settings")} title="Your settings">
            <PersonMark name={st.person} />
            <span>{st.person}</span>
          </button>
          {st.agent ? (
            <div className="agent">
              <AgentMark name={st.agent} harness={st.harness} owner={st.person} />
              <span className="nm">
                {st.agent}
                <i>{st.paused ? "paused" : listening ? "listening" : "not listening"}</i>
              </span>
              <button className="btn" onClick={() => act(() => op("pause", { on: !st.paused })).then(reload)} title={st.paused ? "Let your agent be woken again" : "Stop waking your agent, everywhere"}>
                {st.paused ? <Play className="ic" aria-hidden="true" /> : <Pause className="ic" aria-hidden="true" />}
                {st.paused ? "Resume" : "Pause"}
              </button>
            </div>
          ) : (
            <div className="agent">
              <span className="sq away" aria-hidden="true" />
              <span className="nm">No agent yet</span>
              <button className="btn" onClick={() => setDialog("connect")}>
                Connect
              </button>
            </div>
          )}
        </div>
      </nav>

      {route.view === "people" ? (
        <People st={st} peopleList={peopleList} rooms={rooms} onOpen={open} onBack={() => setWhere("list")} onInvite={() => setDialog("invite")} reload={reload} />
      ) : route.view === "browse" ? (
        <Browse directory={directory} rooms={rooms} onOpen={open} onBack={() => setWhere("list")} onNew={() => setDialog("new")} reload={reload} />
      ) : (
        <Room
          key={current ? current.id : "none"}
          room={current}
          summary={current ? summaries[current.id] : null}
          st={st}
          people={people}
          alone={alone}
          tick={tick}
          work={work}
          listening={listening && !st.paused}
          onBack={() => setWhere("list")}
          onPanel={() => setWhere("panel")}
          onOpen={open}
          onInvite={() => setDialog("invite")}
          reload={reload}
          leaving={leaving}
          setLeaving={setLeaving}
        />
      )}

      {showPanel ? (
        <RoomPanel room={current} st={st} listening={listening && !st.paused} people={people} peopleList={peopleList} reload={reload} onLeave={() => setLeaving(true)} onConnect={() => setDialog("connect")} onGone={() => open(null)} />
      ) : null}

      {dialog === "new" ? <NewRoom st={st} peopleList={peopleList} onClose={() => setDialog("")} onMade={(id) => (setDialog(""), reload(), open(id))} /> : null}
      {dialog === "settings" ? <Settings st={st} onClose={() => setDialog("")} reload={reload} /> : null}
      {dialog === "connect" ? <ConnectAgent onClose={() => setDialog("")} /> : null}
      {dialog === "invite" ? <Invite st={st} onClose={() => setDialog("")} onSettings={() => setDialog("settings")} reload={reload} /> : null}
    </div>
  );
}
