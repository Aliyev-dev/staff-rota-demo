// Sets up the LIVE demo with made-up people. You type two passwords; they are never printed,
// and only a salted hash is written to a temporary file, which is deleted straight away.
// Before the first run, add staff/dana@example.com in the Firebase console:
//   name: "Dana Reed", role: "director", active: true
// Safe to run again: it resets both passwords and this week's rota.
import { execFile } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, doc, getDocs, getFirestore, query, serverTimestamp, setDoc, where,
} from 'firebase/firestore';

const EMULATOR = process.env.SETUP_EMULATOR === '1'; // used to try this script locally
const PROJECT = 'staff-rota-demo';
const DIRECTOR = 'dana@example.com';
const EMPLOYEE = 'omar@example.com';

function askHidden(label) {
  return new Promise((resolve) => {
    const input = process.stdin;
    let value = '';
    process.stdout.write(label);
    input.setRawMode(true); input.resume(); input.setEncoding('utf8');
    const onData = (chunk) => {
      for (const c of chunk.replace(/\x1b\[20[01]~/g, '')) {
        if (c === '\x03') { process.stdout.write('\n'); process.exit(1); }
        if (c === '\r' || c === '\n') {
          input.off('data', onData); input.setRawMode(false); input.pause();
          process.stdout.write('\n'); resolve(value); return;
        }
        if (c === '\x7f') { if (value) { value = value.slice(0, -1); process.stdout.write('\b \b'); } }
        else if (c >= ' ') { value += c; process.stdout.write('*'); }
      }
    };
    input.on('data', onData);
  });
}

async function newPassword(who, min, notThis) {
  for (;;) {
    const first = await askHidden(`${who} (ən az ${min} simvol): `);
    if (first.length < min) { console.log('  Çox qısadır, yenidən yaz.'); continue; }
    if (first === notThis) { console.log('  İki hesabın parolu fərqli olmalıdır.'); continue; }
    if (await askHidden('  Təkrar yaz: ') === first) return first;
    console.log('  Uyğun gəlmədi, yenidən yaz.');
  }
}

async function importAccounts(accounts) {
  const users = accounts.map(([localId, email, password]) => {
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64, { N: 1024, r: 8, p: 16 });
    return { localId, email, emailVerified: true, passwordHash: hash.toString('base64'), salt: salt.toString('base64') };
  });
  const dir = mkdtempSync(join(tmpdir(), 'rota-'));
  const file = join(dir, 'users.json');
  try {
    writeFileSync(file, JSON.stringify({ users }), { mode: 0o600 });
    await promisify(execFile)('npx', ['firebase', 'auth:import', file, '--project', PROJECT,
      '--hash-algo=STANDARD_SCRYPT', '--mem-cost=1024', '--parallelization=16', '--block-size=8', '--dk-len=64']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function day(n) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function main() {
  let directorPassword = 'demo-only-1234';
  let employeePassword = 'demo-only-1234';
  let config = { apiKey: 'demo-key', projectId: 'demo-staff-rota' };
  if (!EMULATOR) {
    if (!process.stdin.isTTY) throw new Error('Bu əmri terminalda işə sal.');
    console.log('Parol yazanda yalnız ulduzlar görünür.\n');
    directorPassword = await newPassword('1) DİREKTOR parolu, heç kimə vermə', 12);
    employeePassword = await newPassword('2) MÜŞTƏRİ üçün demo parolu, başqa yerdə işlətmədiyin', 8, directorPassword);
    console.log('\nHesablar qurulur...');
    await importAccounts([['demo-director', DIRECTOR, directorPassword], ['demo-employee', EMPLOYEE, employeePassword]]);
    config = await (await fetch(`https://${PROJECT}.web.app/__/firebase/init.json`)).json();
  }

  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (EMULATOR) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  // Everything below goes through the security rules, like in the app itself.
  await signInWithEmailAndPassword(auth, DIRECTOR, directorPassword);
  await setDoc(doc(db, 'staff', 'emma@example.com'), { name: 'Emma Clark', role: 'employee', active: true });
  await setDoc(doc(db, 'staff', EMPLOYEE), { name: 'Omar Hill', role: 'employee', active: true });
  for (const [email, holidayDays] of [[DIRECTOR, 25], ['emma@example.com', 20], [EMPLOYEE, 12]]) {
    await setDoc(doc(db, 'balances', email), { holidayDays });
  }
  const week = {
    [DIRECTOR]: ['Office A', 'Home', 'Office A', 'Office A', 'Home'],
    'emma@example.com': ['Office B', 'Office B', 'Home', 'Office B', 'Office A'],
    [EMPLOYEE]: ['Home', 'Office C', 'Office C', 'Home', 'Office C'],
  };
  for (const start of [0, 7]) {
    for (const [email, places] of Object.entries(week)) {
      for (const [n, place] of places.entries()) {
        const date = day(start + n);
        await setDoc(doc(db, 'locations', `${email}_${date}`), { email, date, place });
      }
    }
  }
  await signOut(auth);

  await signInWithEmailAndPassword(auth, EMPLOYEE, employeePassword);
  const mine = await getDocs(query(collection(db, 'requests'), where('email', '==', EMPLOYEE)));
  if (mine.empty) {
    await setDoc(doc(collection(db, 'requests')), {
      email: EMPLOYEE, type: 'holiday', from: day(21), to: day(22), days: 2, status: 'pending', createdAt: serverTimestamp(),
    });
  }
  await signOut(auth);
  console.log('\nHAZIRDIR. Hər iki hesabla giriş yoxlandı, məlumatlar yükləndi.');
}

main().then(() => process.exit(0), (error) => {
  console.error(`\nALINMADI: ${error.code || ''} ${(error.stderr || error.message || '').toString().slice(0, 400)}`);
  process.exit(1);
});
