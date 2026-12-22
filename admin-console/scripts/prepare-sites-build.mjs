#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const index = path.join(dist, "client", "index.html");
const worker = path.join(root, "worker", "index.js");
const hosting = path.join(root, ".openai", "hosting.json");

for (const file of [index, worker, hosting]) {
  if (!existsSync(file)) throw new Error("Missing Sites build input: " + file);
}

// Check the compiled assets actually shipped, including lazy-loaded routes.
const assets = path.join(dist, "client", "assets");
let hasToolsPage = false;
for (const name of readdirSync(assets).filter(name => name.endsWith(".js"))) {
  const code = readFileSync(path.join(assets, name), "utf8");
  if (/\bSkillToolsBanner\b/.test(code)) throw Error("Obsolete SkillToolsBanner reference in " + name);
  if (code.includes("专项技能工具")) hasToolsPage = true;
}
if (!hasToolsPage) throw Error("Missing skill tools page in production assets");

mkdirSync(path.join(dist, "server"), { recursive: true });
mkdirSync(path.join(dist, ".openai"), { recursive: true });
copyFileSync(worker, path.join(dist, "server", "index.js"));
copyFileSync(hosting, path.join(dist, ".openai", "hosting.json"));

console.log("Prepared Sites build: dist/server/index.js and dist/.openai/hosting.json");
