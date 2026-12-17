// Runs as npm's "version" script, so `npm version patch` (or minor/major)
// moves every place the plugin's version lives in one step:
//
//   package.json, package-lock.json  (npm itself)
//   manifest.json                    (what Obsidian reads to see an update)
//   versions.json                    (plugin version -> minimum Obsidian version)
//   CHANGELOG.md                     ([Unreleased] becomes [x.y.z] — today)
//
// .npmrc sets git-tag-version=false, so npm makes no commit and no tag. The
// tag is made by publishing the GitHub release on main, named exactly the
// manifest version (no "v"). See "Releasing" in AGENTS.md.
import { readFileSync, writeFileSync } from "node:fs";

const version = process.env.npm_package_version;
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`version-bump: expected x.y.z from npm, got "${version}"`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
manifest.version = version;
writeFileSync("manifest.json", JSON.stringify(manifest, null, 2) + "\n");

const versions = JSON.parse(readFileSync("versions.json", "utf8"));
const ordered = { [version]: manifest.minAppVersion };
for (const [v, min] of Object.entries(versions)) if (v !== version) ordered[v] = min;
writeFileSync("versions.json", JSON.stringify(ordered, null, 2) + "\n");

const changelog = readFileSync("CHANGELOG.md", "utf8");
if (!/^## \[Unreleased\][ \t]*$/m.test(changelog)) {
  console.error("version-bump: CHANGELOG.md has no '## [Unreleased]' section to release");
  process.exit(1);
}
// Local date, so the heading matches the day on the releaser's own clock.
const today = new Date().toLocaleDateString("en-CA");
writeFileSync(
  "CHANGELOG.md",
  changelog.replace(/^## \[Unreleased\][ \t]*$/m, `## [${version}] — ${today}`),
);

console.log(`version-bump: manifest.json, versions.json and CHANGELOG.md now say ${version}`);
