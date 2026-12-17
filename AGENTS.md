# Agent notes

## Keep CHANGELOG.md current

The in-app "What's new" pop-up (`src/whats-new.ts`, `src/whats-new-modal.ts`)
shows users the sections of `CHANGELOG.md`. A release with no section of its own
shows nothing, so the changelog has to be kept up to date.

- **Every user-facing change** goes under `## [Unreleased]` at the top of
  `CHANGELOG.md`, filed under `### Added`, `### Changed` or `### Fixed`. Create
  the section if it isn't there.
- **Write for users, not developers.** Say what they'll notice and how to use it,
  for example a new token, setting or command. Leave out refactors, file names
  and lint fixes, or keep them to one plain line.
- **When you bump the version** in `manifest.json`, `package.json` and
  `versions.json`, rename `## [Unreleased]` to `## [x.y.z] — YYYY-MM-DD` with the
  new version and today's date, in the same commit. The pop-up skips
  `[Unreleased]`, so a section left under that name never reaches users.
- **In the same commit, update `## What's new in x.y` in `README.md`** to the
  new version's highlights. Obsidian's Community plugins browser shows the
  README as the plugin page, so a stale section is the first thing people see.
- The heading format matters, because the pop-up parses it: `## [1.11.0] — 2026-10-16`.
  `test/whats-new.test.ts` fails if the version in `manifest.json` has no section.

## Before you push

- `npm test` and `npm run build` must pass.
- Commit the rebuilt `main.js` along with the source changes.

## Releasing

A release is done only when Obsidian can see it: `manifest.json` on `main`
names the version, and a published GitHub release has a tag that is exactly
that version (`1.13.1`, never `v1.13.1`) with `main.js`, `manifest.json` and
`styles.css` attached. A version bump merged to `main` with no release is not
"release ready", it is a half-finished release, so do both in the same sitting.

1. On a branch, run `npm version patch` (or `minor` / `major`). This bumps
   `package.json`, `package-lock.json`, `manifest.json` and `versions.json`
   together and renames `## [Unreleased]` in `CHANGELOG.md` to the new version
   and today's date (`version-bump.mjs`). It makes no commit and no tag
   (`.npmrc`). Never edit the version in one file by hand.
2. Update `## What's new in x.y` in `README.md`, run `npm test` and
   `npm run build`, and commit everything with the rebuilt `main.js`.
3. Open the pull request and merge it into `main`.
4. Publish it. Any one of these runs `.github/workflows/release.yml`, which
   checks that the tag equals `manifest.json`, is in `versions.json`, has a
   `CHANGELOG.md` section and is on `main`, then builds, attests and publishes
   the release with the three assets and the changelog section as notes:
   - **Actions -> Release -> Run workflow** on `main` (no typing; it releases
     the version `manifest.json` names), or `gh workflow run release.yml --ref main`.
   - Push a bare version tag: `git tag 1.13.1 origin/main && git push origin 1.13.1`.
   - Releases -> Draft a new release -> tag `1.13.1`, target `main`, Publish,
     with no files attached.
   Never use a `v` tag; the workflow refuses it, and Obsidian would not find it.
5. Check it: the Release run succeeded, the release is published (not a
   draft) with all three assets, and the Listing check run that follows it
   passed.
