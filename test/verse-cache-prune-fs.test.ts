// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VerseCache } from "../src/cache";

/**
 * VerseCache.prune() against a real folder, with a vault adapter that behaves
 * like Obsidian's desktop one: paths are relative to the vault, stat follows
 * symlinks, and remove is a plain unlink. This is the check that a link inside
 * the cache folder cannot make a sweep delete what it points at.
 */

const DAY = 24 * 60 * 60 * 1000;
const PLUGIN_DIR = ".obsidian/plugins/bible-verse";
const DIR = `${PLUGIN_DIR}/cache`;

let root: string;
const abs = (rel: string) => join(root, rel);

function adapterOverFs() {
  return {
    exists: async (p: string) => existsSync(abs(p)),
    mkdir: async (p: string) => void mkdirSync(abs(p), { recursive: true }),
    list: async (p: string) => {
      const files: string[] = [];
      const folders: string[] = [];
      for (const name of readdirSync(abs(p))) {
        let isDir = false;
        try {
          isDir = statSync(abs(`${p}/${name}`)).isDirectory();
        } catch {
          // A dangling link: neither.
        }
        (isDir ? folders : files).push(`${p}/${name}`);
      }
      return { files, folders };
    },
    stat: async (p: string) => {
      try {
        const s = statSync(abs(p));
        return { type: s.isDirectory() ? "folder" : "file", ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size };
      } catch {
        return null;
      }
    },
    read: async (p: string) => readFileSync(abs(p), "utf8"),
    write: async (p: string, d: string) => writeFileSync(abs(p), d),
    remove: async (p: string) => unlinkSync(abs(p)),
  };
}

function age(rel: string, days: number) {
  const t = new Date(Date.now() - days * DAY);
  utimesSync(abs(rel), t, t);
}

function put(rel: string, days: number, data = "{}") {
  mkdirSync(abs(rel.slice(0, rel.lastIndexOf("/"))), { recursive: true });
  writeFileSync(abs(rel), data);
  age(rel, days);
}

function newCache() {
  const plugin = { app: { vault: { adapter: adapterOverFs() } }, manifest: { dir: PLUGIN_DIR } };
  return new VerseCache(plugin as never);
}

function canSymlink(): boolean {
  try {
    const probe = join(root, "probe-link");
    symlinkSync(root, probe, "dir");
    unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bv-prune-"));
  mkdirSync(abs(DIR), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("VerseCache.prune on a real folder", () => {
  it("removes old files and leaves everything else in the vault alone", async () => {
    put(`${DIR}/old.json`, 200);
    put(`${DIR}/new.json`, 2);
    put(`${PLUGIN_DIR}/data.json`, 400, '{"settings":true}');
    put(`${PLUGIN_DIR}/main.js`, 400);
    put(`${PLUGIN_DIR}/other/cache/old.json`, 400);
    put("Notes/old note.md", 900, "my note");
    put(`${DIR}/notes.txt`, 400, "not a verse");

    expect(await newCache().prune()).toBe(1);

    expect(existsSync(abs(`${DIR}/old.json`))).toBe(false);
    for (const keep of [
      `${DIR}/new.json`,
      `${PLUGIN_DIR}/data.json`,
      `${PLUGIN_DIR}/main.js`,
      `${PLUGIN_DIR}/other/cache/old.json`,
      "Notes/old note.md",
      `${DIR}/notes.txt`,
    ]) {
      expect(existsSync(abs(keep)), keep).toBe(true);
    }
  });

  it.skipIf(process.platform === "win32")("does not follow a link inside the cache folder out of it", async () => {
    if (!canSymlink()) return;
    put("outside/secret.json", 900, "do not delete");
    put("outside/other.json", 900, "do not delete either");
    put(`${DIR}/old.json`, 200);
    // A link to an old file outside, a link to a whole folder outside, and one named like a file.
    symlinkSync(abs("outside/secret.json"), abs(`${DIR}/linked.json`), "file");
    symlinkSync(abs("outside"), abs(`${DIR}/linkdir`), "dir");
    symlinkSync(abs("outside"), abs(`${DIR}/linkdir.json`), "dir");
    symlinkSync(abs("outside/missing.json"), abs(`${DIR}/dangling.json`), "file");

    await newCache().prune();

    // Everything outside survives, including through the folder links.
    expect(readFileSync(abs("outside/secret.json"), "utf8")).toBe("do not delete");
    expect(readFileSync(abs("outside/other.json"), "utf8")).toBe("do not delete either");
    expect(readdirSync(abs("outside")).sort()).toEqual(["other.json", "secret.json"]);
    // The folder links are still links to folders, not emptied or removed.
    expect(lstatSync(abs(`${DIR}/linkdir`)).isSymbolicLink()).toBe(true);
    expect(lstatSync(abs(`${DIR}/linkdir.json`)).isSymbolicLink()).toBe(true);
    // The plain old file went; at most the link itself (never its target) may go.
    expect(existsSync(abs(`${DIR}/old.json`))).toBe(false);
  });

  it("prunes a folder of 10,000 files down to the cap quickly", async () => {
    const adapter = adapterOverFs();
    const files = new Map<string, number>();
    for (let i = 0; i < 10_000; i++) files.set(`v${i}.json`, Date.now() - (i + 1) * 1000);
    const removed: string[] = [];
    const fake = {
      exists: async () => true,
      list: async () => ({ files: [...files.keys()].map((n) => `${DIR}/${n}`), folders: [] }),
      stat: async (p: string) => {
        const m = files.get(p.split("/").pop()!);
        return m === undefined ? null : { type: "file", ctime: m, mtime: m, size: 1 };
      },
      remove: async (p: string) => {
        removed.push(p);
        files.delete(p.split("/").pop()!);
      },
      read: adapter.read,
    };
    const cache = new VerseCache({ app: { vault: { adapter: fake } }, manifest: { dir: PLUGIN_DIR } } as never);
    const start = Date.now();
    expect(await cache.prune()).toBe(8000);
    expect(files.size).toBe(2000);
    expect(removed.every((p) => p.startsWith(`${DIR}/`))).toBe(true);
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
