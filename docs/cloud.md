# ModelForge cloud operations

## Deployment boundary

Run one Node 24 relay on a dedicated HTTPS origin with a private persistent
local disk. Keep the application directory, tenant data and backups separate.
Use an encrypted volume, owner-only directory permissions and a service account.
The database contains personal project data. Never publish the disk through
static hosting. See [SQLite WAL constraints](https://sqlite.org/wal.html).
The existing free Render blueprint does not provision storage. Provision a
persistent disk before enabling this mode. Do not set cloud variables in the
desktop shell, a shared .env, or the ordinary Claude/Codex CLI process.

Use a new origin with no old offline worker. Terminate HTTPS at a trusted
proxy, forward the original Host, reject unrecognised hosts, restrict direct
access to the relay and limit request sizes, concurrency and timeouts. Never
log request bodies, response bodies, Authorization or X-ModelForge-* headers.
Set HOME3D_TRUST_PROXY=1 only behind one trusted proxy which appends the
client address. Keep HOME3D_ALLOWED_ORIGINS unset. Direct TLS is also available
with HOME3D_TLS_CERT and HOME3D_TLS_KEY. Do not send keys over plain HTTP.

## Provisioning

From the repository root, in the cloud service environment only, set
HOME3D_PUBLIC=1 and HOME3D_CLOUD_DB to an absolute path on the mounted disk.
For example on a Linux host with a private /data/modelforge directory

```sh
export HOME3D_PUBLIC=1
export HOME3D_CLOUD_DB=/data/modelforge/cloud.sqlite
node tools/cloud_admin.mjs create studio-a Manager 100 --preview
node tools/cloud_admin.mjs create studio-b Manager 50
npm start
```

Run each create command once in a private administrative terminal. The key
appears once on stdout. Store it in a password manager and deliver it securely.
Never put provisioning in a build log or startup command. The relay refuses
to create a missing database or accept an incompatible schema on startup.
A database also forces public mode, disables the shared agent tokens, LAN
proxies, local model backups, multiplayer sockets and offline survey worker.
The static editor remains public. Authentication protects the cloud data and
agent endpoints. Use a separate local relay without the cloud variables to
retain local MCP and CLI workflows.

Remove HOME3D_AGENT_ACCOUNTS from this service. Its in-memory mode is mutually
exclusive with the database. Provision new personal keys. Existing plans stay
where they were saved. To migrate, export plan JSON from the original browser,
import it in the correct signed-in account and explicitly save a new project.
The legacy daily counters cannot be reconstructed. Cut over at UTC midnight or
set a reduced initial allowance and restore the normal limit the next day.

## Customer workflow

* Open Project workspace → Project. Sign in with the personal key. The manager
  can add members, disable them and issue replacement keys. Rotation also
  re-enables a disabled member. Disabling preserves their projects. Issuing a
  key grants access as that member, so treat managers as trusted administrators.
  User listing never returns keys. Each project belongs to one user, even
  within a tenant. Managers do not have a project browsing override.
* Save as new creates a private copy with a fresh ID. Save changes updates the
  open cloud revision. An older tab must reload or save a new copy after a
  conflict. Deletion is permanent. This stores the planner JSON, including
  embedded models. Separate device files, standalone CAD libraries, hardware
  settings and external assets are outside the backup. Use file export for
  additional copies. Limits are 32 MiB per request and 1,000 plans / 1 GiB of
  encoded project data per customer. Allow disk headroom for WAL and backups.
* Cloud saves are explicit. Save and Load open the cloud panel. Reloading or
  signing out loses unsaved edits. User settings and browser recovery are
  temporary in this mode. The page uses isolated temporary IndexedDB names
  and requests cleanup on exit. A crash may leave cache files on the device.
  Use separate OS/browser profiles on shared machines. Sign out and close
  all tabs when done. Revocation stops server access and cannot recall a plan
  already loaded, exported or copied.
* Personal keys are generated with 32 random bytes. Only a digest is stored.
  Browser credentials are held in memory for at most eight hours. A restart
  requires signing in again. The same user can reauthenticate in the current
  tab to save work. Switching accounts requires logout and a fresh page.
* Open a saved project before connecting in AI agent settings. Optional MCP
  sharing issues a separate one-hour credential. Only give the temporary
  credential to a trusted agent. Server-model configuration is described in
  [agent setup](agent_setup.md). Preview requires --preview when provisioning.
  A model request consumes one unit immediately before upstream dispatch,
  including failures or cancellations after reservation. All users and
  projects of a customer share the UTC day allowance. Zero blocks model
  requests. This is a request count, independent of provider token charges.
  Direct MCP operations and browser-only work do not call the server model.

## Maintenance

```sh
node tools/cloud_admin.mjs quota studio-a 150
node tools/cloud_admin.mjs rotate-admin studio-a
node tools/cloud_admin.mjs backup /backups/modelforge/unique-name.sqlite
```

Quota changes preserve the count already used. Administrator rotation
invalidates the prior key and sessions and prints the new key once. Schedule
regular encrypted, access-controlled off-host backups. The backup command
uses the [SQLite online backup API](https://nodejs.org/download/release/v24.8.0/docs/api/sqlite.html),
refuses existing targets and verifies integrity. Only retain successful
snapshots. Test restoration on a separate private service. Stop the relay,
preserve the old database and its WAL/SHM files together, copy the verified
snapshot to a fresh private path and restart with that path. Verify sign-in,
project contents and usage before allowing traffic. A restore reverts key
rotations, disabled users, projects and counts to snapshot time. Reconcile
these before reopening. Monitor disk space, failed requests and backup age.

Run `node --test tests/cloud.test.mjs tests/agent_sessions.test.mjs` and
`node --test tests/cloud.browser.mjs` with local Chrome. These use temporary
databases, generated test credentials and a fixture model.
