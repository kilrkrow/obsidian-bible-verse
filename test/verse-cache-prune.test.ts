import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, requestUrl: vi.fn() };
});

import { requestUrl } from "obsidian";
import { VerseCache } from "../src/cache";
import { BibleApi } from "../src/api";
import { PRUNE_MAX_FILES, PRUNE_MAX_REMOVALS_AUTO } from "../src/cache-prune";
import type { CachedVerse } from "../src/types";

const PLUGIN_DIR = ".obsidian/plugins/bible-verse";
const DIR = `${PLUGIN_DIR}/cache`;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

function verse(reference: string, text = "In the beginning"): CachedVerse {
  return { reference, translation: "BSB", bibleId: "BSB", text, copyright: "", fetchedAt: 0 };
}

interface VFile {
  data: string;
  mtime: number;
}

interface Opts {
  dirExists?: boolean;
  listFails?: boolean;
  /** Extra paths `list` reports that are not real cache files. */
  extraListed?: string[];
  /** Extra sub-folders `list` reports. */
  folders?: string[];
  statThrows?: Set<string>;
  removeThrows?: Set<string>;
  /** Runs when a file is stat-ed, before the answer (to race the sweep). */
  onStat?: (name: string, nth: number) => void | Promise<void>;
  onRemove?: (name: string) => void | Promise<void>;
}

/** An in-memory vault folder with mtimes, recording every adapter call. */
function vault(files: Record<string, VFile>, opts: Opts = {}, manifestDir: string | undefined = PLUGIN_DIR) {
  const statCounts: Record<string, number> = {};
  const nameOf = (p: string) => p.split("/").pop()!;
  const adapter = {
    exists: vi.fn(async () => opts.dirExists ?? true),
    mkdir: vi.fn(async () => {}),
    list: vi.fn(async () => {
      if (opts.listFails) throw new Error("EACCES");
      return {
        files: [...Object.keys(files).map((n) => `${DIR}/${n}`), ...(opts.extraListed ?? [])],
        folders: opts.folders ?? [],
      };
    }),
    stat: vi.fn(async (path: string) => {
      const name = nameOf(path);
      statCounts[name] = (statCounts[name] ?? 0) + 1;
      await opts.onStat?.(name, statCounts[name]);
      if (opts.statThrows?.has(name)) throw new Error("EIO");
      if (path.startsWith(`${DIR}/`) && !path.slice(DIR.length + 1).includes("/") && name in files) {
        return { type: "file", ctime: files[name].mtime, mtime: files[name].mtime, size: files[name].data.length };
      }
      if (opts.folders?.includes(path)) return { type: "folder", ctime: 1, mtime: 1, size: 0 };
      // Anything else the sweep should never have asked about still looks old.
      return { type: "file", ctime: 1, mtime: NOW - 900 * DAY, size: 1 };
    }),
    read: vi.fn(async (path: string) => {
      const name = nameOf(path);
      if (!(name in files)) throw new Error("ENOENT");
      return files[name].data;
    }),
    write: vi.fn(async (path: string, data: string) => {
      files[nameOf(path)] = { data, mtime: Date.now() };
    }),
    remove: vi.fn(async (path: string) => {
      await opts.onRemove?.(nameOf(path));
      if (opts.removeThrows?.has(nameOf(path))) throw new Error("EBUSY");
      if (!(nameOf(path) in files)) throw new Error("ENOENT");
      delete files[nameOf(path)];
    }),
  };
  const plugin = { app: { vault: { adapter } }, manifest: { dir: manifestDir } };
  return { adapter, files, cache: new VerseCache(plugin as never) };
}

const f = (ageDays: number, text = "x"): VFile => ({ data: JSON.stringify(verse("Genesis 1:1", text)), mtime: NOW - ageDays * DAY });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("VerseCache.prune: the rule", () => {
  it("removes old files, keeps recent ones, reports the count, and never reads a file", async () => {
    const { adapter, files, cache } = vault({
      "old1.json": f(100),
      "old2.json": f(365),
      "new1.json": f(5),
      "edge.json": f(89),
    });
    expect(await cache.prune()).toBe(2);
    expect(Object.keys(files).sort()).toEqual(["edge.json", "new1.json"]);
    expect(adapter.read).not.toHaveBeenCalled();
    expect(adapter.write).not.toHaveBeenCalled();
    expect(adapter.remove.mock.calls.map((c) => c[0]).sort()).toEqual([`${DIR}/old1.json`, `${DIR}/old2.json`]);
  });

  it("removes the oldest files beyond the file cap", async () => {
    const files: Record<string, VFile> = {};
    for (let i = 0; i < PRUNE_MAX_FILES + 3; i++) files[`v${i}.json`] = { data: "{}", mtime: NOW - (i + 1) * 1000 };
    const { files: left, cache } = vault(files);
    expect(await cache.prune()).toBe(3);
    expect(Object.keys(left)).toHaveLength(PRUNE_MAX_FILES);
    expect(left[`v${PRUNE_MAX_FILES + 2}.json`]).toBeUndefined();
    expect(left["v0.json"]).toBeDefined();
  });

  it("prunes intermediate nudge steps and unused format variants", async () => {
    const { files, cache } = vault({
      "bsb_john_3_16_sn_vn_np.json": f(200),
      "bsb_john_3_16-17_sn_vn_np.json": f(200),
      "bsb_john_3_16-18_sn_vn_np.json": f(200),
      "bsb_john_3_16_nl_sv_pb.json": f(200),
      "bsb_john_3_16-19_sn_vn_np.json": f(1),
    });
    expect(await cache.prune()).toBe(4);
    expect(Object.keys(files)).toEqual(["bsb_john_3_16-19_sn_vn_np.json"]);
  });
});

describe("VerseCache.prune: removal cap", () => {
  it("removes at most the cap, oldest first, and the rest go in a later sweep", async () => {
    const files: Record<string, VFile> = {};
    // All over 90 days old; a higher number is older.
    for (let i = 0; i < 1200; i++) files[`v${i}.json`] = { data: "{}", mtime: NOW - 100 * DAY - i * 1000 };
    const { cache, files: left } = vault(files);
    expect(await cache.prune(PRUNE_MAX_REMOVALS_AUTO)).toBe(500);
    expect(Object.keys(left)).toHaveLength(700);
    // The oldest 500 (highest i) went; the newest kept.
    expect(left["v1199.json"]).toBeUndefined();
    expect(left["v700.json"]).toBeUndefined();
    expect(left["v699.json"]).toBeDefined();
    expect(await cache.prune(PRUNE_MAX_REMOVALS_AUTO)).toBe(500);
    expect(await cache.prune(PRUNE_MAX_REMOVALS_AUTO)).toBe(200);
    expect(Object.keys(left)).toHaveLength(0);
  });

  it("has no cap by default, and a cap of zero removes nothing", async () => {
    const make = () => {
      const files: Record<string, VFile> = {};
      for (let i = 0; i < 700; i++) files[`v${i}.json`] = f(200);
      return vault(files);
    };
    const a = make();
    expect(await a.cache.prune()).toBe(700);
    const b = make();
    expect(await b.cache.prune(0)).toBe(0);
    expect(b.adapter.remove).not.toHaveBeenCalled();
  });

  it("the automatic cap is 500", () => {
    expect(PRUNE_MAX_REMOVALS_AUTO).toBe(500);
  });
});

describe("VerseCache.prune: empty, missing and failing folders", () => {
  it("does nothing for an empty folder", async () => {
    const { adapter, cache } = vault({});
    expect(await cache.prune()).toBe(0);
    expect(adapter.remove).not.toHaveBeenCalled();
  });

  it("does nothing, and lists nothing, when the folder is missing", async () => {
    const { adapter, cache } = vault({ "old.json": f(300) }, { dirExists: false });
    expect(await cache.prune()).toBe(0);
    expect(adapter.list).not.toHaveBeenCalled();
    expect(adapter.stat).not.toHaveBeenCalled();
    expect(adapter.remove).not.toHaveBeenCalled();
  });

  it("does nothing when the folder cannot be listed", async () => {
    const { adapter, cache } = vault({ "old.json": f(300) }, { listFails: true });
    await expect(cache.prune()).resolves.toBe(0);
    expect(adapter.remove).not.toHaveBeenCalled();
  });

  it("skips a file whose stat throws and still prunes the rest", async () => {
    const { files, cache } = vault({ "bad.json": f(300), "old.json": f(300), "new.json": f(1) }, { statThrows: new Set(["bad.json"]) });
    expect(await cache.prune()).toBe(1);
    expect(Object.keys(files).sort()).toEqual(["bad.json", "new.json"]);
  });

  it("skips a file whose remove throws and still prunes the rest", async () => {
    const { files, cache } = vault(
      { "a.json": f(300), "stuck.json": f(300), "b.json": f(300) },
      { removeThrows: new Set(["stuck.json"]) },
    );
    expect(await cache.prune()).toBe(2);
    expect(Object.keys(files)).toEqual(["stuck.json"]);
  });

  it("copes with a file that vanishes between the listing and the stat", async () => {
    const { files, cache } = vault({ "gone.json": f(300), "old.json": f(300) });
    // The listing names it, but it is already gone when stat-ed.
    const originalStat = (cache.plugin.app.vault.adapter as unknown as { stat: (p: string) => Promise<unknown> }).stat;
    (cache.plugin.app.vault.adapter as unknown as { stat: unknown }).stat = async (p: string) =>
      p.endsWith("/gone.json") ? null : originalStat(p);
    expect(await cache.prune()).toBe(1);
    expect(files["gone.json"]).toBeDefined();
    expect(files["old.json"]).toBeUndefined();
  });

  it("copes with a file that vanishes between planning and removal", async () => {
    const { files, cache } = vault({ "a.json": f(300), "b.json": f(300), "c.json": f(300) });
    // b disappears (another device, a sync) the moment its removal is attempted.
    const adapter = cache.plugin.app.vault.adapter as unknown as { remove: (p: string) => Promise<void> };
    const realRemove = adapter.remove;
    adapter.remove = async (p: string) => {
      if (p.endsWith("/b.json")) delete files["b.json"];
      return realRemove(p);
    };
    expect(await cache.prune()).toBe(2);
    expect(Object.keys(files)).toEqual([]);
  });
});

describe("VerseCache.prune: never removes a verse in use", () => {
  it("keeps a verse set this session while removing an unprotected one of the same age", async () => {
    const { files, cache } = vault({
      "bsb_genesis_1_1_sn_vn_np.json": f(200),
      "bsb_genesis_1_2_sn_vn_np.json": f(200),
    });
    await cache.set(verse("Genesis 1:1"));
    // set() rewrote the file; age it again as a long-untouched file would be.
    files["bsb_genesis_1_1_sn_vn_np.json"].mtime = NOW - 200 * DAY;
    expect(await cache.prune()).toBe(1);
    expect(files["bsb_genesis_1_1_sn_vn_np.json"]).toBeDefined();
    expect(files["bsb_genesis_1_2_sn_vn_np.json"]).toBeUndefined();
  });

  it("keeps a verse read from disk this session", async () => {
    const { files, cache } = vault({
      "bsb_john_3_16_sn_vn_np.json": { data: JSON.stringify(verse("John 3:16")), mtime: NOW - 300 * DAY },
      "bsb_john_3_17_sn_vn_np.json": { data: JSON.stringify(verse("John 3:17")), mtime: NOW - 300 * DAY },
    });
    expect((await cache.lookup("BSB", "John 3:16"))?.reference).toBe("John 3:16");
    expect(await cache.prune()).toBe(1);
    expect(Object.keys(files)).toEqual(["bsb_john_3_16_sn_vn_np.json"]);
  });

  it("keeps a verse whose read is still in flight", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { adapter, files, cache } = vault({
      "bsb_john_3_16_sn_vn_np.json": { data: JSON.stringify(verse("John 3:16")), mtime: NOW - 300 * DAY },
    });
    adapter.read.mockImplementation(async (p: string) => {
      await gate;
      return files[p.split("/").pop()!].data;
    });
    const reading = cache.lookup("BSB", "John 3:16");
    expect(await cache.prune()).toBe(0);
    release();
    expect((await reading)?.reference).toBe("John 3:16");
    expect(Object.keys(files)).toEqual(["bsb_john_3_16_sn_vn_np.json"]);
  });

  it("keeps a file whose read starts after the sweep was planned", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const files: Record<string, VFile> = {
      "bsb_john_3_16_sn_vn_np.json": { data: JSON.stringify(verse("John 3:16")), mtime: NOW - 300 * DAY },
    };
    let cacheRef: VerseCache | null = null;
    let reading: Promise<CachedVerse | null> | null = null;
    const v = vault(files, {
      // The second stat is the final look before removal: a note opens right then.
      onStat: (name, nth) => {
        if (nth === 2) reading = cacheRef!.lookup("BSB", "John 3:16");
      },
    });
    cacheRef = v.cache;
    v.adapter.read.mockImplementation(async (p: string) => {
      await gate;
      return files[p.split("/").pop()!].data;
    });
    expect(await v.cache.prune()).toBe(0);
    release();
    expect((await reading)?.reference).toBe("John 3:16");
    expect(Object.keys(files)).toEqual(["bsb_john_3_16_sn_vn_np.json"]);
  });

  it("keeps a file whose verse is set() while the sweep is running", async () => {
    const files: Record<string, VFile> = { "bsb_genesis_1_1_sn_vn_np.json": f(300), "bsb_genesis_1_2_sn_vn_np.json": f(300) };
    let cacheRef: VerseCache | null = null;
    const v = vault(files, {
      // After planning has read every mtime, a fetch for Genesis 1:1 lands.
      onStat: async (name, nth) => {
        if (name === "bsb_genesis_1_2_sn_vn_np.json" && nth === 1) await cacheRef!.set(verse("Genesis 1:1", "fresh"));
      },
    });
    cacheRef = v.cache;
    // The write keeps the old time, so only the in-memory protection can save the file.
    v.adapter.write.mockImplementation(async (p: string, data: string) => {
      v.files[p.split("/").pop()!] = { data, mtime: NOW - 300 * DAY };
    });
    const removed = await v.cache.prune();
    expect(removed).toBe(1);
    expect(v.files["bsb_genesis_1_1_sn_vn_np.json"]).toBeDefined();
    expect(v.cache.get("BSB", "Genesis 1:1")?.text).toBe("fresh");
  });

  it("keeps a file whose verse is set() in the instant between the final look and the removal", async () => {
    const files: Record<string, VFile> = { "bsb_genesis_1_1_sn_vn_np.json": f(300) };
    let cacheRef: VerseCache | null = null;
    const v = vault(files, {
      // The second stat of the file is the final look before removal.
      onStat: async (name, nth) => {
        if (name === "bsb_genesis_1_1_sn_vn_np.json" && nth === 2) await cacheRef!.set(verse("Genesis 1:1", "fresh"));
      },
    });
    cacheRef = v.cache;
    v.adapter.write.mockImplementation(async (p: string, data: string) => {
      v.files[p.split("/").pop()!] = { data, mtime: NOW - 300 * DAY };
    });
    expect(await v.cache.prune()).toBe(0);
    expect(v.adapter.remove).not.toHaveBeenCalled();
    expect(v.files["bsb_genesis_1_1_sn_vn_np.json"]).toBeDefined();
  });

  it("does not remove a file that was rewritten after it was planned", async () => {
    const files: Record<string, VFile> = { "a.json": f(300), "b.json": f(300) };
    const v = vault(files, {
      onRemove: async (name) => {
        // Removing a.json: meanwhile b.json is rewritten by another device.
        if (name === "a.json") files["b.json"] = { data: "{}", mtime: NOW };
      },
    });
    expect(await v.cache.prune()).toBe(1);
    expect(Object.keys(v.files)).toEqual(["b.json"]);
  });

  it("re-fetches a pruned verse the next time it is shown", async () => {
    const chapter = {
      translation: { licenseUrl: "https://example.test/license" },
      numberOfVerses: 31,
      chapter: { content: [{ type: "verse", number: 1, content: ["In the beginning"] }] },
    };
    vi.mocked(requestUrl).mockResolvedValue({ status: 200, json: chapter } as never);
    const { files, cache } = vault({ "bsb_genesis_1_1_sn_vn_np.json": { data: JSON.stringify(verse("Genesis 1:1", "stale")), mtime: NOW - 300 * DAY } });
    expect(await cache.prune()).toBe(1);
    expect(files["bsb_genesis_1_1_sn_vn_np.json"]).toBeUndefined();

    const api = new BibleApi(cache);
    const ref = { book: "Genesis", chapter: 1, startVerse: 1, endVerse: null, additionalVerses: [], raw: "Genesis 1:1" };
    const shown = await api.getPassage(ref as never, "BSB", "BSB", { showVerseNumbers: true, verseNewLine: false, paragraphBreaks: false });
    expect(requestUrl).toHaveBeenCalledTimes(1);
    expect(shown.text).toContain("In the beginning");
    // And it is saved again.
    expect(files["bsb_genesis_1_1_sn_vn_np.json"]).toBeDefined();
  });
});

describe("VerseCache.prune: deletion is scoped to the cache folder", () => {
  const OLD = NOW - 900 * DAY;

  it("only stats and removes direct .json children of its own cache folder", async () => {
    const { adapter, files, cache } = vault(
      { "old.json": f(300), "new.json": f(1) },
      {
        extraListed: [
          ".obsidian/plugins/other-plugin/cache/victim.json",
          `${DIR}/../data.json`,
          `${DIR}/../../../../../etc/passwd.json`,
          `${DIR}/sub/nested.json`,
          `${DIR}-evil/old.json`,
          `${DIR}/notes.txt`,
          `${DIR}/.hidden.json`,
          `${DIR}/..\\escape.json`,
          "/etc/cron.d/job.json",
          "Notes/My note.json",
          PLUGIN_DIR + "/data.json",
        ],
        folders: [`${DIR}/subfolder`, `${DIR}/old-looking-folder.json`],
      },
    );
    expect(await cache.prune()).toBe(1);
    expect(Object.keys(files)).toEqual(["new.json"]);
    for (const [path] of [...adapter.remove.mock.calls, ...adapter.stat.mock.calls]) {
      expect(path.startsWith(`${DIR}/`)).toBe(true);
      expect(path.slice(DIR.length + 1)).not.toMatch(/[\\/]/);
      expect(path.endsWith(".json")).toBe(true);
    }
    expect(adapter.remove.mock.calls).toEqual([[`${DIR}/old.json`]]);
    // A folder named like a file is never removed.
    expect(adapter.remove).not.toHaveBeenCalledWith(`${DIR}/old-looking-folder.json`);
  });

  it("does not remove an entry whose stat says it is not a plain file", async () => {
    const v = vault({ "dirlike.json": f(300), "old.json": f(300) });
    const adapter = v.adapter;
    const realStat = adapter.stat.getMockImplementation()!;
    adapter.stat.mockImplementation(async (p: string) =>
      p.endsWith("/dirlike.json") ? { type: "folder", ctime: OLD, mtime: OLD, size: 0 } : realStat(p),
    );
    expect(await v.cache.prune()).toBe(1);
    expect(adapter.remove).not.toHaveBeenCalledWith(`${DIR}/dirlike.json`);
  });

  it("does not remove an entry with no type or time from stat", async () => {
    const v = vault({ "weird.json": f(300), "old.json": f(300) });
    const realStat = v.adapter.stat.getMockImplementation()!;
    v.adapter.stat.mockImplementation(async (p: string) => (p.endsWith("/weird.json") ? ({} as never) : realStat(p)));
    expect(await v.cache.prune()).toBe(1);
    expect(v.adapter.remove).not.toHaveBeenCalledWith(`${DIR}/weird.json`);
  });

  it("refuses to run when the plugin folder is unknown or odd", async () => {
    for (const dir of [null, "", "/", "..", "../x", "x"]) {
      const { adapter, cache } = vault({ "old.json": f(300) }, {}, dir as never);
      expect(await cache.prune(), String(dir)).toBe(0);
      expect(adapter.list).not.toHaveBeenCalled();
      expect(adapter.stat).not.toHaveBeenCalled();
      expect(adapter.remove).not.toHaveBeenCalled();
    }
  });

  it("never removes anything when every time is unknown or in the future", async () => {
    const { adapter, cache } = vault({
      "zero.json": { data: "{}", mtime: 0 },
      "neg.json": { data: "{}", mtime: -5 },
      "nan.json": { data: "{}", mtime: Number.NaN },
      "future.json": { data: "{}", mtime: NOW + 500 * DAY },
    });
    expect(await cache.prune()).toBe(0);
    expect(adapter.remove).not.toHaveBeenCalled();
  });

  it("never removes anything when the clock is set far in the past", async () => {
    vi.setSystemTime(Date.UTC(1999, 0, 1));
    const { adapter, cache } = vault({ "old.json": f(300) });
    expect(await cache.prune()).toBe(0);
    expect(adapter.remove).not.toHaveBeenCalled();
  });
});

describe("VerseCache.prune: concurrency and lifecycle", () => {
  it("shares one sweep between overlapping calls", async () => {
    const { adapter, cache } = vault({ "old.json": f(300), "old2.json": f(300) });
    const [a, b] = await Promise.all([cache.prune(), cache.prune()]);
    expect(a).toBe(2);
    expect(b).toBe(2);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    expect(adapter.remove).toHaveBeenCalledTimes(2);
    // A later call is a fresh sweep.
    expect(await cache.prune()).toBe(0);
    expect(adapter.list).toHaveBeenCalledTimes(2);
  });

  it("clear waits for a sweep in progress, so it never trips over a vanished file", async () => {
    const { adapter, files, cache } = vault({ "a.json": f(300), "b.json": f(300), "c.json": f(1) });
    const removesSeenByEachListing: number[] = [];
    const realList = adapter.list.getMockImplementation()!;
    adapter.list.mockImplementation(async (p: string) => {
      removesSeenByEachListing.push(adapter.remove.mock.calls.length);
      return realList(p);
    });
    const pruning = cache.prune();
    await cache.clear();
    await pruning;
    // clear() listed the folder only after the sweep had finished removing.
    expect(removesSeenByEachListing).toEqual([0, 2]);
    expect(Object.keys(files)).toEqual([]);
  });

  it("stops removing once the cache is disposed (plugin unloaded)", async () => {
    const files: Record<string, VFile> = { "a.json": f(300), "b.json": f(300), "c.json": f(300) };
    let cacheRef: VerseCache | null = null;
    const v = vault(files, {
      onRemove: (name) => {
        if (name === "a.json") cacheRef!.dispose();
      },
    });
    cacheRef = v.cache;
    let statsAtDispose = -1;
    const realOnRemove = v.adapter.remove.getMockImplementation()!;
    v.adapter.remove.mockImplementation(async (p: string) => {
      statsAtDispose = v.adapter.stat.mock.calls.length;
      return realOnRemove(p);
    });
    expect(await v.cache.prune()).toBe(1);
    expect(Object.keys(v.files).sort()).toEqual(["b.json", "c.json"]);
    // Nothing more was even looked at after the dispose.
    expect(v.adapter.stat.mock.calls.length).toBe(statsAtDispose);
    // And a disposed cache sweeps nothing at all.
    const before = v.adapter.remove.mock.calls.length;
    expect(await v.cache.prune()).toBe(0);
    expect(v.adapter.remove.mock.calls.length).toBe(before);
  });

  it("calls the write hook after a successful set, and never lets it break the write", async () => {
    const { cache, files } = vault({});
    const hook = vi.fn(() => {
      throw new Error("hook bug");
    });
    cache.onWrite = hook;
    await expect(cache.set(verse("Genesis 1:1"))).resolves.toBeUndefined();
    expect(hook).toHaveBeenCalledTimes(1);
    expect(files["bsb_genesis_1_1_sn_vn_np.json"]).toBeDefined();
  });

  it("does not call the write hook when the write fails", async () => {
    const { adapter, cache } = vault({});
    adapter.write.mockRejectedValue(new Error("disk full"));
    const hook = vi.fn();
    cache.onWrite = hook;
    await expect(cache.set(verse("Genesis 1:1"))).rejects.toThrow("disk full");
    expect(hook).not.toHaveBeenCalled();
  });
});
