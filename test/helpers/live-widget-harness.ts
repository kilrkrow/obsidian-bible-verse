import { EditorState, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history } from "@codemirror/commands";
import type { BibleReference, CachedVerse } from "../../src/types";

/**
 * Shared harness for tests that drive the real Live Preview view plugin through
 * a real CodeMirror EditorView in jsdom. Each test file still declares its own
 * `vi.mock("obsidian", ...)`, since mocks are per file; this module holds the
 * rest: DOM helpers Obsidian adds to elements, a plugin stand-in, and mounting.
 */

export const notices: string[] = [];
export const livePreview = StateField.define<boolean>({ create: () => true, update: (v) => v });

/** Install the element helpers Obsidian adds (createEl, addClass, ...). */
export function installDomShims(): void {
  type Opts = { cls?: string; text?: string; attr?: Record<string, string>; href?: string };
  function make(this: Node | null, tag: string, o?: Opts): HTMLElement {
    const el = document.createElement(tag);
    if (o?.cls) el.className = o.cls;
    if (o?.text !== undefined) el.textContent = o.text;
    if (o?.href) el.setAttribute("href", o.href);
    for (const [k, v] of Object.entries(o?.attr ?? {})) el.setAttribute(k, v);
    this?.appendChild(el);
    return el;
  }
  const N = Node.prototype as unknown as Record<string, unknown>;
  N.createEl = function (this: Node, tag: string, o?: Opts) { return make.call(this, tag, o); };
  N.createDiv = function (this: Node, o?: Opts) { return make.call(this, "div", o); };
  N.createSpan = function (this: Node, o?: Opts) { return make.call(this, "span", o); };
  const P = HTMLElement.prototype as unknown as Record<string, unknown>;
  P.empty = function (this: HTMLElement) { this.replaceChildren(); };
  P.addClass = function (this: HTMLElement, c: string) { this.classList.add(c); };
  P.removeClass = function (this: HTMLElement, c: string) { this.classList.remove(c); };
  P.toggleClass = function (this: HTMLElement, c: string, on: boolean) { this.classList.toggle(c, on); };
  P.setAttr = function (this: HTMLElement, k: string, v: string) { this.setAttribute(k, v); };
  const g = globalThis as unknown as Record<string, unknown>;
  g.createSpan = (o?: Opts) => make.call(null, "span", o);
  g.createDiv = (o?: Opts) => make.call(null, "div", o);
  g.createEl = (tag: string, o?: Opts) => make.call(null, tag, o);
  g.activeDocument = document;
  if (!window.requestAnimationFrame) {
    window.requestAnimationFrame = (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0);
  }
}

export const settings = {
  verseNewLine: false,
  showVerseNumbers: false,
  paragraphBreaks: false,
  displayStyle: "callout",
  defaultTranslation: "eng_kjv",
  preferredWebsite: "biblegateway",
  showAttribution: false,
  nativeCalloutType: "quote",
  bakeInline: false,
};

export function ref(start: number, end: number | null = null): BibleReference {
  return { book: "John", chapter: 3, startVerse: start, endVerse: end, additionalVerses: [], raw: "" };
}

export function verseFor(r: BibleReference, translation = "KJV"): CachedVerse {
  const reference = `John 3:${r.startVerse}${r.endVerse ? `-${r.endVerse}` : ""}`;
  return {
    reference,
    translation,
    bibleId: translation === "KJV" ? "eng_kjv" : translation.toLowerCase(),
    text: `text of ${reference} (${translation})`,
    copyright: "",
    fetchedAt: 0,
    numberOfVerses: 36,
  };
}

export interface FakePluginOptions {
  /** Translation names (as written in a token) that only link out. */
  linkOnly?: string[];
  /** What `strongsUnavailable` answers; a string makes the Strong's button refuse. */
  strongsReason?: string | null;
}

/** A plugin stand-in with a seedable verse cache and recorded provider calls. */
export function fakePlugin(opts: FakePluginOptions = {}) {
  const memo = new Map<string, CachedVerse>();
  const fetched: string[] = [];
  const linkOnly = new Set(opts.linkOnly ?? []);
  const plugin = {
    settings,
    app: {},
    cache: {
      get: (abbr: string, label: string, _nl: boolean, vn: boolean) => memo.get(`${abbr}|${label}|${vn}`) ?? null,
    },
    isTranslationLinkOnly: (t: string) => linkOnly.has(t),
    resolveTranslationIdPublic: (t: string) => t,
    getTranslationAbbrPublic: (id: string) => (id === "eng_kjv" ? "KJV" : id.toUpperCase()),
    generateLinkPublic: () => "https://example.org/passage",
    findTranslation: () => undefined,
    strongsBlocker: () => "not here",
    strongsUnavailable: async () => opts.strongsReason ?? null,
    fetchFromProvider: async (r: BibleReference) => {
      fetched.push(`John 3:${r.startVerse}${r.endVerse ? `-${r.endVerse}` : ""}`);
      return verseFor(r);
    },
    loadComparisonVerses: async (r: BibleReference, translations: string[]) =>
      translations.map((t) => verseFor(r, t.toUpperCase())),
  };
  const seed = (r: BibleReference, abbr = "KJV") => {
    const v = verseFor(r, abbr);
    memo.set(`${abbr}|${v.reference}|false`, v);
  };
  return { plugin, seed, fetched };
}

export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

export async function mount(
  doc: string,
  plugin: unknown,
  buildViewPlugin: (p: never) => unknown,
  selectionAt: number = doc.length
) {
  const changes: string[] = [];
  const view = new EditorView({
    state: EditorState.create({
      doc,
      // Cursor away from the token so the decoration renders.
      selection: { anchor: selectionAt },
      extensions: [
        livePreview,
        history(),
        buildViewPlugin(plugin as never) as never,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changes.push(u.state.doc.toString());
        }),
      ],
    }),
    parent: document.body,
  });
  await settle();
  return { view, changes };
}

export function button(view: EditorView, selector: string): HTMLButtonElement {
  const btn = view.contentDOM.querySelector<HTMLButtonElement>(selector);
  if (!btn) throw new Error(`no ${selector} in the rendered widget`);
  return btn;
}

export function zone(view: EditorView): HTMLElement {
  const z = view.contentDOM.querySelector<HTMLElement>(".bible-verse-shift-zone");
  if (!z) throw new Error("no control strip in the rendered widget");
  return z;
}

export const sel = {
  plus: ".bible-verse-shift-btn[data-delta='1']",
  minus: ".bible-verse-shift-btn[data-delta='-1']",
  numbers: ".bible-verse-toggle-btn[data-flag='showVerseNumbers']",
  strongs: ".bible-verse-strongs-btn",
  bake: ".bible-verse-bake-btn",
};

