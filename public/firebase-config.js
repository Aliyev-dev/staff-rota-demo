// On your computer the app uses the local emulators and a demo project, so no Firebase account is needed.
// On Firebase Hosting the project's own web config is served at /__/firebase/init.json.
// That config is public by design. Access is controlled by firestore.rules.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);

async function hostedConfig() {
  const response = await fetch('/__/firebase/init.json');
  if (!response.ok) throw new Error('The Firebase config could not be loaded.');
  return response.json();
}

export const firebaseConfig = local
  ? { apiKey: 'demo-key', authDomain: 'demo-staff-rota.firebaseapp.com', projectId: 'demo-staff-rota' }
  : await hostedConfig();
