import { Plugin, normalizePath } from "obsidian";
import { CachedVerse } from "./types";
import { DEFAULT_PRUNE_POLICY, cacheFileName, isPluginCacheDir, keyOfFileName, planPrune, PruneFile } from "./cache-prune";

/** How many file times to ask the vault for at once while planning a sweep. */
const STAT_BATCH = 25;

/**
 * Manages a local JSON cache of fetched Bible verses.
 * Cache is stored in the plugin's data directory as individual JSON files
 * keyed by translation+reference.
 *
 * Nothing is read at startup. Each verse's file name is its key, so a verse is
 * read from disk only when something asks for it (lookup), and then kept in
 * memory for the session. Reading the whole folder up front used to cost
 * seconds of Obsidian's startup, since the folder grows with every verse and
 * format ever looked up.
 *
 * prune() trims the folder (see cache-prune.ts for the rule). It never runs by
 * itself: the plugin starts it, deferred, and never from onload().
 */
export class VerseCache {
  public plugin: Plugin;
  /** Verses read from disk or fetched this session. */
  private cache: Map<string, CachedVerse> = new Map();
  /** Disk reads in flight, so concurrent lookups share one read. */
  private reading: Map<string, Promise<CachedVerse | null>> = new Map();
  private cacheDir: string;
  /** The sweep in progress, so overlapping requests share one. */
  private pruning: Promise<number> | null = null;
  /** Set when the plugin unloads; a sweep stops removing and none starts. */
  private disposed = false;
  /** Called after a verse has been written to disk. Must not throw (a throw is swallowed). */
  onWrite: (() => void) | null = null;

  constructor(plugin: Plugin) {
    this.plugin = plugin;
    this.cacheDir = normalizePath(`${plugin.manifest.dir}/cache`);
  }

  /** Build a cache key from translation, reference, and formatting settings */
  private key(translation: string, reference: string, nl = false, vn = true, pb = false): string {
    const suffix = `${nl ? "nl" : "sn"}_${vn ? "vn" : "sv"}_${pb ? "pb" : "np"}`;
    return `${translation}_${reference}_${suffix}`.toLowerCase().replace(/\s+/g, "_").replace(/:/g, "_");
  }

  /**
   * Whether any verse has ever been cached, on disk or this session. One folder
   * listing, no file reads.
   */
  async hasEntries(): Promise<boolean> {
    if (this.cache.size > 0) return true;
    try {
      const adapter = this.plugin.app.vault.adapter;
      if (!(await adapter.exists(this.cacheDir))) return false;
      return (await adapter.list(this.cacheDir)).files.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * A cached verse, read from its own file on disk the first time it's asked
   * for this session. Null if it was never cached (or its file is unreadable),
   * in which case the caller downloads it.
   */
  async lookup(translation: string, reference: string, nl = false, vn = true, pb = false): Promise<CachedVerse | null> {
    const k = this.key(translation, reference, nl, vn, pb);
    const hit = this.cache.get(k);
    if (hit) return hit;

    let pending = this.reading.get(k);
    if (!pending) {
      pending = this.readEntry(k).finally(() => this.reading.delete(k));
      this.reading.set(k, pending);
    }
    const entry = await pending;
    // A fetch that finished while the file was being read is at least as new.
    const current = this.cache.get(k);
    if (current) return current;
    if (entry) this.cache.set(k, entry);
    return entry;
  }

  private async readEntry(k: string): Promise<CachedVerse | null> {
    const adapter = this.plugin.app.vault.adapter;
    const filePath = normalizePath(`${this.cacheDir}/${k}.json`);
    try {
      return JSON.parse(await adapter.read(filePath)) as CachedVerse;
    } catch {
      // Never cached, corrupted or unreadable: the caller re-fetches.
      return null;
    }
  }

  /**
   * Get a verse already in memory (read or fetched earlier this session), or
   * null. Doesn't touch the disk; callers that miss go on to an async path
   * that uses lookup().
   */
  get(translation: string, reference: string, nl = false, vn = true, pb = false): CachedVerse | null {
    return this.cache.get(this.key(translation, reference, nl, vn, pb)) ?? null;
  }

  /** Store a verse in the cache */
  async set(entry: CachedVerse, nl = false, vn = true, pb = false): Promise<void> {
    const k = this.key(entry.translation, entry.reference, nl, vn, pb);
    this.cache.set(k, entry);

    const adapter = this.plugin.app.vault.adapter;
    const exists = await adapter.exists(this.cacheDir);
    if (!exists) {
      await adapter.mkdir(this.cacheDir);
    }

    const filePath = normalizePath(`${this.cacheDir}/${k}.json`);
    await adapter.write(filePath, JSON.stringify(entry, null, 2));
    try {
      this.onWrite?.();
    } catch {
      // A hook must never fail a save.
    }
  }

  /** Check if a verse is in memory this session */
  has(translation: string, reference: string, nl = false, vn = true, pb = false): boolean {
    return this.cache.has(this.key(translation, reference, nl, vn, pb));
  }

  /** Stop any sweep in progress at its next step and refuse new ones. */
  dispose(): void {
    this.disposed = true;
  }

  /**
   * Remove saved verses that are old or beyond the file cap (the rule is in
   * cache-prune.ts). Returns how many files were removed.
   *
   * Reads no file: it lists the folder and asks for each file's time. Only
   * direct `.json` children of this plugin's own cache folder are ever stat-ed
   * or removed. A verse held in memory (read or fetched this session) or being
   * read is never removed; that is checked again right before each removal, as
   * is the file's time, so a verse saved while the sweep runs survives it. One
   * file that cannot be stat-ed or removed is skipped, not fatal. Overlapping
   * calls share one sweep (the first call's `maxRemovals` applies).
   * `maxRemovals` caps the files removed in this sweep, oldest first.
   */
  prune(maxRemovals = Infinity): Promise<number> {
    if (this.disposed) return Promise.resolve(0);
    if (!this.pruning) {
      this.pruning = this.sweep(maxRemovals)
        .catch(() => 0)
        .finally(() => {
          this.pruning = null;
        });
    }
    return this.pruning;
  }

  /** Whether a verse is in memory or on its way in, so its file is in use. */
  private inUse(name: string): boolean {
    const k = keyOfFileName(name);
    return this.cache.has(k) || this.reading.has(k);
  }

  private async sweep(maxRemovals: number): Promise<number> {
    if (!isPluginCacheDirOf(this.plugin, this.cacheDir)) return 0;
    const adapter = this.plugin.app.vault.adapter;

    let listed: string[];
    try {
      if (!(await adapter.exists(this.cacheDir))) return 0;
      listed = (await adapter.list(this.cacheDir)).files;
    } catch {
      return 0;
    }

    const names = new Map<string, string>(); // path -> file name
    for (const raw of listed) {
      const path = normalizePath(raw);
      const name = cacheFileName(this.cacheDir, path);
      if (name !== null) names.set(path, name);
    }

    const files: PruneFile[] = [];
    const paths = [...names.keys()];
    for (let i = 0; i < paths.length; i += STAT_BATCH) {
      if (this.disposed) return 0;
      const batch = paths.slice(i, i + STAT_BATCH);
      const stats = await Promise.all(batch.map((p) => this.fileTime(p)));
      batch.forEach((p, j) => {
        const mtime = stats[j];
        if (mtime !== null) files.push({ path: p, mtime });
      });
    }

    const protectedKeys = new Set<string>();
    for (const k of this.cache.keys()) protectedKeys.add(k);
    for (const k of this.reading.keys()) protectedKeys.add(k);
    // The plan is oldest first, so a cap keeps the oldest.
    const plan = planPrune(files, Date.now(), DEFAULT_PRUNE_POLICY, protectedKeys).slice(0, Math.max(0, maxRemovals));
    const planned = new Map(files.map((f) => [f.path, f.mtime]));

    let removed = 0;
    for (const path of plan) {
      if (this.disposed) break;
      // The plan is a little old. Look at the file again: if another device
      // rewrote it, or it vanished, leave it. Then, with nothing awaited in
      // between, check the verse is still not in use and remove.
      if ((await this.fileTime(path)) !== planned.get(path)) continue;
      if (this.disposed || this.inUse(names.get(path) ?? "")) continue;
      try {
        await adapter.remove(path);
        removed++;
      } catch {
        // Vanished or locked: leave it for the next sweep.
      }
    }
    return removed;
  }

  /** A plain file's last-written time, or null if it is missing, not a file, or unreadable. */
  private async fileTime(path: string): Promise<number | null> {
    try {
      const st = await this.plugin.app.vault.adapter.stat(path);
      if (!st || st.type !== "file" || typeof st.mtime !== "number") return null;
      return st.mtime;
    } catch {
      return null;
    }
  }

  /** Clear the entire cache */
  async clear(): Promise<void> {
    // Let a sweep and reads in flight finish first: a read would refill the
    // cache, and a sweep could remove a file this is about to remove.
    await this.pruning;
    await Promise.all(this.reading.values());
    const adapter = this.plugin.app.vault.adapter;
    const exists = await adapter.exists(this.cacheDir);
    if (exists) {
      const files = await adapter.list(this.cacheDir);
      for (const file of files.files) {
        await adapter.remove(file);
      }
    }
    this.cache.clear();
  }
}

function isPluginCacheDirOf(plugin: Plugin, cacheDir: string): boolean {
  return typeof plugin.manifest?.dir === "string" && isPluginCacheDir(cacheDir);
}
