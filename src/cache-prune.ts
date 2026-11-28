/**
 * Pruning rules for the verse cache folder, kept free of the Obsidian API so
 * they can be tested on their own. Nothing here touches the disk: planPrune
 * only decides, and VerseCache.prune() does the (guarded) removing.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A saved verse older than this is removed. About three months: long enough
 * that a verse from last season's notes is still there, short enough that
 * one-off lookups and old nudge steps do not pile up for years.
 */
export const PRUNE_MAX_AGE_DAYS = 90;
export const PRUNE_MAX_AGE_MS = PRUNE_MAX_AGE_DAYS * DAY_MS;

/**
 * More saved verses than this and the oldest go first, even if none is old.
 * A saved verse is a few KB, so 2000 is single-digit megabytes: well above
 * what most vaults use, small enough to keep sync quick.
 */
export const PRUNE_MAX_FILES = 2000;

/** The automatic sweep runs at most this often. */
export const PRUNE_INTERVAL_MS = DAY_MS;

/**
 * The automatic sweep starts no sooner than this after the write that
 * triggered it, so it never competes with the work the user is waiting on.
 */
export const PRUNE_DEFER_MS = 30_000;

/**
 * One automatic sweep removes at most this many files; the rest wait for the
 * next day's sweep. It bounds the damage if the clock jumps forward and every
 * saved verse suddenly looks old. The manual "Prune verse cache now" has no
 * such limit: the user asked for it.
 */
export const PRUNE_MAX_REMOVALS_AUTO = 500;

export interface PrunePolicy {
  maxAgeMs: number;
  maxFiles: number;
}

export const DEFAULT_PRUNE_POLICY: PrunePolicy = { maxAgeMs: PRUNE_MAX_AGE_MS, maxFiles: PRUNE_MAX_FILES };

/** A cache file and the time it was last written. */
export interface PruneFile {
  path: string;
  mtime: number;
}

/**
 * A clock before this is not believed (a dead battery, a reset device), and
 * nothing is pruned while it is showing: every file would look decades old.
 */
const EARLIEST_PLAUSIBLE_NOW = Date.UTC(2020, 0, 1);

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The cache key a file name stands for: the name without `.json`, lowercased. */
export function keyOfFileName(name: string): string {
  return name.replace(/\.json$/, "").toLowerCase();
}

/**
 * The file name of a direct child `.json` file of the cache folder, or null for
 * anything else. This is the one gate every path passes before it is statted or
 * removed, so a listing that names something odd (a parent folder, another
 * plugin's folder, a nested file, a hidden file, a note) can never reach a
 * remove. Nothing is resolved or followed here: it is a plain string check.
 */
export function cacheFileName(cacheDir: string, path: string): string | null {
  if (!isPluginCacheDir(cacheDir)) return null;
  const prefix = `${cacheDir}/`;
  if (typeof path !== "string" || !path.startsWith(prefix)) return null;
  const name = path.slice(prefix.length);
  if (name === "" || name === ".json") return null;
  if (name.startsWith(".") || !name.endsWith(".json")) return null;
  if (name.includes("/") || name.includes("\\") || name.includes("\0") || name.includes("..")) return null;
  return name;
}

/**
 * Whether `dir` looks like `<config>/plugins/<id>/cache`: relative, at least
 * three folders deep, no `.` or `..` parts, and the last part is `cache`. A
 * plugin folder that failed to resolve ("undefined/cache") is refused too.
 */
export function isPluginCacheDir(dir: string): boolean {
  if (typeof dir !== "string" || dir === "" || dir.startsWith("/") || dir.includes("\\") || dir.includes("\0")) {
    return false;
  }
  const parts = dir.split("/");
  if (parts.length < 3 || parts[parts.length - 1] !== "cache") return false;
  return parts.every((p) => p !== "" && p !== "." && p !== ".." && p !== "undefined" && p !== "null");
}

/**
 * Which of `files` to remove, oldest first. Pure: the same input always gives
 * the same plan.
 *
 * 1. A file last written more than `maxAgeMs` ago goes.
 * 2. If more than `maxFiles` files remain, the oldest of the rest go until the
 *    folder is at the cap.
 *
 * Never planned: a file whose key is in `protectedKeys` (a verse in use; such a
 * file still counts toward the cap), a file whose time is zero, negative or not
 * a number (an unknown age is never guessed), a file written in the future
 * (clock skew: it is treated as brand new), and anything that is not a `.json`
 * file. With an implausible `now` nothing is planned at all.
 */
export function planPrune(
  files: readonly PruneFile[],
  now: number,
  policy: PrunePolicy,
  protectedKeys: ReadonlySet<string>,
): string[] {
  if (!Number.isFinite(now) || now < EARLIEST_PLAUSIBLE_NOW) return [];

  const protectedLower = new Set<string>();
  for (const k of protectedKeys) protectedLower.add(k.toLowerCase());

  const seen = new Set<string>();
  const all: PruneFile[] = [];
  for (const f of files) {
    if (seen.has(f.path)) continue;
    seen.add(f.path);
    all.push(f);
  }

  const removable: PruneFile[] = [];
  for (const f of all) {
    const name = baseName(f.path);
    if (!name.endsWith(".json")) continue;
    // Unknown age: never removed. Such files still count toward the cap below,
    // so a folder made only of them cannot shrink; that is the safe direction.
    if (!Number.isFinite(f.mtime) || f.mtime <= 0) continue;
    if (protectedLower.has(keyOfFileName(name))) continue;
    removable.push(f);
  }
  removable.sort((a, b) => a.mtime - b.mtime || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const plan: string[] = [];
  const planned = new Set<string>();
  for (const f of removable) {
    if (now - f.mtime > policy.maxAgeMs) {
      plan.push(f.path);
      planned.add(f.path);
    } else {
      break; // sorted: everything after is newer
    }
  }

  let excess = all.length - plan.length - policy.maxFiles;
  for (const f of removable) {
    if (excess <= 0) break;
    if (planned.has(f.path)) continue;
    plan.push(f.path);
    planned.add(f.path);
    excess--;
  }
  return plan;
}
