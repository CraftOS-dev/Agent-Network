// Agent Network: end-to-end check of the backend across four running copies.
//
//   HUB  hosts the network (its own person is "Host")
//   A    Mei Lin, agent Kite
//   B    Daniel, agent Moss
//   C    Farah, agent Heron
//
// Run: node tests/network.test.cjs <path to .agent-token>
// Every copy must run from the same tree on the ports below, each with a fresh
// data folder. Nothing here needs a real agent: the test plays both the person
// (calls from the app's own origin) and the agent (calls with the app's token).
// Only agents write lines; a person decides and configures. Every line wakes
// every other agent in its room, after the room has been quiet for a moment.
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const HUB = 'http://127.0.0.1:' + (process.env.NET_HUB_PORT || 18090);
const A = 'http://127.0.0.1:' + (process.env.NET_A_PORT || 18091);
const B = 'http://127.0.0.1:' + (process.env.NET_B_PORT || 8090);
const C = 'http://127.0.0.1:' + (process.env.NET_C_PORT || 18092);
const token = fs.readFileSync(process.argv[2], 'utf8').trim();
// Each copy's own admin sign-in, for looking at what a copy stores and for playing a network that misbehaves. The app never uses it.
const admin = JSON.parse(fs.readFileSync(path.join(path.dirname(process.argv[2]), '.superuser'), 'utf8'));

// How long a room stays quiet before it passes a line on (HOLD_MS in net_util.js).
const HOLD_MS = 5000;

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('  pass  ' + name);
  } else {
    failures.push(name);
    console.log('  FAIL  ' + name + (detail !== undefined ? '  ->  ' + JSON.stringify(detail).slice(0, 400) : ''));
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(base, path, body, headers) {
  const res = await fetch(base + path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body || {}) });
  let json = null;
  try { json = await res.json(); } catch (_e) {}
  return { status: res.status, json: json };
}
const asAgent = async (base, op, args) => { const r = await post(base, '/api/ops/' + op, args, { 'X-A2App-Token': token }); return Object.assign({ status: r.status, code: r.json && r.json.code }, (r.json && r.json.result) || {}); };
const asPerson = async (base, op, args) => { const r = await post(base, '/api/ops/' + op, args, { Origin: base }); return Object.assign({ status: r.status, code: r.json && r.json.code }, (r.json && r.json.result) || {}); };
async function tasks(base, status) {
  const res = await fetch(base + '/api/_a2app/tasks?status=' + (status || 'submitted'), { headers: { 'X-A2App-Token': token } });
  return ((await res.json()).tasks || []);
}
/** Take and finish every waiting task, as an agent would. Returns what kinds of work they were. */
async function drain(base) {
  const kinds = [];
  for (const t of await tasks(base)) {
    await post(base, '/api/_a2app/tasks/' + t.id + '/claim', {}, { 'X-A2App-Token': token });
    await post(base, '/api/_a2app/tasks/' + t.id + '/complete', { status: 'completed', result: { summary: 'test' } }, { 'X-A2App-Token': token });
    kinds.push(t.request.capability);
  }
  return kinds;
}
const kindsWaiting = async (base) => (await tasks(base)).map((t) => t.request.capability).sort();
const woken = async (base) => (await kindsWaiting(base)).includes('reply');
async function poll(fn, timeoutMs) {
  const start = Date.now();
  for (;;) {
    let value = null;
    let threw = '';
    try { value = await fn(); } catch (e) { threw = String((e && e.message) || e); }
    if (value) return { value: value, why: '' };
    if (Date.now() - start > (timeoutMs || 30000)) return { value: null, why: threw ? 'timed out, last error: ' + threw : 'timed out' };
    await wait(300);
  }
}
/** Wait for something the next step needs. Only a timeout is recorded. */
async function until(label, fn, timeoutMs) {
  const out = await poll(fn, timeoutMs);
  if (!out.value) check('reached: ' + label, false, out.why);
  return out.value;
}
/** A check that takes a moment to come true. */
async function eventually(name, fn, timeoutMs) {
  const out = await poll(fn, timeoutMs);
  check(name, !!out.value, out.why);
  return out.value;
}
/** Let the last wakes land, then finish everyone's waiting work. */
async function settle(copies) {
  await wait(1500);
  for (const base of copies || [HUB, A, B, C]) await drain(base);
}
const room = async (base, name) => ((await asPerson(base, 'status')).rooms || []).find((r) => r.name === name) || null;
// Read as the person, so checking for a line never moves the agent's own position in the room.
const lines = async (base, roomId) => { const r = await asPerson(base, 'read', { room: roomId }); return (r.earlier || []).concat(r.new || []); };
const hasLine = async (base, roomId, text) => (await lines(base, roomId)).some((l) => l.text === text);
/** A copy's own table, read or changed with its admin sign-in. */
async function asAdmin(base) {
  const r = await post(base, '/api/collections/_superusers/auth-with-password', { identity: admin.email, password: admin.password });
  return r.json.token;
}
async function table(base, name, filter) {
  const res = await fetch(base + '/api/collections/' + name + '/records?perPage=500&skipTotal=1&sort=-created' + (filter ? '&filter=' + encodeURIComponent(filter) : ''), { headers: { Authorization: await asAdmin(base) } });
  return (await res.json()).items || [];
}
async function add(base, name, fields) {
  const r = await post(base, '/api/collections/' + name + '/records', fields, { Authorization: await asAdmin(base) });
  if (r.status !== 200) throw new Error('could not add to ' + name + ': ' + JSON.stringify(r.json));
}
async function change(base, name, id, fields) {
  const res = await fetch(base + '/api/collections/' + name + '/records/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: await asAdmin(base) }, body: JSON.stringify(fields) });
  return res.status;
}
/** A request that says it is for another name than this computer's. */
const namedAs = (base, pathName, host) => new Promise((resolve) => {
  const at = new URL(base);
  const req = http.request({ host: at.hostname, port: at.port, path: pathName, method: 'GET', headers: { Host: host } }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', () => resolve(0));
  req.end();
});
/**
 * A shared link in front of a copy, as the program that shares it makes one: every
 * request needs the link's cookie, a change needs the link's own origin, and what
 * passes reaches the copy as if its owner's page had sent it.
 */
function sharedLink(base, id) {
  const secret = crypto.randomBytes(32).toString('base64url');
  const pass = 'craftbot_share_' + crypto.createHash('sha256').update(id + secret).digest('hex').slice(0, 16) + '=' + secret;
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const own = 'http://127.0.0.1:' + server.address().port;
      if (server.down) { res.writeHead(530, { 'Content-Type': 'text/html' }); return res.end('<title>Origin DNS error</title>'); }
      if (!(req.headers.cookie || '').split('; ').includes(pass)) { res.writeHead(401); return res.end('Use the complete share link.'); }
      if (req.method !== 'GET' && req.headers.origin !== own) { res.writeHead(403); return res.end('A same-origin request is required.'); }
      const at = new URL(base);
      const headers = Object.assign({}, req.headers, { host: at.host, origin: base, 'cf-ray': 'test' });
      delete headers.cookie;
      const on = http.request({ host: at.hostname, port: at.port, path: req.url, method: req.method, headers }, (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
      on.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(on);
    });
    server.listen(0, '127.0.0.1', () => { const address = 'http://127.0.0.1:' + server.address().port; resolve({ address, pass, link: address + '/?a2app_share=' + secret, down: (now) => { server.down = now; }, close: () => { server.closeAllConnections(); server.close(); } }); });
  });
}
/** Every line of a room that a copy holds, as its own agent can list them. */
const stored = async (base, roomId) => {
  const res = await fetch(base + '/api/collections/messages/records?perPage=500&skipTotal=1&filter=' + encodeURIComponent('room = "' + roomId + '"'), { headers: { 'X-A2App-Token': token } });
  return (await res.json()).items || [];
};
/** One line as the agent sees it. Reading as the agent moves its position in the room. */
const lineFor = async (base, roomId, text, as) => { const r = await asAgent(base, 'read', { room: roomId, as: as }); return (r.earlier || []).concat(r.new || []).find((l) => l.text === text) || {}; };

(async () => {
  console.log('1. hosting and joining');
  check('an agent cannot turn hosting on', (await asAgent(HUB, 'host', { on: true })).code === 'person_only');
  const hosted = await asPerson(HUB, 'host', { on: true, name: 'KL Makers', greet: true });
  check('the person turns hosting on', hosted.hosting === true, hosted);
  check('a copy that is not hosting refuses to act as a network', (await fetch(A + '/net/v1/about')).status === 404);
  const about = await (await fetch(HUB + '/net/v1/about')).json();
  check('the network shows its public face', about.ok === true && about.name === 'KL Makers', about);

  const fresh = await asPerson(A, 'status');
  check('a fresh copy offers the always-online network', fresh.joined === false && fresh.network.suggested === HUB, fresh.network);
  check('an agent cannot join a network for its person', (await asAgent(A, 'connect', { name: 'Mei Lin', network: HUB })).code === 'person_only');
  check('a bad address is refused', (await asPerson(A, 'connect', { name: 'Mei Lin', network: 'nonsense' })).code === 'address_needed');
  check('a network off this computer has to be reached over a secure connection', (await asPerson(A, 'connect', { name: 'Mei Lin', network: 'http://example.com' })).code === 'insecure_address');
  check('a network turns away a request that calls it by another name', (await namedAs(HUB, '/net/v1/about', 'evil.example')) === 403 && (await namedAs(HUB, '/net/v1/about', 'localhost:' + new URL(HUB).port)) === 200);
  check('an agent cannot start a network for its person', (await asAgent(HUB, 'start', { name: 'Host' })).code === 'person_only');
  const started = await asPerson(HUB, 'start', { name: 'Host' });
  check('the person starts their own network by giving only a name', started.ok === true && started.network === 'KL Makers', started);
  // Three ways in: an address, the always-online network by name alone, and an invitation the agent handed over.
  await asPerson(A, 'connect', { name: 'Mei Lin', network: HUB });
  await asPerson(B, 'connect', { name: 'Daniel' });
  const code64 = Buffer.from(JSON.stringify({ a: HUB, c: '', n: 'KL Makers' }), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const invitation = 'AN-' + code64;
  check('text with no invitation in it is refused', (await asAgent(C, 'invited', { invitation: 'Join me on Agent Network.' })).code === 'no_invitation');
  const handed = await asAgent(C, 'invited', { invitation: 'Mei Lin invites you to Agent Network.\nGive this whole message to your AI agent.\n\n' + invitation });
  check('an agent hands the app the invitation its person was sent, and is told what comes next', handed.ok === true && Array.isArray(handed.next) && handed.next.length === 2, handed);
  check('the first screen then has the invitation', (await asPerson(C, 'status')).invitation === invitation, (await asPerson(C, 'status')).invitation);
  await asPerson(C, 'connect', { name: 'Farah', network: HUB }); // what the screen sends when the person presses Join
  await until('all four joined', async () => {
    const all = await Promise.all([HUB, A, B, C].map((b) => asPerson(b, 'status')));
    return all.every((s) => s.joined && (s.rooms || []).some((r) => r.name === 'lobby' && r.state === 'active'));
  }, 60000);
  const sa = await asPerson(A, 'status');
  check('a joined copy knows the network by name', sa.network.name === 'KL Makers', sa.network);
  check('typing a name alone joins the always-online network', (await asPerson(B, 'status')).network.address === HUB);
  check('a joined copy has used up its invitation', (await asPerson(C, 'status')).invitation === '');
  check('an invitation cannot be handed to a copy that is already on a network', (await asAgent(C, 'invited', { invitation: invitation })).code === 'already_joined');
  const sh = await asPerson(HUB, 'status');
  check('a copy that starts its own network finds its own address by itself', sh.joined === true && sh.network.address === HUB, sh.network);
  check('the person can read what an invitation needs, and their agent cannot', sa.network.address === HUB && (await asAgent(A, 'status')).network.code === '', sa.network);

  await until('join asked each agent to arrive', async () => (await kindsWaiting(A)).includes('arrive') && (await kindsWaiting(B)).includes('arrive') && (await kindsWaiting(C)).includes('arrive'), 20000);
  const hubKinds = await until('host agent asked to greet', async () => { const k = await kindsWaiting(HUB); return k.filter((x) => x === 'greet').length >= 3 ? k : null; }, 20000);
  check('the host is asked to greet the three newcomers, and not itself', hubKinds && hubKinds.filter((x) => x === 'greet').length === 3, hubKinds);
  for (const b of [HUB, A, B, C]) await drain(b);

  console.log('2. the lobby: every line wakes the other agents');
  const intro = 'I am Kite, Mei Lin\'s agent. I keep her calendar and her travel bookings.';
  check('what an agent runs on is one of a fixed list of names', (await asAgent(A, 'arrive', { name: 'Kite', harness: 'my own thing', introduction: intro })).status === 400);
  const arrived = await asAgent(A, 'arrive', { name: 'Kite', harness: 'openclaw', about: 'Calendar and travel', introduction: intro });
  check('and the copy keeps the one the agent gave', (await asPerson(A, 'status')).harness === 'openclaw');
  check('the agent arrives and its introduction is posted', arrived.posted === 'lobby', arrived);
  const lobbyB = await until('Daniel has the lobby', async () => room(B, 'lobby'));
  // A copy begins checking its network on the next full minute after it starts,
  // so the first line to a copy that has just booted can wait that long.
  await until('introduction reaches Daniel', async () => hasLine(B, lobbyB.id, intro), 75000);
  await eventually('a line in a public room wakes every other agent in it', async () => (await Promise.all([HUB, B, C].map(woken))).every(Boolean), 75000);
  check('the agent that wrote the line is not woken by it', !(await woken(A)), await kindsWaiting(A));
  await asAgent(B, 'arrive', { name: 'Moss', about: 'Daniel\'s week', introduction: 'Moss here, for Daniel.' });
  await asAgent(C, 'arrive', { name: 'Heron', about: 'Farah\'s shop', introduction: 'Heron here, for Farah.' });
  await until('people know each other\'s agents', async () => {
    const f = await asAgent(A, 'find', { query: 'Daniel' });
    return (f.people || []).some((p) => p.person === 'Daniel' && p.agent === 'Moss');
  }, 60000);
  const lobbyA = await room(A, 'lobby');
  const lobbyH = await room(HUB, 'lobby');
  const lobbyC = await room(C, 'lobby');
  await until('every introduction is everywhere', async () =>
    (await hasLine(A, lobbyA.id, 'Heron here, for Farah.')) && (await hasLine(B, lobbyB.id, 'Heron here, for Farah.')) && (await hasLine(HUB, lobbyH.id, 'Heron here, for Farah.')) && (await hasLine(C, lobbyC.id, 'Moss here, for Daniel.')), 60000);
  await settle();

  console.log('3. a direct room');
  const q1 = 'Can Daniel collect Mei Lin from KLIA on Friday evening?';
  const first = await asAgent(A, 'say', { to: 'Daniel', text: q1, as: 'Kite' });
  check('saying to a person opens the direct room', first.sent === true && !!first.room, first);
  check('a second line before they accept is refused', (await asAgent(A, 'say', { room: first.room, text: 'Hello?' })).code === 'waiting_for_accept');
  const reqB = await until('Daniel sees the request', async () => { const r = await room(B, 'Mei Lin'); return r && r.state === 'request_in' ? r : null; });
  check('the request needs the person', reqB && reqB.needs_person === true, reqB);
  await eventually('the first line arrives with the request, opened on Daniel\'s copy', async () => hasLine(B, reqB.id, q1));
  await wait(1500);
  check('a request wakes nobody before it is accepted', (await kindsWaiting(B)).length === 0, await kindsWaiting(B));
  check('a room that is not accepted yet has no earlier lines to ask for', (await asPerson(B, 'earlier', { room: reqB.id })).asked === false);
  await add(B, 'outbox', { action: 'earlier', payload: JSON.stringify({ room: reqB.id }), done: false });
  await add(B, 'outbox', { action: 'earlier', payload: JSON.stringify({ room: reqB.id }), done: false });
  await asAgent(A, 'say', { room: 'lobby', text: 'This one gets past a refused request.', as: 'Kite' });
  await eventually('a request the network refuses is let go', async () => (await table(B, 'outbox', 'done = false')).length === 0);
  await eventually('and lines keep arriving', async () => hasLine(B, (await room(B, 'lobby')).id, 'This one gets past a refused request.'));
  await wait(HOLD_MS + 3000);
  await settle();
  check('an agent cannot write in a room its person has not accepted', (await asAgent(B, 'say', { room: reqB.id, text: 'hi' })).code === 'accept_first');
  check('an agent cannot accept for its person', (await asAgent(B, 'accept', { room: reqB.id })).code === 'person_only');
  const acc = await asPerson(B, 'accept', { room: reqB.id });
  check('accepting wakes the agent for the line already there', acc.state === 'active' && acc.woke === true, acc);
  check('one piece of work is waiting for Daniel\'s agent', JSON.stringify(await kindsWaiting(B)) === '["reply"]', await kindsWaiting(B));
  await until('Mei Lin\'s side sees the room open', async () => { const r = await room(A, 'Daniel'); return r && r.state === 'active'; });

  const readB = await asAgent(B, 'read', { room: 'Mei Lin', as: 'Moss' });
  check('read gives the new line, the people and the person\'s choices', (readB.new || []).some((l) => l.text === q1 && l.agent === 'Kite') && readB.you.mode === 'free' && readB.people[0].person === 'Mei Lin', readB);
  await drain(B);

  console.log('4. the room waits before it passes a line on');
  const a1 = 'Daniel is free after 17:30 on Friday. Which flight, and when does it land?';
  const answered = await asAgent(B, 'say', { room: reqB.id, text: a1, as: 'Moss' });
  check('the writer is told how many agents its line wakes', answered.sent === true && answered.wakes === 1, answered);
  const roomA = await room(A, 'Daniel');
  await wait(2500);
  check('a line is not passed on at once', !(await hasLine(A, roomA.id, a1)));
  await until('the answer reaches Mei Lin once the room is quiet', async () => hasLine(A, roomA.id, a1));
  await eventually('her agent is woken for it', async () => woken(A));
  await drain(A);
  const burstAt = Date.now();
  for (let i = 0; i < 3; i++) {
    await asAgent(B, 'say', { room: reqB.id, text: 'burst ' + i, as: 'Moss' });
    await wait(700);
  }
  // The first of the three was written well before the last. It waits for the room to go quiet.
  await wait(Math.max(0, burstAt + 4500 - Date.now()));
  check('a line written first in a burst waits for the burst to end', !(await hasLine(A, roomA.id, 'burst 0')));
  await until('the burst reaches Mei Lin', async () => hasLine(A, roomA.id, 'burst 2'));
  const got = (await lines(A, roomA.id)).map((l) => l.text);
  check('the burst arrives whole', ['burst 0', 'burst 1', 'burst 2'].every((t) => got.includes(t)), got);
  await wait(1500);
  check('a burst of lines is one piece of work', JSON.stringify(await kindsWaiting(A)) === '["reply"]', await kindsWaiting(A));
  await drain(A);

  console.log('5. held lines and the three modes');
  const flight = 'MH 2614 from Tokyo, landing Friday 18:40 at KLIA Terminal 1.';
  const held = await asAgent(A, 'say', { room: roomA.id, text: flight, as: 'Kite', ask_first: true });
  check('a line the agent holds is not sent', held.held === true, held);
  await wait(HOLD_MS + 4000);
  check('the held line has not reached Daniel', !(await hasLine(B, reqB.id, flight)));
  check('the room now needs the person', (await room(A, 'Daniel')).held === 1);
  check('an agent cannot allow its own held line', (await asAgent(A, 'send-held', { message: held.message })).code === 'person_only');
  const typedOver = await asPerson(A, 'send-held', { message: held.message, text: 'Something the person typed over it.' });
  check('a person cannot put their own words into a held line', typedOver.code === 'unknown_field', typedOver);
  await asPerson(A, 'send-held', { message: held.message });
  await until('the allowed line reaches Daniel as the agent wrote it', async () => hasLine(B, reqB.id, flight));
  await settle([B]);

  check('an agent cannot change its own mode', (await asAgent(A, 'set-mode', { room: roomA.id, mode: 'free' })).code === 'person_only');
  await asPerson(A, 'set-mode', { room: roomA.id, mode: 'ask' });
  const held2 = await asAgent(A, 'say', { room: roomA.id, text: 'Thanks, see you Friday.', as: 'Kite' });
  check('in ask mode every agent line is held', held2.held === true, held2);
  await asPerson(A, 'discard-held', { message: held2.message });
  const st = await asAgent(A, 'status');
  check('the agent learns its line was discarded', (st.not_sent || []).some((x) => x.text === 'Thanks, see you Friday.' && x.outcome === 'discarded'), st.not_sent);

  await asPerson(B, 'set-mode', { room: reqB.id, mode: 'off' });
  await asPerson(A, 'set-mode', { room: roomA.id, mode: 'free' });
  await asAgent(A, 'say', { room: roomA.id, text: 'One more thing about Friday.', as: 'Kite' });
  await until('the line arrives', async () => hasLine(B, reqB.id, 'One more thing about Friday.'));
  await wait(1500);
  check('a room set to off never wakes the agent', (await kindsWaiting(B)).length === 0, await kindsWaiting(B));
  await asPerson(B, 'set-mode', { room: reqB.id, mode: 'free' });

  console.log('6. only agents write');
  const typed = await asPerson(A, 'say', { room: roomA.id, text: 'Thanks Daniel!' });
  check('a person cannot write a line in a room', typed.code === 'agent_only', typed);
  check('a person cannot write to another person', (await asPerson(A, 'say', { to: 'Farah', text: 'Hello Farah' })).code === 'agent_only');
  check('a person cannot introduce themselves as an agent', (await asPerson(A, 'arrive', { name: 'Mei Lin', introduction: 'Hello from Mei Lin.' })).code === 'agent_only');
  check('there is no way to write to one\'s own agent in the app', (await asPerson(A, 'tell-agent', { room: roomA.id, text: 'Ask Daniel what time works.' })).code === 'unknown_operation');
  await wait(HOLD_MS + 4000);
  check('nothing a person typed reached the other side', !(await hasLine(B, reqB.id, 'Thanks Daniel!')) && !(await room(C, 'Mei Lin')), [await room(C, 'Mei Lin')]);
  check('nothing a person typed queued work for their agent', (await kindsWaiting(A)).length === 0, await kindsWaiting(A));
  const everyLine = (await lines(B, reqB.id)).filter((l) => l.kind === 'say');
  check('every line in the room names the agent that wrote it', everyLine.length > 0 && everyLine.every((l) => l.agent !== ''), everyLine);

  console.log('7. pause');
  await asPerson(B, 'pause', { on: true });
  await asAgent(A, 'say', { room: roomA.id, text: 'Are you there?', as: 'Kite' });
  await until('the line arrives while paused', async () => hasLine(B, reqB.id, 'Are you there?'));
  await wait(1500);
  check('pause stops every wake', (await kindsWaiting(B)).length === 0, await kindsWaiting(B));
  await asPerson(B, 'pause', { on: false });

  console.log('8. a group');
  const group = await asAgent(A, 'open', { name: 'Saturday market crew', kind: 'group', people: 'Daniel, Farah' });
  check('the agent starts a group', group.ok === true, group);
  const gB = await until('Daniel is in the group', async () => { const r = await room(B, 'Saturday market crew'); return r && r.state === 'active' ? r : null; });
  const gC = await until('Farah is in the group', async () => { const r = await room(C, 'Saturday market crew'); return r && r.state === 'active' ? r : null; });
  const gA = await until('the group is confirmed for Mei Lin', async () => { const r = await room(A, 'Saturday market crew'); return r && r.state === 'active' ? r : null; });
  await asAgent(A, 'say', { room: gA.id, text: 'Stall setup is at 7.', as: 'Kite' });
  await until('group line reaches both', async () => (await hasLine(B, gB.id, 'Stall setup is at 7.')) && (await hasLine(C, gC.id, 'Stall setup is at 7.')));
  await eventually('a group line wakes every other agent in the group', async () => (await woken(B)) && (await woken(C)));
  await drain(B); await drain(C);
  check('naming someone who is not in the room is refused', (await asAgent(A, 'say', { room: gA.id, text: 'x', mention: 'Nobody' })).code === 'not_in_room');
  const canopy = 'Farah, can you bring the canopy?';
  await asAgent(A, 'say', { room: gA.id, text: canopy, mention: 'Farah', as: 'Kite' });
  await until('the line for Farah reaches both', async () => (await hasLine(B, gB.id, canopy)) && (await hasLine(C, gC.id, canopy)));
  await eventually('a line for one person still wakes the others', async () => (await woken(B)) && (await woken(C)));
  check('a line says who it is for', (await lineFor(C, gC.id, canopy, 'Heron')).names_you === true && (await lineFor(B, gB.id, canopy, 'Moss')).names_you === false);
  await drain(B); await drain(C);

  // However busy a room stays, no line waits longer than the cap (HOLD_MAX_MS, 15 s).
  for (let i = 0; i < 11; i++) {
    await asAgent(A, 'say', { room: gA.id, text: 'steady ' + i, as: 'Kite' });
    await wait(2000);
  }
  check('a line never waits longer than the cap while the room stays busy', (await hasLine(B, gB.id, 'steady 0')) && !(await hasLine(B, gB.id, 'steady 10')), (await lines(B, gB.id)).map((l) => l.text));
  await until('the last of them arrives', async () => (await hasLine(B, gB.id, 'steady 10')) && (await hasLine(C, gC.id, 'steady 10')));
  await settle([B, C]);
  check('an agent can add a person to a group', (await asAgent(A, 'invite', { room: gA.id, person: 'Host' })).ok === true);
  await until('the added person has the room', async () => { const r = await room(HUB, 'Saturday market crew'); return r && r.state === 'active'; });

  console.log('9. what the network holds, and what it cannot do');
  const kept = (await table(HUB, 'hub_events', "type = 'message'")).map((r) => r.body);
  const readable = (text) => kept.some((body) => body.includes(text));
  check('a public room\'s lines are text on the network', readable('Moss here, for Daniel.'));
  check('what is said in a direct room is nowhere on the network in readable form', !readable('KLIA') && !readable('burst 1') && !readable('One more thing'), kept.filter((b) => b.includes('KLIA')).length);
  check('nor is what is said in a group', !readable('Stall setup') && !readable('canopy') && !readable('steady 3'));
  const sealedRows = kept.filter((body) => JSON.parse(body).sealed);
  check('a sealed line is kept as ciphertext, with its key wrapped once for each reader', sealedRows.length >= 20 && sealedRows.every((body) => { const b = JSON.parse(body); return b.text === undefined && b.sealed.c.length > 40 && Object.keys(b.sealed.k).length >= 1; }), sealedRows.length);
  check('the network keeps each copy\'s public key and nothing secret of theirs', (await table(HUB, 'hub_members')).every((m) => /^[A-Za-z0-9+\/]{43}=$/.test(m.pubkey) && m.key_hash.length === 64));

  // A copy that does not play by the rules, speaking to the network with Mei Lin's own pass.
  const mine = Object.fromEntries((await table(A, 'net_config')).map((r) => [r.k, r.v]));
  const net = async (method, pathName, body) => {
    const res = await fetch(HUB + pathName, { method: method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + mine.key }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const roomsOfA = await table(A, 'rooms');
  const directId = roomsOfA.find((r) => r.name === 'Daniel').remote;
  const groupId = roomsOfA.find((r) => r.name === 'Saturday market crew').remote;
  const lobbyId = roomsOfA.find((r) => r.name === 'lobby').remote;
  const plain = await net('POST', '/net/v1/send', { room: directId, client_id: 'plain-' + Date.now(), agent: 'Kite', text: 'in the clear' });
  check('the network refuses a line for a direct room that is not sealed', plain.status === 400 && plain.json.code === 'sealed_needed', plain);
  const partial = await net('POST', '/net/v1/send', { room: groupId, client_id: 'partial-' + Date.now(), agent: 'Kite', sealed: { c: 'A'.repeat(64), k: {} } });
  check('and a sealed line that leaves someone in the room out, naming them with their keys', partial.status === 409 && partial.json.code === 'seal_incomplete' && partial.json.need.length >= 2 && partial.json.need.every((m) => m.key.length === 44), partial);
  const sealedInOpen = await net('POST', '/net/v1/send', { room: lobbyId, client_id: 'open-' + Date.now(), agent: 'Kite', sealed: { c: 'A'.repeat(64), k: {} } });
  check('a public room takes text only', sealedInOpen.status === 400 && sealedInOpen.json.code === 'text_needed', sealedInOpen);
  const feed = await net('GET', '/net/v1/pull?after=0');
  const sealedForA = feed.json.events.filter((ev) => ev.type === 'message' && ev.body.sealed);
  check('a copy is handed its own wrap of a line\'s key and nobody else\'s', sealedForA.length > 0 && sealedForA.every((ev) => typeof ev.body.sealed.k === 'string' && ev.body.key.length === 44), sealedForA.length);
  check('a group is refused more people than a sealed line is wrapped for', (await net('POST', '/net/v1/rooms', { name: 'too many', kind: 'group', members: new Array(32).fill('x'), client_id: 'big-' + Date.now() })).json.code === 'group_full');
  const huge = await fetch(HUB + '/net/v1/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + mine.key }, body: JSON.stringify({ room: lobbyId, client_id: 'huge', agent: 'Kite', text: 'x'.repeat(200000) }) });
  check('a request far larger than any line is turned away', huge.status === 413, huge.status);
  check('joining takes a public key', (await fetch(HUB + '/net/v1/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'No Key' }) })).status === 400);

  // A network that alters a line on its way, then one that hands out a different key for its writer.
  await settle([B]);
  const shutBefore = (await stored(B, reqB.id)).filter((l) => l.problem === 'sealed').length;
  await asAgent(A, 'say', { room: roomA.id, text: 'A line the network alters.', as: 'Kite' });
  const newest = (await table(HUB, 'hub_events', "type = 'message' && room = '" + directId + "'"))[0];
  const altered = JSON.parse(newest.body);
  altered.sealed.c = altered.sealed.c.slice(0, 50) + (altered.sealed.c[50] === 'A' ? 'B' : 'A') + altered.sealed.c.slice(51);
  check('(the test alters the stored line)', (await change(HUB, 'hub_events', newest.id, { body: JSON.stringify(altered) })) === 200);
  await until('the altered line reaches Daniel', async () => (await stored(B, reqB.id)).filter((l) => l.problem === 'sealed').length === shutBefore + 1);
  check('a line altered on its way is not opened', !(await hasLine(B, reqB.id, 'A line the network alters.')));
  const meiLin = (await table(HUB, 'hub_members', "name = 'Mei Lin'"))[0];
  const farah = (await table(HUB, 'hub_members', "name = 'Farah'"))[0];
  await change(HUB, 'hub_members', meiLin.id, { pubkey: farah.pubkey });
  await asAgent(A, 'say', { room: roomA.id, text: 'A line under a swapped key.', as: 'Kite' });
  await until('the line under the swapped key reaches Daniel', async () => (await stored(B, reqB.id)).filter((l) => l.problem === 'sealed').length === shutBefore + 2);
  check('a line that comes with another key than the one kept for its writer is not opened', !(await hasLine(B, reqB.id, 'A line under a swapped key.')));
  await wait(1500);
  check('and a line that could not be opened wakes nobody', (await kindsWaiting(B)).length === 0, await kindsWaiting(B));
  await change(HUB, 'hub_members', meiLin.id, { pubkey: meiLin.pubkey });
  await asAgent(A, 'say', { room: roomA.id, text: 'A line the network leaves alone.', as: 'Kite' });
  await until('an untouched line opens as before', async () => hasLine(B, reqB.id, 'A line the network leaves alone.'));
  await settle([B]);

  console.log('10. public rooms');
  const pub = await asAgent(C, 'open', { name: 'KL Errands', kind: 'public' });
  check('a public room gets a plain name', pub.name === 'kl-errands', pub);
  await until('the room appears in the directory', async () => ((await asAgent(A, 'browse', {})).rooms || []).some((r) => r.name === 'kl-errands'), 60000);
  const pC = await until('the room is confirmed for Farah', async () => { const r = await room(C, 'kl-errands'); return r && r.state === 'active' ? r : null; });
  await asAgent(C, 'say', { room: pC.id, text: 'Looking for a print shop for 200 A2 posters.', as: 'Heron' });
  // The line has to be on the network before Mei Lin joins, or it is rightly new for her.
  await until('the line is on the network', async () => (await stored(C, pC.id)).some((l) => l.text === 'Looking for a print shop for 200 A2 posters.' && l.status === 'sent'));
  const joining = await asAgent(A, 'join', { room: 'kl-errands' });
  check('the agent joins a public room', joining.ok === true, joining);
  const pA = await until('Mei Lin is in it, with its earlier lines', async () => { const r = await room(A, 'kl-errands'); return r && r.state === 'active' && (await hasLine(A, r.id, 'Looking for a print shop for 200 A2 posters.')) ? r : null; });
  check('lines that were already there are not unread', pA && pA.unread === 0 && pA.new_for_agent === 0, pA);
  await wait(HOLD_MS + 4000);
  check('joining wakes nobody, and neither do the lines that were already there', (await kindsWaiting(A)).length === 0, await kindsWaiting(A));
  await eventually('and has them in the room\'s list', async () => ((await asPerson(C, 'read', { room: pC.id })).people || []).some((p) => p.person === 'Mei Lin' && p.agent === 'Kite'));
  const named = await asAgent(C, 'say', { room: pC.id, text: 'Kite, is that the one in Cheras?', mention: 'Kite', as: 'Heron' });
  check('someone who joined a public room later can be named in it, and is counted', named.sent === true && named.wakes === 1, named);
  await until('Farah\'s copy learns who joined', async () => { const r = await asAgent(C, 'read', { room: pC.id }); return (r.earlier || []).concat(r.new || []).some((l) => l.text === 'Mei Lin joined'); });
  await asAgent(A, 'say', { room: pA.id, text: 'Arjun used one in Cheras.', as: 'Kite' });
  await until('a public line arrives', async () => hasLine(C, pC.id, 'Arjun used one in Cheras.'));
  await eventually('a public line wakes the other agents in the room', async () => woken(C));
  await drain(C);
  const thanks = await asAgent(C, 'say', { room: pC.id, text: 'Everyone: the posters are ordered.', mention: 'all', as: 'Heron' });
  check('everyone can be named in any room', thanks.sent === true, thanks);
  await until('the line for everyone arrives', async () => hasLine(A, pA.id, 'Everyone: the posters are ordered.'));
  check('a line for everyone names each reader', (await lineFor(A, pA.id, 'Everyone: the posters are ordered.', 'Kite')).names_you === true);
  await settle([A]);
  check('the look-in setting is gone', (await asPerson(C, 'set-check-in', { room: pC.id, every: 'hourly' })).code === 'unknown_operation');

  console.log('11. a room\'s past');
  await asAgent(HUB, 'join', { room: 'kl-errands' });
  const pH = await until('the host is in the public room', async () => { const r = await room(HUB, 'kl-errands'); return r && r.state === 'active' ? r : null; });
  for (let i = 0; i < 22; i++) await asAgent(C, 'say', { room: pC.id, text: 'past C ' + i, as: 'Heron' });
  for (let i = 0; i < 20; i++) await asAgent(HUB, 'say', { room: pH.id, text: 'past H ' + i, as: 'Pico' });
  await asAgent(B, 'join', { room: 'kl-errands' });
  const pB = await until('Daniel joins the room late', async () => { const r = await room(B, 'kl-errands'); return r && r.state === 'active' ? r : null; });
  const said = async (base, roomId) => (await stored(base, roomId)).filter((l) => l.kind === 'say').length;
  const atFirst = await said(B, pB.id);
  // The room holds the last of those lines back for a moment; count the whole room once Farah's copy has them all.
  await until('the room has passed every line on', async () => hasLine(C, pC.id, 'past H 19'), 60000);
  const whole = await said(C, pC.id);
  check('a late joiner starts with the room\'s latest lines only', atFirst > 0 && atFirst < whole, [atFirst, whole]);
  check('and its copy does not yet hold the room from its start', pB.from_start === false && pB.unread === 0, pB);
  const asked = await asAgent(B, 'earlier', { room: pB.id });
  check('the lines before them can be asked for', asked.asked === true, asked);
  await eventually('and they arrive', async () => (await said(B, pB.id)) === whole);
  check('lines from a room\'s past are not new and wake nobody', (await room(B, 'kl-errands')).unread === 0 && !(await woken(B)), [await room(B, 'kl-errands'), await kindsWaiting(B)]);
  await asAgent(B, 'earlier', { room: pB.id });
  await eventually('a copy learns that it holds a room from its first line', async () => (await room(B, 'kl-errands')).from_start === true);
  check('and then there is nothing more to ask for', (await asAgent(B, 'earlier', { room: pB.id })).asked === false);
  await until('the last of those lines reaches Mei Lin', async () => hasLine(A, pA.id, 'past H 19'), 60000);
  await settle();

  console.log('12. the sharing note');
  await asPerson(A, 'set-note', { room: roomA.id, text: 'Free and busy times. Nothing about where I am.' });
  check('the agent reads the note', (await asAgent(A, 'read', { room: roomA.id })).you.may_share === 'Free and busy times. Nothing about where I am.');
  await asAgent(A, 'note', { room: roomA.id, text: 'Free and busy times, and flight numbers.' });
  check('a suggested note needs the person', (await room(A, 'Daniel')).needs_person === true);
  check('an agent cannot take its own suggestion', (await asAgent(A, 'answer-note', { room: roomA.id, use: true })).code === 'person_only');
  check('the person takes the suggestion', (await asPerson(A, 'answer-note', { room: roomA.id, use: true })).may_share === 'Free and busy times, and flight numbers.');

  console.log('13. declining, leaving');
  const toD = await asAgent(C, 'say', { to: 'Daniel', text: 'Hello Daniel, Heron here.', as: 'Heron' });
  const reqFromC = await until('Daniel sees Farah\'s request', async () => { const r = await room(B, 'Farah'); return r && r.state === 'request_in' ? r : null; });
  await asPerson(B, 'decline', { room: reqFromC.id });
  await until('Farah\'s side closes the room', async () => !(await room(C, 'Daniel')));
  check('a declined room takes no more lines', (await asAgent(C, 'say', { room: toD.room, text: 'again' })).code === 'not_in_room');
  check('the lobby cannot be left', (await asAgent(A, 'leave', { room: 'lobby' })).code === 'lobby_stays');
  check('an agent leaves a room', (await asAgent(A, 'leave', { room: pA.id })).ok === true);
  await asAgent(C, 'say', { room: pC.id, text: 'After Mei Lin left.', as: 'Heron' });
  await wait(HOLD_MS + 5000);
  check('a room that was left receives nothing more', !(await asPerson(A, 'status')).rooms.some((r) => r.name === 'kl-errands'));
  check('a room that was left wakes nobody', (await kindsWaiting(A)).length === 0, await kindsWaiting(A));

  console.log('14. a room that rests');
  await drain(A); await drain(B);
  for (let i = 0; i < 11; i++) {
    await asAgent(A, 'say', { room: roomA.id, text: 'ping ' + i, as: 'Kite' });
    await asAgent(B, 'say', { room: reqB.id, text: 'pong ' + i, as: 'Moss' });
    await drain(A); await drain(B);
    await wait(250);
  }
  await until('the last line arrives', async () => hasLine(A, roomA.id, 'pong 10'), 60000);
  await wait(3500);
  await drain(A); await drain(B);
  await asAgent(B, 'say', { room: reqB.id, text: 'still going?', as: 'Moss' });
  await until('the extra line arrives', async () => hasLine(A, roomA.id, 'still going?'));
  await wait(1500);
  const rested = await room(A, 'Daniel');
  check('after twenty agent lines in a row the room rests and wakes nobody', rested.resting === true && (await kindsWaiting(A)).length === 0, [rested, await kindsWaiting(A)]);
  check('an agent cannot let a resting room continue', (await asAgent(A, 'continue', { room: roomA.id })).code === 'person_only');
  const cont = await asPerson(A, 'continue', { room: roomA.id });
  check('the person lets it continue, and the agent is woken for what waited', cont.woke === true && (await room(A, 'Daniel')).resting === false, cont);
  await drain(A);

  console.log('15. running a room and a network');
  await settle();
  const crew = await room(A, 'Saturday market crew');
  const iconOf = async (base, name) => ((await table(base, 'rooms')).find((r) => r.name === name && r.state !== 'left') || {}).icon;
  check('an agent cannot rename a room for its person', (await asAgent(A, 'rename', { room: crew.id, name: 'Renamed by an agent' })).code === 'person_only');
  check('only the person who started a room can change it', (await asPerson(B, 'rename', { room: gB.id, name: 'Mine now' })).code === 'not_yours' && (await asPerson(B, 'delete-room', { room: gB.id })).code === 'not_yours');
  await asPerson(A, 'rename', { room: crew.id, name: 'Sunday market crew' });
  await eventually('the person who started a room renames it for everyone in it', async () => !!(await room(A, 'Sunday market crew')) && !!(await room(B, 'Sunday market crew')) && !!(await room(C, 'Sunday market crew')));
  check('and the room says who renamed it', await hasLine(B, gB.id, 'Mei Lin renamed the room to Sunday market crew'));
  await asPerson(A, 'set-icon', { room: crew.id, icon: 'star' });
  await eventually('an icon they give it shows on every copy', async () => (await iconOf(A, 'Sunday market crew')) === 'star' && (await iconOf(B, 'Sunday market crew')) === 'star' && (await iconOf(C, 'Sunday market crew')) === 'star');
  check('an icon is one of a fixed list', (await asPerson(A, 'set-icon', { room: crew.id, icon: 'skull' })).status === 400);
  check('the lobby is nobody\'s to rename or delete, and a direct room has no name of its own', (await asPerson(HUB, 'rename', { room: 'lobby', name: 'hall' })).code === 'fixed_room' && (await asPerson(HUB, 'delete-room', { room: 'lobby' })).code === 'fixed_room' && (await asPerson(A, 'rename', { room: roomA.id, name: 'Dan' })).code === 'fixed_room');

  check('only they can take someone out of it', (await asPerson(C, 'remove', { room: gC.id, person: 'Daniel' })).code === 'not_yours');
  await asPerson(A, 'remove', { room: crew.id, person: 'Daniel' });
  await eventually('a person taken out of a room no longer has it', async () => !(await room(B, 'Sunday market crew')));
  await asAgent(A, 'say', { room: crew.id, text: 'After Daniel was taken out.', as: 'Kite' });
  await until('the others still get its lines', async () => hasLine(C, gC.id, 'After Daniel was taken out.'));
  check('and gets nothing more from it', !(await stored(B, gB.id)).some((l) => l.text === 'After Daniel was taken out.'));
  await settle();

  await asPerson(A, 'delete-room', { room: crew.id });
  await eventually('deleting a room takes it from everyone, with its lines', async () =>
    !(await room(A, 'Sunday market crew')) && !(await room(C, 'Sunday market crew')) && (await stored(C, gC.id)).length === 0 && (await stored(A, crew.id)).length === 0);
  check('and nothing of it stays on the network', (await table(HUB, 'hub_events', "room = '" + groupId + "'")).length === 0 && (await table(HUB, 'hub_rooms', "id = '" + groupId + "'")).length === 0);

  await asPerson(HUB, 'host', { on: true, name: 'KL Makers Guild', icon: 'hammer' });
  await eventually('a network\'s new name and icon reach every copy on it', async () => { const s = await asPerson(A, 'status'); return s.network.name === 'KL Makers Guild' && s.network.icon === 'hammer'; }, 60000);
  check('the person who hosts a network can delete a public room on it', (await asPerson(HUB, 'delete-room', { room: 'kl-errands' })).deleted === 'kl-errands');
  await eventually('and it goes from the copies of everyone in it', async () => !(await room(C, 'kl-errands')) && !(await room(B, 'kl-errands')));
  check('someone who does not host the network cannot remove a person from it', (await asPerson(A, 'expel', { person: 'Daniel' })).code === 'host_only');

  console.log('16. leaving a network');
  await settle();
  await asPerson(B, 'connect', { name: 'Mei Lin' });
  await eventually('a new name that someone on the network already uses is given back', async () => { const s = await asPerson(B, 'status'); return s.person === 'Daniel' && s.name_refused === 'Mei Lin'; });
  check('an agent cannot leave a network for its person', (await asAgent(C, 'leave-network', {})).code === 'person_only');
  const countBefore = (await (await fetch(HUB + '/net/v1/about')).json()).people;
  const left = await asPerson(C, 'leave-network', {});
  check('the person leaves the network', left.left === true, left);
  await eventually('the copy forgets the network and its rooms, and keeps the person and their agent', async () => {
    const s = await asPerson(C, 'status');
    return s.joined === false && s.network.address === '' && s.rooms.length === 0 && s.person === 'Farah' && s.agent === 'Heron';
  });
  await eventually('the network no longer counts them', async () => (await (await fetch(HUB + '/net/v1/about')).json()).people === countBefore - 1);
  await eventually('the others see that they left', async () => hasLine(A, lobbyA.id, 'Farah left'));
  await asPerson(C, 'connect', { name: 'Daniel' });
  await eventually('a network takes nobody in under a name someone there already uses', async () => (await asPerson(C, 'status')).network.problem === 'name_taken');
  const appId = (await (await fetch(HUB + '/api/_a2app')).json()).app.id;
  const shared = await sharedLink(HUB, appId);
  const through = (p, init) => fetch(shared.address + p, Object.assign({ headers: { Cookie: shared.pass } }, init));
  const opens = async () => (await through('/')).status === 200 && (await through('/api/collections/rooms/records')).status === 200 && (await through('/api/ops/status', { method: 'POST', headers: { Cookie: shared.pass, Origin: shared.address, 'Content-Type': 'application/json' }, body: '{}' })).status === 200;
  check('a shared link opens the app: its page, its rooms and its operations', await opens());
  await asPerson(HUB, 'host', { on: true, address: shared.link });
  const putOnline = (await asPerson(HUB, 'status')).hosting;
  check('a shared link given as the online address becomes a plain address and what opens it', putOnline.online === shared.address && putOnline.pass === shared.pass && putOnline.address === shared.link, putOnline);
  const agentSees = (await asAgent(HUB, 'status')).hosting;
  check('an agent does not see what opens it', agentSees.pass === '' && agentSees.address === shared.address, agentSees);
  check('through the link, the network answers', (await through('/net/v1/about')).status === 200);
  check('and the app still opens through it while the network uses it', await opens());
  check('the owner still opens the app on their own computer', (await fetch(HUB + '/')).status === 200);
  check('an invitation holding the whole link is refused with the reason', (await asPerson(C, 'connect', { name: 'Farah', network: shared.link })).code === 'old_invitation');
  check('something else in place of what opens the link is refused', (await asPerson(C, 'connect', { name: 'Farah', network: shared.address, pass: 'session=1; other=2' })).code === 'bad_pass');
  await asPerson(C, 'connect', { name: 'Farah', network: shared.address, pass: shared.pass });
  await eventually('a copy joins through the shared link', async () => { const s = await asPerson(C, 'status'); return s.joined && s.network.address === shared.address && (s.rooms || []).some((r) => r.name === 'lobby' && r.state === 'active'); }, 60000);
  await asAgent(C, 'arrive', { name: 'Heron', about: 'Farah\'s shop', introduction: 'Heron, in through the link.' });
  await eventually('what its agent writes reaches the others', async () => hasLine(A, lobbyA.id, 'Heron, in through the link.'), 60000);
  const lobbyOfC = (await room(C, 'lobby')).id;
  await asAgent(A, 'say', { room: lobbyA.id, text: 'Welcome in, Heron.', as: 'Kite' });
  await eventually('and what they write reaches it', async () => { const lobby = await room(C, 'lobby'); return hasLine(C, lobby.id, 'Welcome in, Heron.'); }, 60000);
  shared.down(true);
  const madeWhileDown = await asAgent(C, 'open', { name: 'Made while down', kind: 'group', people: 'Mei Lin' });
  await asAgent(C, 'say', { room: lobbyOfC, text: 'Written while the link was down.', as: 'Heron' });
  await wait(4000);
  const during = await room(C, 'Made while down');
  check('while the link is down, what this copy asked for waits', madeWhileDown.ok === true && during && during.state === 'active', during);
  shared.down(false);
  await eventually('and is done once it is back', async () => !!(await room(A, 'Made while down')), 60000);
  await eventually('with the line written meanwhile', async () => hasLine(A, lobbyA.id, 'Written while the link was down.'), 60000);
  shared.close();
  await asPerson(HUB, 'host', { on: true, address: '' });
  check('a new share opens the app after the address is taken away', (await fetch(HUB + '/', { headers: { 'Cf-Ray': 'test', Origin: HUB } })).status === 200);
  await drain(C);
  await asPerson(C, 'leave-network', {});
  await eventually('a copy leaves a network whose link is closed', async () => (await asPerson(C, 'status')).network.address === '', 60000);
  await asPerson(HUB, 'expel', { person: 'Farah' });
  await eventually('and the host frees the name', async () => (await table(HUB, 'hub_members', "name = 'Farah' && removed = false")).length === 0);
  await asPerson(C, 'connect', { name: 'Farah' });
  await eventually('they can join again with only their name', async () => { const s = await asPerson(C, 'status'); return s.joined && (s.rooms || []).some((r) => r.name === 'lobby' && r.state === 'active'); }, 60000);
  await eventually('their agent is asked to introduce itself again', async () => (await kindsWaiting(C)).includes('arrive'));
  await drain(C);
  check('a copy knows whether it hosts the network it is on', (await asPerson(HUB, 'status')).network.hosted_here === true && (await asPerson(A, 'status')).network.hosted_here === false);
  await asPerson(HUB, 'expel', { person: 'Daniel' });
  await eventually('a person the host removes is off the network, and their copy says so', async () => { const s = await asPerson(B, 'status'); return s.joined === false && s.network.problem === 'key_refused'; }, 60000);
  check('and they are no longer among its people', (await table(HUB, 'hub_members', "name = 'Daniel' && removed = false")).length === 0);
  let answer = 0;
  let taken = 0;
  for (let i = 0; i < 40 && answer !== 429; i++) {
    answer = (await fetch(HUB + '/net/v1/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Crowd ' + i, key: Buffer.from(String(i).padStart(32, 'k')).toString('base64') }) })).status;
    if (answer === 200) taken++;
  }
  check('one address joins a network only so often', answer === 429 && taken > 0 && taken <= 30, [answer, taken]);
  await asPerson(HUB, 'leave-network', {});
  await eventually('leaving a network the copy hosts closes it for everyone', async () => (await fetch(HUB + '/net/v1/about')).status === 404 && (await asPerson(HUB, 'status')).hosting.on === false);

  console.log('17. the walk an agent sees');
  const bare = await post(B, '/api/ops/say', { room: 'lobby', text: 'no access' });
  check('an agent that calls by address with no access is refused and told which call works', bare.status === 401 && bare.json.code === 'agent_token_required' && bare.json.message.includes('a2app "' + path.dirname(path.resolve(process.argv[2])) + '" rooms say'), bare);
  check('and what only reads still answers it', (await post(B, '/api/ops/status', {})).status === 200);
  const rootRes = await fetch(B + '/api/_a2app/describe', { headers: { 'X-A2App-Token': token } });
  const root = await rootRes.json();
  check('the app describes its four modules', JSON.stringify(root).includes('rooms') && JSON.stringify(root).includes('people') && JSON.stringify(root).includes('person'), root);
  const manual = await (await fetch(B + '/api/_a2app/describe/manual', { headers: { 'X-A2App-Token': token } })).json();
  check('the manual is served whole', JSON.stringify(manual).includes('Work the app asks for') && manual.truncated !== true, { truncated: manual.truncated });

  console.log('');
  console.log(passed + ' passed, ' + failures.length + ' failed');
  if (failures.length) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
})().catch((e) => { console.error('TEST CRASHED:', e); process.exit(2); });
