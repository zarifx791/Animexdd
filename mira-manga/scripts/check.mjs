import { readFileSync } from "node:fs";
import vm from "node:vm";

const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
new vm.Script(worker.replace(/^export default /m, "const workerModule = "), { filename: "src/index.js" });

for (const file of ["../public/index.html", "../public/admin.html"]) {
  const html = readFileSync(new URL(file, import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  if (!scripts.length) throw new Error(file + " has no inline script to check.");
  scripts.forEach((match, index) => new vm.Script(match[1], { filename: file + "#script" + index }));
}

const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
if (!config.d1_databases?.some(item => item.binding === "DB")) throw new Error("D1 DB binding is missing.");
if (config.assets?.binding !== "ASSETS") throw new Error("Static asset binding is missing.");

const migration = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
for (const table of ["manga", "chapters", "admin_login_attempts", "rights_reports"]) {
  if (!migration.includes("CREATE TABLE IF NOT EXISTS " + table)) throw new Error("Missing migration table: " + table);
}
console.log("MiraManga source, inline scripts, config, and migration checks passed.");
