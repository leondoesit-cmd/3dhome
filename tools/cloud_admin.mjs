// Operator-only provisioning. Keys are returned once, never supplied as arguments.
import { openCloudStore } from "../server/cloud_store.mjs";
const [command, tenant, value, daily, preview] = process.argv.slice(2);
const file = process.env.HOME3D_CLOUD_DB;
async function run() {
  if (!["create", "quota", "rotate-admin", "backup"].includes(command) || !tenant ||
      (command === "create" && (!value || !daily || (preview && preview !== "--preview"))) ||
      (command === "quota" && !value)) throw new Error(
    "Usage: node tools/cloud_admin.mjs create TENANT ADMIN DAILY [--preview] | quota TENANT DAILY | rotate-admin TENANT | backup ABSOLUTE_PATH");
  const store = openCloudStore(file, { init: command === "create" });
  try {
    if (command === "backup") return await store.snapshot(tenant);
    if (command === "create") return store.createTenant(tenant, value, Number(daily), preview === "--preview");
    if (command === "quota") return store.setQuota(tenant, Number(value));
    return store.rotateAdmin(tenant);
  } finally { store.close(); }
}
try { console.log(JSON.stringify(await run())); }
catch (error) { console.error(error.message); process.exitCode = 1; }
