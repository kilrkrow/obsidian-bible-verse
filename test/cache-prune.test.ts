import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRUNE_POLICY,
  PRUNE_DEFER_MS,
  PRUNE_INTERVAL_MS,
  PRUNE_MAX_AGE_MS,
  PRUNE_MAX_FILES,
  cacheFileName,
  planPrune,
  type PruneFile,
} from "../src/cache-prune";

const DIR = ".obsidian/plugins/bible-verse/cache";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const none = new Set<string>();

const file = (name: string, ageDays: number): PruneFile => ({ path: `${DIR}/${name}`, mtime: NOW - ageDays * DAY });

describe("prune constants", () => {
  it("are the documented numbers, in one place", () => {
    expect(PRUNE_MAX_AGE_MS).toBe(90 * DAY);
    expect(PRUNE_MAX_FILES).toBe(2000);
    expect(PRUNE_INTERVAL_MS).toBe(DAY);
    expect(PRUNE_DEFER_MS).toBe(30_000);
    expect(DEFAULT_PRUNE_POLICY).toEqual({ maxAgeMs: 90 * DAY, maxFiles: 2000 });
  });
});

describe("planPrune: age", () => {
  it("plans nothing for an empty folder", () => {
    expect(planPrune([], NOW, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
  });

  it("removes files older than 90 days and keeps the rest, oldest first", () => {
    const plan = planPrune(
      [file("a.json", 91), file("b.json", 89), file("c.json", 400), file("d.json", 90), file("e.json", 0)],
      NOW,
      DEFAULT_PRUNE_POLICY,
      none,
    );
    expect(plan).toEqual([`${DIR}/c.json`, `${DIR}/a.json`]);
  });

  it("treats intermediate nudge steps and unused format variants like any other file", () => {
    const old = [
      "bsb_john_3_16_sn_vn_np.json",
      "bsb_john_3_16-17_sn_vn_np.json",
      "bsb_john_3_16-18_sn_vn_np.json",
      "bsb_john_3_16_nl_sv_pb.json",
      "kjv_john_3_16-eoc_nl_vn_np.json",
    ].map((n) => file(n, 120));
    const fresh = file("bsb_john_3_16-19_sn_vn_np.json", 1);
    const plan = planPrune([...old, fresh], NOW, DEFAULT_PRUNE_POLICY, none);
    expect(plan.sort()).toEqual(old.map((f) => f.path).sort());
  });
});

describe("planPrune: file cap", () => {
  it("removes the oldest files beyond the cap, even when none is old", () => {
    const files: PruneFile[] = [];
    for (let i = 0; i < 2005; i++) files.push({ path: `${DIR}/v${i}.json`, mtime: NOW - (i + 1) * 1000 });
    const plan = planPrune(files, NOW, DEFAULT_PRUNE_POLICY, none);
    expect(plan).toHaveLength(5);
    // Highest i = oldest.
    expect(plan).toEqual([2004, 2003, 2002, 2001, 2000].map((i) => `${DIR}/v${i}.json`));
  });

  it("keeps a folder at exactly the cap", () => {
    const files: PruneFile[] = [];
    for (let i = 0; i < 2000; i++) files.push({ path: `${DIR}/v${i}.json`, mtime: NOW - i * 1000 });
    expect(planPrune(files, NOW, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
  });

  it("counts files already removed for age before applying the cap", () => {
    const files: PruneFile[] = [];
    for (let i = 0; i < 2003; i++) files.push({ path: `${DIR}/v${i}.json`, mtime: NOW - i * 1000 });
    // Three are old: removing them already brings the folder to the cap.
    files[0] = file("old0.json", 200);
    files[1] = file("old1.json", 200);
    files[2] = file("old2.json", 200);
    const plan = planPrune(files, NOW, DEFAULT_PRUNE_POLICY, none);
    expect(plan.sort()).toEqual([`${DIR}/old0.json`, `${DIR}/old1.json`, `${DIR}/old2.json`]);
  });

  it("breaks ties by path, so the plan is deterministic", () => {
    const files = ["c", "a", "b"].map((n) => ({ path: `${DIR}/${n}.json`, mtime: NOW - DAY }));
    const policy = { maxAgeMs: 90 * DAY, maxFiles: 1 };
    expect(planPrune(files, NOW, policy, none)).toEqual([`${DIR}/a.json`, `${DIR}/b.json`]);
    expect(planPrune([...files].reverse(), NOW, policy, none)).toEqual([`${DIR}/a.json`, `${DIR}/b.json`]);
  });

  it("plans 10,000 files in well under 200 ms", () => {
    const files: PruneFile[] = [];
    for (let i = 0; i < 10_000; i++) files.push({ path: `${DIR}/v${i}.json`, mtime: NOW - (i % 400) * DAY });
    const start = performance.now();
    const plan = planPrune(files, NOW, DEFAULT_PRUNE_POLICY, new Set(["v1", "v2"]));
    expect(performance.now() - start).toBeLessThan(200);
    expect(plan).toHaveLength(8000);
  });
});

describe("planPrune: protection", () => {
  it("keeps a protected old file and removes an unprotected one of the same age", () => {
    const plan = planPrune(
      [file("bsb_john_3_16_sn_vn_np.json", 200), file("bsb_john_3_17_sn_vn_np.json", 200)],
      NOW,
      DEFAULT_PRUNE_POLICY,
      new Set(["bsb_john_3_16_sn_vn_np"]),
    );
    expect(plan).toEqual([`${DIR}/bsb_john_3_17_sn_vn_np.json`]);
  });

  it("matches protected keys case-insensitively", () => {
    const plan = planPrune([file("BSB_John_3_16_sn_vn_np.json", 200)], NOW, DEFAULT_PRUNE_POLICY, new Set(["bsb_john_3_16_sn_vn_np"]));
    expect(plan).toEqual([]);
  });

  it("counts protected files toward the cap but never removes them", () => {
    const files = [file("p1.json", 1), file("p2.json", 2), file("u1.json", 3), file("u2.json", 4)];
    const policy = { maxAgeMs: 90 * DAY, maxFiles: 2 };
    // Cap 2, four files, two protected: the two unprotected ones go.
    expect(planPrune(files, NOW, policy, new Set(["p1", "p2"])).sort()).toEqual([`${DIR}/u1.json`, `${DIR}/u2.json`]);
    // Everything protected: nothing can go even though the folder is over the cap.
    expect(planPrune(files, NOW, policy, new Set(["p1", "p2", "u1", "u2"]))).toEqual([]);
  });
});

describe("planPrune: bad clocks and bad times", () => {
  it("never removes a file whose time is in the future (clock skew)", () => {
    const future: PruneFile = { path: `${DIR}/future.json`, mtime: NOW + 400 * DAY };
    expect(planPrune([future], NOW, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
  });

  it("plans nothing when the clock is set to the past", () => {
    const files = [file("a.json", 500), file("b.json", 1)];
    expect(planPrune(files, Date.UTC(2001, 0, 1), DEFAULT_PRUNE_POLICY, none)).toEqual([]);
    expect(planPrune(files, 0, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
    expect(planPrune(files, -5, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
    expect(planPrune(files, Number.NaN, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
  });

  it("plans nothing under an implausible clock even when the files look older still", () => {
    const files = [{ path: `${DIR}/a.json`, mtime: Date.UTC(2000, 0, 1) }];
    expect(planPrune(files, Date.UTC(2001, 0, 1), DEFAULT_PRUNE_POLICY, none)).toEqual([]);
    expect(planPrune(files, Date.UTC(2026, 0, 1), DEFAULT_PRUNE_POLICY, none)).toEqual([`${DIR}/a.json`]);
  });

  it("never removes a file with a zero, negative or non-finite time", () => {
    const bad = [0, -1, -86_400_000, Number.NaN, Infinity, -Infinity].map((mtime, i) => ({ path: `${DIR}/bad${i}.json`, mtime }));
    expect(planPrune(bad, NOW, DEFAULT_PRUNE_POLICY, none)).toEqual([]);
    // Even over the cap, files with an unknown age are not guessed at.
    expect(planPrune(bad, NOW, { maxAgeMs: 90 * DAY, maxFiles: 1 }, none)).toEqual([]);
  });

  it("ignores duplicates of a path", () => {
    const f = file("a.json", 200);
    expect(planPrune([f, f, { ...f }], NOW, DEFAULT_PRUNE_POLICY, none)).toEqual([f.path]);
  });

  it("only ever plans .json files", () => {
    const plan = planPrune(
      [{ path: `${DIR}/notes.txt`, mtime: NOW - 500 * DAY }, file("a.json", 500)],
      NOW,
      DEFAULT_PRUNE_POLICY,
      none,
    );
    expect(plan).toEqual([`${DIR}/a.json`]);
  });
});

describe("cacheFileName: strictly the cache folder's own .json files", () => {
  it("accepts a direct child .json file", () => {
    expect(cacheFileName(DIR, `${DIR}/bsb_john_3_16_sn_vn_np.json`)).toBe("bsb_john_3_16_sn_vn_np.json");
  });

  it("accepts unusual characters that are legal in a file name", () => {
    expect(cacheFileName(DIR, `${DIR}/kjv_song_of_solomon_2_1_sn_vn_np.json`)).not.toBeNull();
    expect(cacheFileName(DIR, `${DIR}/x y (1) \u00e9.json`)).toBe("x y (1) \u00e9.json");
  });

  it.each([
    ["a file outside the folder", ".obsidian/plugins/other/cache/a.json"],
    ["a parent-folder escape", `${DIR}/../a.json`],
    ["a deeper escape", `${DIR}/../../../../a.json`],
    ["a nested folder", `${DIR}/sub/a.json`],
    ["a sibling with the same prefix", `${DIR}-evil/a.json`],
    ["the folder itself", DIR],
    ["a non-json file", `${DIR}/notes.txt`],
    ["a hidden file", `${DIR}/.hidden.json`],
    ["a bare extension", `${DIR}/.json`],
    ["a name with two dots in a row", `${DIR}/a..b.json`],
    ["a backslash path", `${DIR}/..\\a.json`],
    ["an absolute path", "/etc/passwd.json"],
    ["a null byte", `${DIR}/a\0.json`],
    ["an empty path", ""],
  ])("rejects %s", (_label, path) => {
    expect(cacheFileName(DIR, path)).toBeNull();
  });

  it("rejects everything when the folder is not a plain plugin cache folder", () => {
    expect(cacheFileName("", "a.json")).toBeNull();
    expect(cacheFileName("/", "/a.json")).toBeNull();
    expect(cacheFileName("cache", "cache/a.json")).toBeNull();
    expect(cacheFileName("../cache", "../cache/a.json")).toBeNull();
    expect(cacheFileName("undefined/cache", "undefined/cache/a.json")).toBeNull();
    expect(cacheFileName(".obsidian/plugins/x/not-cache", ".obsidian/plugins/x/not-cache/a.json")).toBeNull();
  });
});
