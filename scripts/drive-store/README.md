# Raffle desk: shared storage in TGA's Google Drive

This makes the raffle desk show the same uploaded file, package fixes and upload list on every organizer login. Winners, voids and the results log were already shared.

It is a small Google Apps Script that runs under TGA's Google account and keeps one private folder, "TGA Raffle Desk (private)", in that account's My Drive. Nothing in the folder is readable: the desk encrypts everything before it leaves the browser, with a key only someone signed in with the organizer password has. The folder is never shared, and the script answers only calls signed with that key. It costs nothing.

## Setup (about 5 minutes, once)

1. Sign in to Google as TGA's account, the one whose Drive should hold the raffle data.
2. Open script.google.com and click **New project**. Name it "TGA Raffle Desk store".
3. Delete what's in the editor, paste in all of `Code.gs` from this folder (the whole file, top lines included). Click **Save**.
4. Click **Deploy**, then **New deployment**. Click the gear and pick **Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
5. Google asks for permission to use Drive. Click **Authorize access**, pick the TGA account, then **Advanced**, **Go to TGA Raffle Desk store**, **Allow**. (Google shows "unverified" because the script is TGA's own and not published.)
6. Copy the **Web app URL** it shows and send it to Claude. Claude adds it to the desk.
7. To connect: in the script editor pick **openSetup** next to Run and click **Run**. Within 10 minutes, on the signed-in desk, go to **Live view and sign-in** at the bottom and click **Connect** (leave the phrase box blank). That is done once for everyone. A setup phrase in `SETUP_PHRASE` also works instead, if you'd rather.

"Who has access: Anyone" means anyone can reach the address, not read anything. A call without the organizer key is turned away.

## Good to know

- Each save makes a new file and puts the old one in Drive's trash, so earlier versions can be restored from the trash for 30 days.
- If the organizer password is ever changed, the store needs reconnecting: in the script, open **Project Settings**, **Script properties**, delete `AUTH_KEY`, then run openSetup and click Connect on the desk again.
- Never share the folder or the script with a public link.

## For other parts of the desk

Signed-in pages get `window.TGAStore`:

- `TGAStore.ready()`: true when the store is set up and connected on this login.
- `await TGAStore.get(key)`: `{ value, rev }` or `null`.
- `await TGAStore.put(key, value, ifRev)`: `{ ok: true, rev }`, or `{ ok: false, code: "conflict", rev }` when `ifRev` is given and someone saved in between. Read again, merge, save again.
- `await TGAStore.list(prefix)`: `[{ key, rev, size }]`.
- `await TGAStore.del(key)`: moves it to Drive's trash.

Values are any JSON. Keys the raffle desk uses: `desk/latest`, `desk/overrides`, `uploads/index`, `uploads/<hash>`. The campaign analysis uses keys under `analysis/`.
