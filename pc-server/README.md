# Atlin app on the office PC

Runs the app from a Windows PC and keeps all shared data in one folder on that PC.

Put these files in the same folder as the app's `index.html`, then:

- `node server.js` starts it on port 3000 (http and https). Staff open `https://<PC address>:3000`.
- `start-server.vbs` starts it hidden; a copy in the Windows Startup folder starts it at sign-in.
- `allow-phones.cmd` (run as admin) opens port 3000 to the local network.
- `import-data.js <export.json>` loads a Creator panel "Download all data" file (stop the server first).

`pc-storage.js` gives the app the same `claude.use("db")` and `claude.use("downloads")` it has on claude.ai, backed by the PC. The server adds it to `index.html` as it serves it, so a newer `index.html` can be dropped in unchanged.

Not in the repo: `atlin-db.json` (the data), `backups/`, `cert/` (make one with openssl), `server.log`.

The server sends the page and data compressed, and a phone that already has the current page is told it has not changed instead of downloading it again.
