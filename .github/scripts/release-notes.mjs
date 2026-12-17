// Prints the CHANGELOG.md section for one version, for the GitHub release
// notes: everything under "## [x.y.z] — date" up to the next "## [" heading.
// Usage: node .github/scripts/release-notes.mjs 1.13.1
import { readFileSync } from "node:fs";

const version = process.argv[2];
if (!version) {
  console.error("usage: release-notes.mjs <version>");
  process.exit(1);
}

const lines = readFileSync("CHANGELOG.md", "utf8").split(/\r?\n/);
const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
if (start === -1) {
  console.error(`CHANGELOG.md has no '## [${version}]' section`);
  process.exit(1);
}
let end = lines.findIndex((l, i) => i > start && l.startsWith("## ["));
if (end === -1) end = lines.length;

const body = lines.slice(start + 1, end).join("\n").trim();
if (!body) {
  console.error(`The '## [${version}]' section in CHANGELOG.md is empty`);
  process.exit(1);
}
console.log(body);
