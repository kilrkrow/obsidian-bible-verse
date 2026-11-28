// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

import { closeStrongsPopover, decorateStrongs, StrongsLayer } from "../src/strongs-dom";
import type { StrongsLinkTarget } from "../src/types";
import { LexiconEntry, LexiconSense, StrongsWord, WordDisplayState } from "../src/strongs";

/**
 * Tap-outside and Escape dismissal for the Strong's popover (#86). Existing
 * hover tests live in strongs-popover.test.ts and are left unmodified.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const lexicon = (n: string) =>
  (JSON.parse(readFileSync(join(HERE, "fixtures", "data", "lexicon", `${n}.json`), "utf8")) as { entry: LexiconEntry })
    .entry;

beforeAll(() => {
  type Opts = { cls?: string; text?: string; attr?: Record<string, string>; href?: string };
  const P = HTMLElement.prototype as unknown as Record<string, unknown>;
  function make(this: Node | null, tag: string, o?: Opts): HTMLElement {
    const owner = this && "ownerDocument" in this && this.ownerDocument ? this.ownerDocument : document;
    const el = owner.createElement(tag);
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
  P.empty = function (this: HTMLElement) { this.replaceChildren(); };
  P.setText = function (this: HTMLElement, t: string) { this.textContent = t; };
  P.appendText = function (this: HTMLElement, t: string) { this.append(t); };
  P.addClass = function (this: HTMLElement, c: string) { this.classList.add(c); };
  P.toggleClass = function (this: HTMLElement, c: string, on: boolean) { this.classList.toggle(c, on); };
  P.setAttr = function (this: HTMLElement, k: string, v: string) { this.setAttribute(k, v); };
  P.setCssProps = function (this: HTMLElement, props: Record<string, string>) {
    for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
  };
  (globalThis as unknown as { createDiv: (o?: Opts) => HTMLElement }).createDiv = (o) => make.call(null, "div", o);
  Object.defineProperty(Document.prototype, "win", {
    configurable: true,
    get(this: Document) { return this.defaultView; },
  });
  (globalThis as unknown as { createFragment: () => DocumentFragment }).createFragment = () =>
    document.createDocumentFragment();
});

type ObsidianElOpts = { cls?: string; text?: string; attr?: Record<string, string>; href?: string };

/** Patch one window's prototypes, so a second JSDOM (a pop-out) has Obsidian's helpers. */
function installObsidianHelpers(win: Window & typeof globalThis): void {
  type Opts = ObsidianElOpts;
  const P = win.HTMLElement.prototype as unknown as Record<string, unknown>;
  function make(this: Node | null, tag: string, o?: Opts): HTMLElement {
    const owner = this && "ownerDocument" in this && this.ownerDocument ? this.ownerDocument : win.document;
    const el = owner.createElement(tag);
    if (o?.cls) el.className = o.cls;
    if (o?.text !== undefined) el.textContent = o.text;
    if (o?.href) el.setAttribute("href", o.href);
    for (const [k, v] of Object.entries(o?.attr ?? {})) el.setAttribute(k, v);
    this?.appendChild(el);
    return el;
  }
  const N = win.Node.prototype as unknown as Record<string, unknown>;
  N.createEl = function (this: Node, tag: string, o?: Opts) { return make.call(this, tag, o); };
  N.createDiv = function (this: Node, o?: Opts) { return make.call(this, "div", o); };
  N.createSpan = function (this: Node, o?: Opts) { return make.call(this, "span", o); };
  P.empty = function (this: HTMLElement) { this.replaceChildren(); };
  P.setText = function (this: HTMLElement, t: string) { this.textContent = t; };
  P.appendText = function (this: HTMLElement, t: string) { this.append(t); };
  P.addClass = function (this: HTMLElement, c: string) { this.classList.add(c); };
  P.toggleClass = function (this: HTMLElement, c: string, on: boolean) { this.classList.toggle(c, on); };
  P.setAttr = function (this: HTMLElement, k: string, v: string) { this.setAttribute(k, v); };
  P.setCssProps = function (this: HTMLElement, props: Record<string, string>) {
    for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
  };
  (win as unknown as { createDiv: (o?: Opts) => HTMLElement }).createDiv = (o) => make.call(null, "div", o);
  Object.defineProperty(win.Document.prototype, "win", {
    configurable: true,
    get(this: Document) { return this.defaultView; },
  });
  (win as unknown as { createFragment: () => DocumentFragment }).createFragment = () =>
    win.document.createDocumentFragment();
}

afterEach(() => {

  closeStrongsPopover();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const marked = (i: number, text: string) => "\uE000" + String.fromCharCode(0xe100 + i) + text + "\uE001";
const settle = () => new Promise((r) => setTimeout(r, 30));

function verseIn(doc: Document, number: string, english: string) {
  const word: StrongsWord = { key: "3.0.15", verse: 3, english, number };
  const calls = { setWords: [] as WordDisplayState[], insert: [] as (string | null)[] };
  const layer: StrongsLayer = {
    words: [word],
    state: { transliterate: [], meanings: {} },
    transliterations: new Map(),
    meaningTexts: new Map(),
    wordPicks: () => false,
    linkTarget: () => "STEPBible" as StrongsLinkTarget,
    translation: "KJV",
    lookup: async () => lexicon(number),
    writer: {
      setWords: (s) => calls.setWords.push(s),
      insertLineBelow: (_w: StrongsWord, _s: LexiconSense | null, label: string | null) => calls.insert.push(label),
    },
  };
  const root = doc.createElement("div");
  root.className = "bible-verse";
  root.innerHTML = `<span class="bible-verse-ref">James 1:3 (KJV)</span><div class="body">the ${marked(0, english)} of your faith</div>`;
  doc.body.appendChild(root);
  decorateStrongs(root.querySelector<HTMLElement>(".body")!, layer);
  const span = root.querySelector<HTMLElement>(".bible-verse-strongs-word")!;
  return { word, layer, calls, root, span, doc };
}

const verse = (number: string, english: string) => verseIn(document, number, english);

async function hover(span: HTMLElement): Promise<HTMLElement> {
  const doc = span.ownerDocument;
  span.dispatchEvent(new Event("mouseenter"));
  await new Promise((r) => setTimeout(r, 200));
  await settle();
  return doc.querySelector<HTMLElement>(".bible-verse-strongs-popover")!;
}

const rows = (pop: HTMLElement) => Array.from(pop.querySelectorAll<HTMLElement>(".bible-verse-strongs-meaning"));

function pointerDown(target: EventTarget, doc: Document = document): PointerEvent {
  const Ctor = (doc.defaultView?.PointerEvent ?? PointerEvent) as typeof PointerEvent;
  const ev = new Ctor("pointerdown", { bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
}

function documentListenerCalls(spy: { mock: { calls: unknown[][] } }, type: string) {
  return spy.mock.calls.filter((c) => c[0] === type);
}

describe("popover dismiss — tap outside and Escape", () => {
  it("a pointerdown outside the popover and its anchor closes it, without swallowing the event", async () => {
    const { span } = verse("G1383", "trying");
    const pop = await hover(span);
    expect(pop).toBeTruthy();
    expect(pop.isConnected).toBe(true);

    const outside = document.createElement("p");
    outside.textContent = "note text";
    document.body.appendChild(outside);

    let reachedBody = false;
    const onBody = () => { reachedBody = true; };
    document.body.addEventListener("pointerdown", onBody);

    const ev = pointerDown(outside);
    document.body.removeEventListener("pointerdown", onBody);

    expect(ev.defaultPrevented).toBe(false);
    expect(reachedBody).toBe(true);
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeNull();
    expect(pop.isConnected).toBe(false);
  });

  it("a pointerdown inside the popover does not close it", async () => {
    const { span } = verse("G1383", "trying");
    const pop = await hover(span);
    const row = rows(pop)[0];
    pointerDown(row);
    await settle();
    expect(document.querySelector(".bible-verse-strongs-popover")).toBe(pop);
    expect(pop.isConnected).toBe(true);
  });

  it("a pointerdown on the anchor word does not close it", async () => {
    const { span } = verse("G1383", "trying");
    const pop = await hover(span);
    pointerDown(span);
    await settle();
    expect(document.querySelector(".bible-verse-strongs-popover")).toBe(pop);
    expect(pop.isConnected).toBe(true);

    const text = span.firstChild;
    if (text) {
      pointerDown(text);
      await settle();
      expect(document.querySelector(".bible-verse-strongs-popover")).toBe(pop);
    }
  });

  it("Escape closes the popover", async () => {
    const { span } = verse("G1383", "trying");
    const pop = await hover(span);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeNull();
    expect(pop.isConnected).toBe(false);
  });

  it("after a meaning is picked, a pointerdown outside still closes it, and so does Escape on a fresh open", async () => {
    const { span } = verse("G1383", "trying");
    let pop = await hover(span);
    rows(pop)[0].click();
    await settle();
    pop = document.querySelector<HTMLElement>(".bible-verse-strongs-popover")!;
    expect(pop).toBeTruthy();
    expect(span.textContent).toBe("testing");

    const outside = document.createElement("p");
    document.body.appendChild(outside);
    pointerDown(outside);
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeNull();

    pop = await hover(span);
    rows(pop)[0].click();
    await settle();
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeNull();
  });

  it("listeners are attached when the element is created and removed in close(); refresh does not double-register; a new popover dismisses", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");

    const { span } = verse("G1383", "trying");
    const pop = await hover(span);

    const addedPointer = documentListenerCalls(add, "pointerdown");
    const addedKey = documentListenerCalls(add, "keydown");
    expect(addedPointer).toHaveLength(1);
    expect(addedPointer[0][2]).toBe(true);
    expect(addedKey).toHaveLength(1);
    const pointerHandler = addedPointer[0][1];
    const keyHandler = addedKey[0][1];

    // refresh() calls show() again for the same element after a pick
    rows(pop)[0].click();
    await settle();
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeTruthy();
    expect(documentListenerCalls(add, "pointerdown")).toHaveLength(1);
    expect(documentListenerCalls(add, "keydown")).toHaveLength(1);

    closeStrongsPopover();
    const removedPointer = documentListenerCalls(remove, "pointerdown");
    const removedKey = documentListenerCalls(remove, "keydown");
    expect(removedPointer).toHaveLength(1);
    expect(removedPointer[0][1]).toBe(pointerHandler);
    expect(removedPointer[0][2]).toBe(true);
    expect(removedKey).toHaveLength(1);
    expect(removedKey[0][1]).toBe(keyHandler);

    // After close, neither handler remains; a new popover still dismisses.
    const outside = document.createElement("p");
    document.body.appendChild(outside);
    const pop2 = await hover(span);
    expect(pop2.isConnected).toBe(true);
    expect(documentListenerCalls(add, "pointerdown")).toHaveLength(2);
    pointerDown(outside);
    expect(document.querySelector(".bible-verse-strongs-popover")).toBeNull();
  });

  it("a popover opened in a second Document listens on that document", async () => {
    const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
    installObsidianHelpers(dom.window);
    const other = dom.window.document;

    const addOther = vi.spyOn(other, "addEventListener");
    const addMain = vi.spyOn(document, "addEventListener");

    const v = verseIn(other, "G1383", "trying");
    expect(v.span).toBeTruthy();
    const pop = await hover(v.span);
    expect(pop).toBeTruthy();
    expect(pop.ownerDocument).toBe(other);
    expect(other.body.contains(pop)).toBe(true);

    expect(documentListenerCalls(addOther, "pointerdown")).toHaveLength(1);
    expect(documentListenerCalls(addOther, "keydown")).toHaveLength(1);
    expect(documentListenerCalls(addMain, "pointerdown")).toHaveLength(0);
    expect(documentListenerCalls(addMain, "keydown")).toHaveLength(0);

    const outside = other.createElement("p");
    other.body.appendChild(outside);
    pointerDown(outside, other);
    expect(other.querySelector(".bible-verse-strongs-popover")).toBeNull();

    const pop2 = await hover(v.span);
    expect(pop2.ownerDocument).toBe(other);
    other.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(other.querySelector(".bible-verse-strongs-popover")).toBeNull();

    closeStrongsPopover();
    other.body.replaceChildren();
    dom.window.close();
  });
});
