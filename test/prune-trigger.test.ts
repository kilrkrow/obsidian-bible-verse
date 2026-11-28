// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * When pruning runs: never in onload(), once a day at most, deferred, cleared
 * on unload, and also on demand from a command and a settings button.
 */

const notices: string[] = [];
let savedData: unknown = null;
const saves: unknown[] = [];

vi.mock("obsidian", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  class Base {
    constructor(..._args: unknown[]) {}
  }
  class Plugin {
    app: unknown;
    manifest: unknown;
    commands: Record<string, { name?: string; callback?: () => unknown; editorCallback?: (editor: unknown) => unknown }> = {};
    constructor(app: unknown, manifest: unknown) {
      this.app = app;
      this.manifest = manifest;
    }
    async loadData(): Promise<unknown> {
      return savedData;
    }
    async saveData(data: unknown): Promise<void> {
      saves.push(JSON.parse(JSON.stringify(data)));
    }
    addCommand(c: { id: string }) {
      this.commands[c.id] = c;
      return c;
    }
    addSettingTab() {}
    registerMarkdownPostProcessor() {}
    registerMarkdownCodeBlockProcessor() {}
    registerEditorSuggest() {}
    registerEditorExtension() {}
    registerEvent() {}
  }
  class Notice {
    constructor(public message?: string) {
      notices.push(String(message));
    }
  }
  return {
    ...real,
    Plugin,
    Notice,
    Modal: Base,
    EditorSuggest: Base,
    MarkdownRenderChild: Base,
    Component: Base,
    MarkdownView: Base,
    TFile: Base,
    MarkdownRenderer: { render: async () => {} },
    setIcon: () => {},
    editorLivePreviewField: {},
    requestUrl: async () => {
      throw new Error("offline: no network in this test");
    },
  };
});

vi.mock("../src/whats-new-modal", () => ({ releaseNotesSince: () => [], WhatsNewModal: class {} }));

import BibleVersePlugin from "../src/main";
import { BibleVerseSettingTab, configurePruneSetting } from "../src/settings";
import { PRUNE_DEFER_MS, PRUNE_INTERVAL_MS, PRUNE_MAX_REMOVALS_AUTO } from "../src/cache-prune";
import type { CachedVerse } from "../src/types";

const PLUGIN_DIR = ".obsidian/plugins/bible-verse";
const CACHE_DIR = `${PLUGIN_DIR}/cache`;
const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 28, 12, 0, 0);

function verse(reference: string): CachedVerse {
  return { reference, translation: "BSB", bibleId: "BSB", text: "text", copyright: "", fetchedAt: 0 };
}

/** A cache folder in memory: `old*` files are a year old, the rest a day old. */
function fakeVault(names: string[]) {
  const files = new Map<string, number>();
  for (const n of names) files.set(n, START - (n.startsWith("old") ? 365 : 1) * DAY);
  const adapter = {
    exists: vi.fn(async () => true),
    mkdir: vi.fn(async () => {}),
    list: vi.fn(async () => ({ files: [...files.keys()].map((n) => `${CACHE_DIR}/${n}`), folders: [] })),
    stat: vi.fn(async (p: string) => {
      const mtime = files.get(p.split("/").pop()!);
      return mtime === undefined ? null : { type: "file", ctime: mtime, mtime, size: 1 };
    }),
    read: vi.fn(async () => "{}"),
    write: vi.fn(async () => {}),
    remove: vi.fn(async (p: string) => {
      files.delete(p.split("/").pop()!);
    }),
  };
  const app = {
    vault: { adapter, getAbstractFileByPath: () => null },
    workspace: { onLayoutReady: () => {}, iterateAllLeaves: () => {} },
  };
  const plugin = new BibleVersePlugin(app as never, { id: "bible-verse", dir: PLUGIN_DIR, version: "0.0.0" } as never);
  const touched = () =>
    adapter.exists.mock.calls.length +
    adapter.list.mock.calls.length +
    adapter.stat.mock.calls.length +
    adapter.read.mock.calls.length +
    adapter.write.mock.calls.length +
    adapter.remove.mock.calls.length +
    adapter.mkdir.mock.calls.length;
  return { adapter, plugin, files, touched };
}

type Cmds = Record<string, { name?: string; callback?: () => unknown }>;
const commands = (p: BibleVersePlugin) => (p as unknown as { commands: Cmds }).commands;

beforeAll(() => {
  (globalThis as unknown as { activeDocument: Document }).activeDocument = document;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  notices.length = 0;
  saves.length = 0;
  savedData = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("onload", () => {
  it("makes no exists, list, stat, read, remove, write or mkdir call, now or a day later", async () => {
    const { plugin, touched } = fakeVault(["old1.json", "old2.json", "new1.json"]);
    await plugin.onload();
    expect(touched()).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(touched()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    plugin.onunload();
  });
});

describe("automatic sweep", () => {
  it("starts from the first write, not earlier than 30 s later, and removes old files", async () => {
    const { adapter, plugin, files, touched } = fakeVault(["old1.json", "old2.json", "new1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Genesis 1:1"));
    const afterWrite = touched();

    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS - 1);
    expect(touched()).toBe(afterWrite);
    expect(adapter.list).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    expect([...files.keys()]).toEqual(["new1.json"]);
    // Quiet: no notice for the automatic sweep.
    expect(notices).toEqual([]);
    plugin.onunload();
  });

  it("records lastPruneAt in the saved data, next to the other settings", async () => {
    savedData = { defaultTranslation: "eng_bsb", showWhatsNew: false };
    const { plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Genesis 1:1"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(plugin.settings.lastPruneAt).toBe(START + PRUNE_DEFER_MS);
    const last = saves[saves.length - 1] as Record<string, unknown>;
    expect(last.lastPruneAt).toBe(START + PRUNE_DEFER_MS);
    expect(last.defaultTranslation).toBe("eng_bsb");
    expect(last.showWhatsNew).toBe(false);
    plugin.onunload();
  });

  it("does not start when the last sweep was under 24 hours ago", async () => {
    savedData = { lastPruneAt: START - (PRUNE_INTERVAL_MS - 60_000) };
    const { adapter, plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Genesis 1:1"));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(adapter.list).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    plugin.onunload();
  });

  it("starts once the last sweep is more than 24 hours old", async () => {
    savedData = { lastPruneAt: START - PRUNE_INTERVAL_MS - 1 };
    const { adapter, plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Genesis 1:1"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    plugin.onunload();
  });

  it("treats a lastPruneAt in the future (clock moved back) as stale", async () => {
    savedData = { lastPruneAt: START + 30 * DAY };
    const { adapter, plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Genesis 1:1"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    expect(plugin.settings.lastPruneAt).toBe(START + PRUNE_DEFER_MS);
    plugin.onunload();
  });

  it.each([["text"], [Number.NaN], [-5], [null], [{}]])("treats a damaged lastPruneAt (%j) as never", async (bad) => {
    savedData = { lastPruneAt: bad };
    const { plugin } = fakeVault([]);
    await plugin.onload();
    expect(plugin.settings.lastPruneAt).toBe(0);
    plugin.onunload();
  });

  it("many writes start one sweep", async () => {
    const { adapter, plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    for (let i = 1; i <= 5; i++) await plugin.cache.set(verse(`Psalm ${i}`));
    await vi.advanceTimersByTimeAsync(10 * PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    plugin.onunload();
  });

  it("runs at most once a day: not again after a sweep, again after 24 hours", async () => {
    const { adapter, plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Psalm 1"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(DAY - 2 * PRUNE_DEFER_MS);
    await plugin.cache.set(verse("Psalm 2"));
    await vi.advanceTimersByTimeAsync(5 * PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2 * PRUNE_DEFER_MS);
    await plugin.cache.set(verse("Psalm 3"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(2);
    plugin.onunload();
  });

  it("unloading the plugin clears the pending timer", async () => {
    const { adapter, plugin, touched } = fakeVault(["old1.json"]);
    await plugin.onload();
    await plugin.cache.set(verse("Psalm 1"));
    expect(vi.getTimerCount()).toBe(1);
    const before = touched();
    plugin.onunload();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(DAY);
    expect(touched()).toBe(before);
    expect(adapter.list).not.toHaveBeenCalled();
  });

  it("a write after unload schedules nothing", async () => {
    const { plugin } = fakeVault(["old1.json"]);
    await plugin.onload();
    plugin.onunload();
    await plugin.cache.set(verse("Psalm 1"));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a failing sweep is swallowed and is not retried for a day", async () => {
    const { adapter, plugin } = fakeVault(["old1.json"]);
    adapter.list.mockRejectedValue(new Error("EACCES"));
    await plugin.onload();
    await plugin.cache.set(verse("Psalm 1"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    await plugin.cache.set(verse("Psalm 2"));
    await vi.advanceTimersByTimeAsync(10 * PRUNE_DEFER_MS);
    expect(adapter.list).toHaveBeenCalledTimes(1);
    plugin.onunload();
  });
});

describe("removal cap", () => {
  const many = () => Array.from({ length: 1200 }, (_, i) => `old${i}.json`);

  it("an automatic sweep removes at most 500 files", async () => {
    const { plugin, files } = fakeVault(many());
    await plugin.onload();
    await plugin.cache.set(verse("Psalm 1"));
    await vi.advanceTimersByTimeAsync(PRUNE_DEFER_MS);
    expect(files.size).toBe(1200 - PRUNE_MAX_REMOVALS_AUTO);
    // Quiet, and recorded: the rest waits for the next day's sweep.
    expect(notices).toEqual([]);
    expect(plugin.settings.lastPruneAt).toBe(START + PRUNE_DEFER_MS);
    plugin.onunload();
  });

  it("the manual command is not capped", async () => {
    const { plugin, files } = fakeVault(many());
    await plugin.onload();
    await commands(plugin)["prune-cache"].callback!();
    expect(files.size).toBe(0);
    expect(notices).toEqual(["Pruned 1200 saved verses."]);
    plugin.onunload();
  });
});

describe("Prune verse cache now", () => {
  it("is a command, runs the same sweep, and reports how many files it removed", async () => {
    const { plugin, files, adapter } = fakeVault(["old1.json", "old2.json", "new1.json"]);
    await plugin.onload();
    const cmd = commands(plugin)["prune-cache"];
    expect(cmd.name).toBe("Prune verse cache now");
    await cmd.callback!();
    expect([...files.keys()]).toEqual(["new1.json"]);
    expect(notices).toEqual(["Pruned 2 saved verses."]);
    expect(adapter.read).not.toHaveBeenCalled();
    // Recorded like an automatic sweep, so the automatic one does not repeat today.
    expect(plugin.settings.lastPruneAt).toBe(START);
    expect((saves[saves.length - 1] as Record<string, unknown>).lastPruneAt).toBe(START);
    plugin.onunload();
  });

  it("says so when there was nothing to remove, and uses the singular for one", async () => {
    const { plugin, files } = fakeVault(["new1.json"]);
    await plugin.onload();
    await commands(plugin)["prune-cache"].callback!();
    expect(notices).toEqual(["Nothing to prune."]);
    files.set("old1.json", START - 400 * DAY);
    await commands(plugin)["prune-cache"].callback!();
    expect(notices[1]).toBe("Pruned 1 saved verse.");
    plugin.onunload();
  });

  it("keeps clear-cache as it was", async () => {
    const { plugin, files } = fakeVault(["old1.json", "new1.json"]);
    await plugin.onload();
    await commands(plugin)["clear-cache"].callback!();
    expect(files.size).toBe(0);
    expect(notices).toEqual(["Bible verse cache cleared."]);
    plugin.onunload();
  });
});

describe("settings row", () => {
  beforeAll(() => {
    const g = globalThis as unknown as Record<string, unknown>;
    g.createFragment = () => document.createDocumentFragment();
    g.createEl = (tag: string, o?: { text?: string }) => {
      const el = document.createElement(tag);
      if (o?.text) el.textContent = o.text;
      return el;
    };
    (DocumentFragment.prototype as unknown as Record<string, unknown>).appendText = function (this: DocumentFragment, t: string) {
      this.append(t);
    };
  });

  function definitions() {
    const tab = new BibleVerseSettingTab({} as never, { manifest: { name: "Bible Verse", version: "0.0.0" }, settings: {} } as never);
    return tab.getSettingDefinitions() as unknown as Array<Record<string, unknown>>;
  }

  it("is in the declarative settings, states the rule, and is plain ASCII", () => {
    const row = definitions().find((d) => d.name === "Prune verse cache");
    expect(row).toBeDefined();
    const desc = String(row!.desc);
    expect(desc).toContain("90 days");
    expect(desc).toContain("2000");
    expect(desc).toMatch(/^[\x20-\x7e]+$/);
    expect(typeof row!.render).toBe("function");
  });

  it("has a button that runs the plugin's prune and shows the Notice from it", async () => {
    const run = vi.fn(async () => 3);
    let label = "";
    let click: () => unknown = () => {};
    const setting = {
      setName: vi.fn(() => setting),
      setDesc: vi.fn(() => setting),
      addButton: vi.fn((cb: (b: unknown) => void) => {
        const btn = {
          setButtonText: (t: string) => ((label = t), btn),
          onClick: (f: () => unknown) => ((click = f), btn),
        };
        cb(btn);
        return setting;
      }),
    };
    configurePruneSetting(setting as never, run);
    expect(label).toBe("Prune verse cache now");
    expect(label).toMatch(/^[\x20-\x7e]+$/);
    await click();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
