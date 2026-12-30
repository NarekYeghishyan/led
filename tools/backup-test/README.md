# Tests of the backups

They run the real code (`backend/dist`) on a real local PostgreSQL 17 and never touch the live site. `npm run build` in `backend/` first.

| Script | What | Time |
|---|---|---|
| `drive.mjs` | the whole API: copy, a day of changes in the admin, comparison, restore while Access and customers go on, undo, broken files, who may | 1.5 min (5 min with the Access mirror) |
| `download.mjs` | "Download…": who may, the file is a good `.tar`, all bytes the same (made-up copy, empty database, no pg_dump) | 10 s |
| `night.mjs` | the night schedule with a clock that is moved: missed nights, retries, old copies, Telegram | 20 s |
| `older.mjs` | a copy made before an update, restored after it; needs the older program, built (`git worktree add --detach <folder> <commit>`, `npm run build` in its `backend`) and an empty database | 45 s |

```
node tools/backup-test/drive.mjs  postgres://led:***@127.0.0.1:5441/seed  <folder of pg_dump>  <empty work folder>
```

- PostgreSQL 17 for Windows without installing: the binaries zip of EDB, `initdb`, `pg_ctl start -o "-p 5441"`.
- `seed` = any copy of the site database, restored with `pg_restore`. It is only a template: each run works on its own copy of it and deletes it.
- **A copy of the live database holds the real Telegram bots.** The scripts switch them off in their own copy; do the same before you start
  the API on such a database by hand: `UPDATE app_settings SET data = data || '{"token":"","enabled":false}' WHERE key IN ('telegram','admin_alerts')`.
- It holds customer data too: delete it when you have finished.
