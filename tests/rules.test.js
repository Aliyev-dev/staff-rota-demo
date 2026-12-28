import { test, before, beforeEach, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, setLogLevel, updateDoc, where,
} from 'firebase/firestore';

const DIRECTOR = 'dana@example.com';
const EMPLOYEE = 'emma@example.com';
const OTHER = 'omar@example.com';
const FORMER = 'finn@example.com';
const STRANGER = 'stranger@example.com';

let env;
const as = (email, verified = true) =>
  env.authenticatedContext(email, { email, email_verified: verified }).firestore();
const request = (email, extra = {}) => ({
  email, type: 'holiday', from: '2027-01-11', to: '2027-01-12', days: 2,
  status: 'pending', createdAt: serverTimestamp(), ...extra,
});

before(async () => {
  setLogLevel('error');
  env = await initializeTestEnvironment({
    projectId: 'demo-staff-rota',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', DIRECTOR), { name: 'Dana', role: 'director', active: true });
    await setDoc(doc(db, 'staff', EMPLOYEE), { name: 'Emma', role: 'employee', active: true });
    await setDoc(doc(db, 'staff', OTHER), { name: 'Omar', role: 'employee', active: true });
    await setDoc(doc(db, 'staff', FORMER), { name: 'Finn', role: 'employee', active: false });
    for (const e of [DIRECTOR, EMPLOYEE, OTHER]) await setDoc(doc(db, 'balances', e), { holidayDays: 20 });
    await setDoc(doc(db, 'requests', 'emma1'), { ...request(EMPLOYEE), createdAt: new Date() });
    await setDoc(doc(db, 'requests', 'omar1'), { ...request(OTHER), createdAt: new Date() });
    await setDoc(doc(db, 'requests', 'done1'), { ...request(EMPLOYEE), status: 'approved', createdAt: new Date() });
  });
});

// Invite-only access
test('visitor without an account reads nothing', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'staff', EMPLOYEE)));
  await assertFails(getDocs(collection(db, 'locations')));
});
test('someone who signed up on their own gets no access', async () => {
  await assertFails(getDocs(collection(as(STRANGER), 'staff')));
  await assertFails(setDoc(doc(as(STRANGER), 'staff', STRANGER), { name: 'X', role: 'director', active: true }));
  await assertFails(setDoc(doc(as(STRANGER), 'requests', 'x'), request(STRANGER)));
});
test('an invited email that is not verified gets no access', async () => {
  await assertFails(getDocs(collection(as(EMPLOYEE, false), 'staff')));
});
test('a deactivated staff member gets no access', async () => {
  await assertFails(getDocs(collection(as(FORMER), 'staff')));
});

// Staff and roles
test('director adds staff, employee cannot', async () => {
  const person = { name: 'New', role: 'employee', active: true };
  await assertSucceeds(setDoc(doc(as(DIRECTOR), 'staff', 'new@example.com'), person));
  await assertFails(setDoc(doc(as(EMPLOYEE), 'staff', 'new2@example.com'), person));
});
test('employee cannot make themselves a director', async () => {
  await assertFails(updateDoc(doc(as(EMPLOYEE), 'staff', EMPLOYEE), { role: 'director' }));
});
test('director cannot demote, deactivate or delete themselves', async () => {
  const mine = doc(as(DIRECTOR), 'staff', DIRECTOR);
  await assertFails(updateDoc(mine, { role: 'employee' }));
  await assertFails(updateDoc(mine, { active: false }));
  await assertFails(deleteDoc(mine));
  await assertSucceeds(updateDoc(mine, { name: 'Dana D.' }));
});

// Leave balances
test('employee reads only their own balance and can never edit it', async () => {
  const db = as(EMPLOYEE);
  await assertSucceeds(getDoc(doc(db, 'balances', EMPLOYEE)));
  await assertFails(getDoc(doc(db, 'balances', OTHER)));
  await assertFails(updateDoc(doc(db, 'balances', EMPLOYEE), { holidayDays: 99 }));
  await assertFails(deleteDoc(doc(db, 'balances', EMPLOYEE)));
});
test('director edits balances, but not below zero', async () => {
  await assertSucceeds(updateDoc(doc(as(DIRECTOR), 'balances', EMPLOYEE), { holidayDays: 18 }));
  await assertFails(updateDoc(doc(as(DIRECTOR), 'balances', EMPLOYEE), { holidayDays: -1 }));
});

// Locations
test('employee sets only their own location', async () => {
  const db = as(EMPLOYEE);
  const loc = (email, place = 'Home') => ({ email, date: '2027-01-11', place });
  await assertSucceeds(setDoc(doc(db, 'locations', `${EMPLOYEE}_2027-01-11`), loc(EMPLOYEE)));
  await assertFails(setDoc(doc(db, 'locations', `${OTHER}_2027-01-11`), loc(OTHER)));
  await assertFails(setDoc(doc(db, 'locations', `${OTHER}_2027-01-11`), loc(EMPLOYEE)));
  await assertFails(setDoc(doc(db, 'locations', `${EMPLOYEE}_2027-01-11`), loc(EMPLOYEE, 'Beach')));
});
test('director sets anyone\'s location', async () => {
  await assertSucceeds(setDoc(doc(as(DIRECTOR), 'locations', `${OTHER}_2027-01-11`),
    { email: OTHER, date: '2027-01-11', place: 'Office A' }));
});

// Requests
test('employee sends a pending request for themselves only', async () => {
  const db = as(EMPLOYEE);
  await assertSucceeds(setDoc(doc(db, 'requests', 'a'), request(EMPLOYEE)));
  await assertFails(setDoc(doc(db, 'requests', 'b'), request(OTHER)));
  await assertFails(setDoc(doc(db, 'requests', 'c'), request(EMPLOYEE, { status: 'approved' })));
  await assertFails(setDoc(doc(db, 'requests', 'd'), request(EMPLOYEE, { from: '2027-02-01' })));
});
test('employee sees their own requests, not other people\'s', async () => {
  const db = as(EMPLOYEE);
  await assertSucceeds(getDocs(query(collection(db, 'requests'), where('email', '==', EMPLOYEE))));
  await assertFails(getDocs(collection(db, 'requests')));
  await assertFails(getDoc(doc(db, 'requests', 'omar1')));
});
test('employee cannot approve, but can cancel while pending', async () => {
  const db = as(EMPLOYEE);
  await assertFails(updateDoc(doc(db, 'requests', 'emma1'), { status: 'approved', decidedBy: EMPLOYEE }));
  await assertFails(deleteDoc(doc(db, 'requests', 'done1')));
  await assertFails(deleteDoc(doc(db, 'requests', 'omar1')));
  await assertSucceeds(deleteDoc(doc(db, 'requests', 'emma1')));
});
test('director decides once and cannot change the dates', async () => {
  const db = as(DIRECTOR);
  await assertFails(updateDoc(doc(db, 'requests', 'emma1'), { status: 'approved', decidedBy: DIRECTOR, days: 1 }));
  await assertSucceeds(updateDoc(doc(db, 'requests', 'emma1'), { status: 'approved', decidedBy: DIRECTOR }));
  await assertFails(updateDoc(doc(db, 'requests', 'emma1'), { status: 'declined', decidedBy: DIRECTOR }));
});
test('unknown collections are closed, even to a director', async () => {
  await assertFails(setDoc(doc(as(DIRECTOR), 'anything', 'x'), { a: 1 }));
});
