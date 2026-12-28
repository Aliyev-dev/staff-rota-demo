# Staff Rota Demo

Live demo: https://staff-rota-demo.web.app (sign-in needed)

A small staff rota and leave app on Firebase. It shows invite-only logins, two roles and tested Firestore security rules. All people in it are made up.

## What it does

- **Weekly rota:** everyone sees where staff work each day. Employees change only their own days.
- **Leave requests:** holiday, sickness and time in lieu. A director approves or declines.
- **Invite-only logins:** a director adds a name and email, and the person gets a link to set their own password.
- **No backend server or Cloud Functions:** it uses Firebase Authentication, Firestore and Hosting.

## Who can do what

| Action | Not on the staff list | Employee | Director |
|---|---|---|---|
| See the rota | No | Yes | Yes |
| Change a location | No | Own only | Anyone's |
| See leave requests and balances | No | Own only | Everyone's |
| Edit a leave balance | No | Never | Yes |
| Approve or decline a request | No | No | Yes, once |
| Add staff | No | No | Yes |

The browser hides buttons people cannot use, but the real protection is in [`firestore.rules`](firestore.rules). The rules are checked by 16 tests in [`tests/rules.test.js`](tests/rules.test.js).

## Run it on your computer

You need Node.js 22 or newer and Java 21 or newer. You do not need a Firebase account.

```bash
npm install
npm test        # security rules tests
npm run dev     # app on http://127.0.0.1:5010
npm run seed    # in a second terminal: adds demo people
```

The demo sign-in details are in `scripts/seed.js`. They exist only in the local emulators.

## Deploy

1. In the Firebase console, create a project, a Firestore database and a web app. Turn on **Email/Password** sign-in.
2. No config to copy: on Firebase Hosting the app loads it from `/__/firebase/init.json`.
3. Add the first director in the console:
   - Authentication: add a user with the director's email.
   - Firestore: create `staff/{email}` (lowercase email) with `name`, `role: "director"`, `active: true`, and `balances/{email}` with `holidayDays` as a number.
   - The director opens the app and uses **Forgot password?** once. This also verifies the email, which the rules require.
4. Run `npx firebase login`, then `npx firebase deploy --only firestore:rules,hosting --project YOUR_PROJECT_ID`.

`npm run setup-live` fills this repo's own live demo with made-up people. It asks for the passwords and never stores them.

## Known limits

- The approval and the balance change are saved together, but the rules do not check that the two numbers match. Directors are trusted here.
- Public holidays are not removed from the day count.
- Removing a person from the staff list ends their access, but their login must be deleted in the console.
