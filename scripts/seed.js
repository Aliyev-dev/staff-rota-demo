// Fills the LOCAL emulators with made-up people. It cannot touch a real project.
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

const PROJECT = 'demo-staff-rota';
const PASSWORD = 'demo-only-1234'; // emulator accounts only
const people = [
  ['dana@example.com', 'Dana Reed', 'director', 25],
  ['emma@example.com', 'Emma Clark', 'employee', 20],
  ['omar@example.com', 'Omar Hill', 'employee', 3],
];
const authUrl = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const headers = { 'content-type': 'application/json', authorization: 'Bearer owner' };

for (const email of [...people.map((p) => p[0]), 'stranger@example.com']) {
  const res = await fetch(`${authUrl}/projects/${PROJECT}/accounts`, {
    method: 'POST', headers, body: JSON.stringify({ email, password: PASSWORD, emailVerified: true }),
  });
  const body = await res.json();
  if (!res.ok && body.error?.message !== 'EMAIL_EXISTS') throw new Error(JSON.stringify(body));
}

const now = new Date();
const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
const day = (n) => {
  const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') },
});
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const [email, name, role, holidayDays] of people) {
    await setDoc(doc(db, 'staff', email), { name, role, active: true });
    await setDoc(doc(db, 'balances', email), { holidayDays });
  }
  const places = [['dana@example.com', 0, 'Office A'], ['dana@example.com', 1, 'Home'], ['emma@example.com', 0, 'Office B'], ['omar@example.com', 2, 'Office C']];
  for (const [email, n, place] of places) await setDoc(doc(db, 'locations', `${email}_${day(n)}`), { email, date: day(n), place });
});
await env.cleanup();
console.log('Demo data is ready.');
