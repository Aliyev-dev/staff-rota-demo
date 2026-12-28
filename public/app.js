import { deleteApp, initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth, onAuthStateChanged,
  sendPasswordResetEmail, signInWithEmailAndPassword, signOut,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore, increment, onSnapshot,
  query, serverTimestamp, setDoc, where, writeBatch,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const LOCAL = firebaseConfig.projectId.startsWith('demo-');
const PLACES = ['Office A', 'Office B', 'Office C', 'Home'];
const TYPES = { holiday: 'Holiday', sickness: 'Sickness', lieu: 'Time in lieu' };

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const useAuthEmulator = (a) => connectAuthEmulator(a, 'http://127.0.0.1:9099', { disableWarnings: true });
if (LOCAL) { useAuthEmulator(auth); connectFirestoreEmulator(db, '127.0.0.1', 8080); }

const $ = (id) => document.getElementById(id);
const state = { email: '', role: '', staff: [], places: {}, monday: mondayOf(new Date()), day: todayIndex() };
let stops = [];     // listeners for the signed-in user
let stopWeek = null; // listener for the visible week

// ---------- Small helpers ----------
function mondayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
// Monday is 0. At the weekend the phone view opens on Monday.
function todayIndex() { const n = (new Date().getDay() + 6) % 7; return n < 5 ? n : 0; }
function iso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDays(date, n) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n); }
function fromIso(text) { const [y, m, d] = text.split('-').map(Number); return new Date(y, m - 1, d); }
function workingDays(from, to) {
  let count = 0;
  for (let d = fromIso(from); d <= fromIso(to) && count <= 60; d = addDays(d, 1)) if (d.getDay() % 6) count++;
  return count;
}
// textContent, never innerHTML: names typed by people cannot inject code.
function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text; node.className = className;
  return node;
}
function button(text, action, className = '') {
  const b = el('button', text, className);
  b.type = 'button';
  b.onclick = () => run(b, action);
  return b;
}
function say(text, isError = false) {
  $('message').textContent = text;
  $('message').className = isError ? 'error' : '';
  $('message').hidden = !text;
}
function explain(error) {
  return {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/too-many-requests': 'Too many attempts. Please wait and try again.',
    'auth/network-request-failed': 'No connection. Please try again.',
    'permission-denied': 'You are not allowed to do that.',
  }[error.code] ?? error.message;
}
async function run(control, action) {
  control.disabled = true; say('');
  try { await action(); } catch (error) { console.error(error); say(explain(error), true); }
  finally { control.disabled = false; }
}
function onSubmit(id, action) {
  $(id).onsubmit = (event) => {
    event.preventDefault();
    const form = event.target;
    run(form.querySelector('[type=submit]'), () => action(Object.fromEntries(new FormData(form)), form));
  };
}
const nameOf = (email) => state.staff.find((s) => s.email === email)?.name ?? email;

// ---------- Signing in ----------
onSubmit('sign-in-form', ({ email, password }) => signInWithEmailAndPassword(auth, email.trim(), password));
$('sign-out').onclick = () => signOut(auth);
$('forgot').onclick = () => run($('forgot'), async () => {
  const email = $('sign-in-form').elements.email.value.trim();
  if (!email) return say('Type your email first.', true);
  try { await sendPasswordResetEmail(auth, email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  say('If that address has an account, a password link is on its way.');
});

onAuthStateChanged(auth, async (user) => {
  stops.forEach((stop) => stop()); stops = []; stopWeek?.(); stopWeek = null;
  for (const id of ['sign-in', 'no-access', 'app', 'director', 'who']) $(id).hidden = true;
  // Leave nothing of the previous person on a shared computer.
  Object.assign(state, { email: '', role: '', staff: [], places: {}, monday: mondayOf(new Date()) });
  for (const id of ['my-requests', 'pending']) $(id).replaceChildren();
  $('rota').tBodies[0].replaceChildren(); $('balance').textContent = '–';
  for (const id of ['request-form', 'invite-form']) $(id).reset();
  if (!user) { $('sign-in-form').reset(); $('sign-in').hidden = false; return; }

  state.email = user.email.toLowerCase();
  $('who').hidden = false; $('who-name').textContent = state.email; $('who-role').textContent = '';
  let profile = null;
  try { profile = (await getDoc(doc(db, 'staff', state.email))).data(); }
  catch (error) { if (error.code !== 'permission-denied') return say(explain(error), true); }
  if (auth.currentUser !== user) return;
  if (!profile) { $('no-access').hidden = false; return; }

  state.role = profile.role;
  $('who-name').textContent = profile.name; $('who-role').textContent = profile.role;
  $('app').hidden = false; $('director').hidden = profile.role !== 'director';
  startListening();
});

// ---------- Live data ----------
function listen(source, onData) { return onSnapshot(source, onData, (error) => say(explain(error), true)); }

function startListening() {
  stops.push(listen(collection(db, 'staff'), (snap) => {
    state.staff = snap.docs.map((d) => ({ email: d.id, ...d.data() })).filter((s) => s.active)
      .sort((a, b) => a.name.localeCompare(b.name));
    drawRota();
  }));
  stops.push(listen(doc(db, 'balances', state.email), (snap) => { $('balance').textContent = snap.data()?.holidayDays ?? 0; }));
  stops.push(listen(query(collection(db, 'requests'), where('email', '==', state.email)), (snap) => drawRequests('my-requests', snap)));
  if (state.role === 'director') {
    stops.push(listen(query(collection(db, 'requests'), where('status', '==', 'pending')), (snap) => drawRequests('pending', snap)));
  }
  showWeek(state.monday);
}

// ---------- Weekly rota ----------
function showWeek(monday) {
  // The new week slides in from the side you are moving towards.
  const direction = Math.sign(monday - state.monday);
  if (direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('rota').animate([{ opacity: 0, transform: `translateX(${direction * 36}px)` }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
  }
  state.monday = monday; state.places = {};
  $('week-label').textContent = monday.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  stopWeek?.(); drawRota();
  const week = query(collection(db, 'locations'), where('date', '>=', iso(monday)), where('date', '<=', iso(addDays(monday, 4))));
  stopWeek = listen(week, (snap) => {
    state.places = Object.fromEntries(snap.docs.map((d) => [d.id, d.data().place]));
    drawRota();
  });
}
$('prev').onclick = () => showWeek(addDays(state.monday, -7));
$('next').onclick = () => showWeek(addDays(state.monday, 7));
$('today').onclick = () => { state.day = todayIndex(); showWeek(mondayOf(new Date())); };

function drawRota() {
  const days = [0, 1, 2, 3, 4].map((n) => addDays(state.monday, n));
  // Phones show one day at a time: these buttons pick it, and the CSS hides the other columns.
  $('rota').dataset.day = state.day;
  const focused = $('days').contains(document.activeElement);
  $('days').replaceChildren(...days.map((d, n) => {
    const b = el('button', '', 'day');
    b.type = 'button'; b.setAttribute('aria-pressed', String(n === state.day));
    b.append(el('span', d.toLocaleDateString('en-GB', { weekday: 'short' })), el('strong', String(d.getDate())));
    b.onclick = () => { state.day = n; drawRota(); };
    return b;
  }));
  if (focused) $('days').children[state.day].focus();
  const head = el('tr');
  head.append(el('th', 'Name'), ...days.map((d) => el('th', d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }))));
  $('rota').tHead.replaceChildren(head);
  $('rota').tBodies[0].replaceChildren(...state.staff.map((person) => {
    const row = el('tr', '', person.email === state.email ? 'me' : '');
    row.append(el('th', person.name), ...days.map((d) => locationCell(person, iso(d))));
    return row;
  }));
}
function locationCell(person, date) {
  const id = `${person.email}_${date}`;
  const place = state.places[id] ?? '';
  if (state.role !== 'director' && person.email !== state.email) return el('td', place || '–', place ? '' : 'empty');
  const cell = el('td'); const select = el('select');
  select.setAttribute('aria-label', `${person.name}, ${date}`);
  for (const p of ['', ...PLACES]) select.append(new Option(p || '–', p));
  select.value = place; select.dataset.place = place;
  select.onchange = () => run(select, async () => {
    select.dataset.place = select.value;
    const ref = doc(db, 'locations', id);
    try { await (select.value ? setDoc(ref, { email: person.email, date, place: select.value }) : deleteDoc(ref)); }
    catch (error) { drawRota(); throw error; }
  });
  cell.append(select);
  return cell;
}

// ---------- Leave requests ----------
onSubmit('request-form', async ({ type, from, to }, form) => {
  if (from > to) return say('The end date is before the start date.', true);
  const days = workingDays(from, to);
  if (!days) return say('Those dates are a weekend.', true);
  if (days > 60) return say('A request can cover 60 working days at most.', true);
  await setDoc(doc(collection(db, 'requests')), {
    email: state.email, type, from, to, days, status: 'pending', createdAt: serverTimestamp(),
  });
  form.reset(); say('Request sent.');
});

function drawRequests(listId, snap) {
  const forDirector = listId === 'pending';
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.from.localeCompare(a.from));
  $(listId).replaceChildren(...items.map((r) => {
    const item = el('li'); const actions = el('span');
    const dates = r.from === r.to ? r.from : `${r.from} to ${r.to}`;
    item.append(el('span', `${forDirector ? `${nameOf(r.email)}: ` : ''}${TYPES[r.type]}, ${dates} (${r.days} ${r.days === 1 ? 'day' : 'days'})`), actions);
    if (forDirector) actions.append(button('Approve', () => decide(r, 'approved')), button('Decline', () => decide(r, 'declined'), 'ghost'));
    else {
      actions.append(el('span', r.status, `tag ${r.status}`));
      if (r.status === 'pending') actions.append(button('Cancel', () => deleteDoc(doc(db, 'requests', r.id)), 'ghost'));
    }
    return item;
  }));
  if (!items.length) $(listId).append(el('li', forDirector ? 'Nothing is waiting.' : 'No requests yet.', 'hint'));
}

// The decision and the balance change are saved together, or not at all.
async function decide(r, status) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'requests', r.id), { status, decidedBy: state.email });
  if (status === 'approved' && r.type === 'holiday') {
    const left = (await getDoc(doc(db, 'balances', r.email))).data()?.holidayDays ?? 0;
    if (left < r.days) return say(`${nameOf(r.email)} has only ${left} holiday days left.`, true);
    batch.update(doc(db, 'balances', r.email), { holidayDays: increment(-r.days) });
  }
  await batch.commit();
}

// ---------- Inviting staff without Cloud Functions ----------
// Creating an account signs you in as that person, so it runs in a second, temporary
// Firebase app and the director stays signed in here. The random password is never
// shown or saved: the new person sets their own from the emailed link.
onSubmit('invite-form', async ({ name, email, role, days }, form) => {
  const address = email.trim().toLowerCase();
  if ((await getDoc(doc(db, 'staff', address))).exists()) return say('That person is already on the staff list.', true);

  const temp = initializeApp(firebaseConfig, 'invite');
  try {
    const tempAuth = getAuth(temp);
    if (LOCAL) useAuthEmulator(tempAuth);
    try { await createUserWithEmailAndPassword(tempAuth, address, `${crypto.randomUUID()}aA1!`); }
    catch (error) { if (error.code !== 'auth/email-already-in-use') throw error; }
    await signOut(tempAuth);
  } finally { await deleteApp(temp); }

  const batch = writeBatch(db);
  batch.set(doc(db, 'staff', address), { name: name.trim(), role, active: true });
  batch.set(doc(db, 'balances', address), { holidayDays: Number(days) });
  await batch.commit();
  await sendPasswordResetEmail(auth, address);
  form.reset(); say(`${name.trim()} was added. An email with a password link was sent to ${address}.`);
});
