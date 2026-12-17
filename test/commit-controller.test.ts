// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { CommitController, SHIFT_SETTLE_MS, CommitHost } from "../src/commit-controller";
import type { BibleReference } from "../src/types";

/** The debounced commit controller on its own (#59), with fake timers and a stand-in view. */

afterEach(() => {
  vi.useRealTimers();
});

const TOKEN = "{John 3:16}";
const DOC = `Read ${TOKEN} today.\nNext line.`;

function ref(start: number, end: number | null = null): BibleReference {
  return { book: "John", chapter: 3, startVerse: start, endVerse: end, additionalVerses: [], raw: "" };
}

/** A view over a real document, with `posAtDOM` answered by the test. */
function fakeView(doc = DOC) {
  const state = EditorState.create({ doc });
  const dispatched: unknown[] = [];
  const state2 = { at: 5 };
  const view = {
    state,
    posAtDOM: () => state2.at,
    dispatch: (spec: unknown) => dispatched.push(spec),
  } as unknown as EditorView;
  return { view, dispatched, moveTo: (n: number) => (state2.at = n) };
}

function hostFor(overrides: Partial<CommitHost> = {}) {
  const container = document.createElement("span");
  document.body.appendChild(container);
  const committed: unknown[] = [];
  const host: CommitHost = {
    container: () => container,
    token: () => TOKEN,
    busy: () => false,
    committed: (p) => committed.push(p),
    ...overrides,
  };
  return { host, container, committed };
}

const fake = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

describe("CommitController settle timer", () => {
  it("settles after 250 ms of quiet", () => {
    expect(SHIFT_SETTLE_MS).toBe(250);
  });

  it("a burst is one dispatch carrying the accumulated patch", () => {
    fake();
    const { host, committed } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);

    c.pending.ref = ref(16, 17);
    c.schedule(view);
    c.pending.ref = ref(16, 19);
    c.schedule(view);
    c.pending.showVerseNumbers = true;
    c.schedule(view);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS - 1);
    expect(dispatched).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(dispatched).toEqual([{ changes: { from: 5, to: 5 + TOKEN.length, insert: "{John 3:16-19, v}" } }]);
    expect(committed).toEqual([{ ref: ref(16, 19), showVerseNumbers: true }]);
    expect(Object.keys(c.pending)).toHaveLength(0); // taken when it fired
  });

  it("each schedule restarts the window", () => {
    fake();
    const { host } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);

    c.pending.ref = ref(16, 17);
    c.schedule(view);
    vi.advanceTimersByTime(200);
    c.schedule(view);
    vi.advanceTimersByTime(200);
    expect(dispatched).toHaveLength(0);
    vi.advanceTimersByTime(50);
    expect(dispatched).toHaveLength(1);
  });

  it("an empty patch is not written", () => {
    fake();
    const { host, committed } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.schedule(view);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS);
    expect(dispatched).toHaveLength(0);
    expect(committed).toHaveLength(0);
  });

  it("while the host is busy nothing is scheduled and the patch stays pending", () => {
    fake();
    const { host } = hostFor({ busy: () => true });
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS * 4);
    expect(dispatched).toHaveLength(0);
    expect(c.pending.ref).toEqual(ref(16, 17));
  });

  it("`pending` is the live object the widget edits", () => {
    const c = new CommitController(hostFor().host);
    const p = c.pending;
    p.verseNewLine = false;
    expect(c.pending).toBe(p);
    expect(c.pending.verseNewLine).toBe(false);
  });
});

describe("CommitController guards", () => {
  it("a token that moved is written where it is now, resolved at write time", () => {
    fake();
    const { host } = hostFor();
    const { view, dispatched, moveTo } = fakeView(`Intro. ${DOC}`);
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    moveTo(12); // "Intro. Read " puts the token at 12
    vi.advanceTimersByTime(SHIFT_SETTLE_MS);
    expect(dispatched).toEqual([{ changes: { from: 12, to: 12 + TOKEN.length, insert: "{John 3:16-17}" } }]);
  });

  it("a vanished token (nothing there) is dropped without a write", () => {
    fake();
    const { host, committed } = hostFor();
    const { view, dispatched, moveTo } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    moveTo(0); // a position that no longer starts a token
    vi.advanceTimersByTime(SHIFT_SETTLE_MS);
    expect(dispatched).toHaveLength(0);
    expect(committed).toHaveLength(0);
  });

  it("a token that changed under us (different text) is dropped without a write", () => {
    fake();
    const { host } = hostFor({ token: () => "{John 3:18}" });
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS);
    expect(dispatched).toHaveLength(0);
  });

  it("a detached widget is dropped without a write", () => {
    fake();
    const { host, container } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    container.remove();
    vi.advanceTimersByTime(SHIFT_SETTLE_MS);
    expect(dispatched).toHaveLength(0);
  });

  it("a widget with no DOM yet is dropped without a write", () => {
    fake();
    const { host } = hostFor({ container: () => null });
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS);
    expect(dispatched).toHaveLength(0);
  });

  it("locate reports where the token is, the end of its line, and what matched", () => {
    const { host } = hostFor();
    const { view, moveTo } = fakeView();
    const c = new CommitController(host);
    expect(c.locate(view)).toEqual({ from: 5, lineTo: DOC.indexOf("\n"), matched: TOKEN });
    moveTo(0);
    expect(c.locate(view)).toEqual({ from: 0, lineTo: DOC.indexOf("\n"), matched: null });
  });

  it("locate is null for a widget that is not in the document", () => {
    const { host, container } = hostFor();
    const { view } = fakeView();
    const c = new CommitController(host);
    container.remove();
    expect(c.locate(view)).toBeNull();
  });
});

describe("CommitController take and restore (the bake hand-off)", () => {
  it("take returns the pending edits, cancels the timer and writes nothing", () => {
    fake();
    const { host } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    const taken = c.take();
    expect(taken).toEqual({ ref: ref(16, 17) });
    expect(Object.keys(c.pending)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS * 4);
    expect(dispatched).toHaveLength(0);
  });

  it("restore writes the taken edits merged with later ones, as one change, at once", () => {
    fake();
    const { host } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    const taken = c.take();
    c.pending.showVerseNumbers = true; // clicked while the bake ran
    c.pending.ref = ref(16, 20); // later clicks win
    c.schedule(view);
    c.restore(view, taken);
    expect(dispatched).toEqual([{ changes: { from: 5, to: 5 + TOKEN.length, insert: "{John 3:16-20, v}" } }]);
    expect(vi.getTimerCount()).toBe(0);
    expect(Object.keys(c.pending)).toHaveLength(0);
  });

  it("restore with nothing to write does nothing", () => {
    const { host } = hostFor();
    const { view, dispatched } = fakeView();
    new CommitController(host).restore(view, {});
    expect(dispatched).toHaveLength(0);
  });
});

describe("CommitController destroy", () => {
  it("leaves no timer, and a pending edit is never written later", () => {
    fake();
    const { host } = hostFor();
    const { view, dispatched } = fakeView();
    const c = new CommitController(host);
    c.pending.ref = ref(16, 17);
    c.schedule(view);
    expect(vi.getTimerCount()).toBe(1);
    c.destroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(SHIFT_SETTLE_MS * 4);
    expect(dispatched).toHaveLength(0);
    expect(Object.keys(c.pending)).toHaveLength(0);
  });
});
