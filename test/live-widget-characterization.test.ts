// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import {
  notices, livePreview, installDomShims, fakePlugin, ref, mount, button, zone, sel, settle,
} from "./helpers/live-widget-harness";

/**
 * Characterization of the Live Preview widget's interaction behaviour (#59),
 * written before the widget was decomposed and kept unchanged through it. Every
 * test drives the real view plugin through a real EditorView: clicks go to the
 * rendered buttons, nothing calls widget internals, so the same tests describe
 * the behaviour whatever the widget is made of inside.
 *
 * What is pinned: a burst of clicks is one coalesced write after 250 ms of
 * quiet; the strip stays open for 3000 ms after a click; a pending edit whose
 * token is gone is never written; and a destroyed widget leaves no timer.
 */

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Notice: class {
      constructor(message: string) {
        notices.push(message);
      }
    },
    setIcon: () => undefined,
    editorLivePreviewField: livePreview,
    MarkdownRenderer: {
      render: async (_app: unknown, md: string, el: HTMLElement) => {
        el.append(md);
      },
    },
    Component: class {},
  };
});

const { buildViewPlugin } = await import("../src/view-plugin");
const build = buildViewPlugin as unknown as (p: never) => unknown;

beforeAll(installDomShims);

afterEach(() => {
  vi.useRealTimers();
  notices.length = 0;
  document.body.replaceChildren();
});

const BEFORE = "Read {John 3:16} today.";
const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

describe("shift click bursts (#49)", () => {
  it("a rapid burst without pointer movement is one commit with the accumulated patch", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    const plus = button(view, sel.plus);
    plus.click();
    plus.click();
    plus.click();
    // The reference label follows the clicks at once; the document does not.
    expect(view.contentDOM.querySelector(".bible-verse-ref")?.textContent).toContain("John 3:16-19");
    await vi.advanceTimersByTimeAsync(249);
    expect(changes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(changes).toEqual(["Read {John 3:16-19} today."]);
    view.destroy();
  });

  it("each click restarts the 250 ms settle window", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    await vi.advanceTimersByTimeAsync(200);
    button(view, sel.plus).click();
    await vi.advanceTimersByTimeAsync(200);
    expect(changes).toHaveLength(0); // 400 ms since the first click, 200 since the second
    await vi.advanceTimersByTimeAsync(50);
    expect(changes).toEqual(["Read {John 3:16-18} today."]);
    view.destroy();
  });

  it("a shift and a toggle in one burst land as a single change", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    button(view, sel.numbers).click();
    await vi.advanceTimersByTimeAsync(250);
    expect(changes).toEqual(["Read {John 3:16-17, v} today."]);
    view.destroy();
  });

  it("the write goes to where the token is now, not where it was when built", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    // Text typed in front moves the token; the widget instance is reused.
    view.dispatch({ changes: { from: 0, insert: "Intro. " } });
    await vi.advanceTimersByTimeAsync(250);
    expect(view.state.doc.toString()).toBe("Intro. Read {John 3:16-17} today.");
    expect(changes).toHaveLength(2);
    view.destroy();
  });
});

describe("a pending edit whose token is gone is never written", () => {
  it("token edited by hand inside the settle window", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    seed(ref(18));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    const at = BEFORE.indexOf("16");
    view.dispatch({ changes: { from: at, to: at + 2, insert: "18" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.state.doc.toString()).toBe("Read {John 3:18} today.");
    expect(changes).toHaveLength(1); // only the hand edit
    view.destroy();
  });

  it("token deleted inside the settle window", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    view.dispatch({ changes: { from: 5, to: 5 + "{John 3:16}".length, insert: "" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.state.doc.toString()).toBe("Read  today.");
    expect(changes).toHaveLength(1);
    view.destroy();
  });

  it("cursor moved into the token (widget dropped for raw text) inside the window", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    view.dispatch({ selection: { anchor: 8 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.state.doc.toString()).toBe(BEFORE);
    expect(changes).toHaveLength(0);
    view.destroy();
  });
});

describe("destroy leaves no timer", () => {
  it("destroying the view with a pending commit and a held reveal", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    expect(vi.getTimerCount()).toBe(0);
    button(view, sel.plus).click(); // settle timer and sticky reveal timer
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2);
    view.destroy();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(changes).toHaveLength(0);
  });

  it("a widget replaced by a rebuild leaves no timer behind", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    seed(ref(18));
    const { view } = await mount(BEFORE, plugin, build);

    fakeTimers();
    button(view, sel.plus).click();
    const at = BEFORE.indexOf("16");
    view.dispatch({ changes: { from: at, to: at + 2, insert: "18" } });
    expect(vi.getTimerCount()).toBe(0);
    view.destroy();
  });
});

describe("reveal (hover and sticky)", () => {
  it("pointer enter reveals the strip and leave hides it", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    const { view } = await mount(BEFORE, plugin, build);

    const z = zone(view);
    expect(z.classList.contains("is-revealed")).toBe(false);
    z.dispatchEvent(new Event("pointerenter"));
    expect(z.classList.contains("is-revealed")).toBe(true);
    z.dispatchEvent(new Event("pointerleave"));
    expect(z.classList.contains("is-revealed")).toBe(false);
    view.destroy();
  });

  it("a click holds the strip open for 3000 ms, then releases it", async () => {
    // The Strong's button refuses (no words file), so nothing is written and
    // the widget survives to show the timer.
    const { plugin, seed } = fakePlugin({ strongsReason: "No words for this chapter." });
    seed(ref(16));
    const { view, changes } = await mount(BEFORE, plugin, build);

    fakeTimers();
    const z = zone(view);
    button(view, sel.strongs).click();
    expect(z.classList.contains("is-revealed")).toBe(true);
    z.dispatchEvent(new Event("pointerleave")); // drift off: the hold keeps it open
    expect(z.classList.contains("is-revealed")).toBe(true);
    await vi.advanceTimersByTimeAsync(2999);
    expect(z.classList.contains("is-revealed")).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(z.classList.contains("is-revealed")).toBe(false);
    expect(changes).toHaveLength(0);
    expect(notices).toContain("No words for this chapter.");
    view.destroy();
  });

  it("a second click restarts the 3000 ms hold", async () => {
    const { plugin, seed } = fakePlugin({ strongsReason: "No words for this chapter." });
    seed(ref(16));
    const { view } = await mount(BEFORE, plugin, build);

    fakeTimers();
    const z = zone(view);
    button(view, sel.strongs).click();
    await vi.advanceTimersByTimeAsync(2000);
    button(view, sel.strongs).click();
    await vi.advanceTimersByTimeAsync(2999);
    expect(z.classList.contains("is-revealed")).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(z.classList.contains("is-revealed")).toBe(false);
    view.destroy();
  });

  it("the hold does not close a strip the pointer is still inside", async () => {
    const { plugin, seed } = fakePlugin({ strongsReason: "No words for this chapter." });
    seed(ref(16));
    const { view } = await mount(BEFORE, plugin, build);

    // jsdom boxes are all zero-sized at the origin, so (0, 0) is "inside".
    document.dispatchEvent(new MouseEvent("pointermove", { clientX: 0, clientY: 0 }));
    fakeTimers();
    const z = zone(view);
    button(view, sel.strongs).click();
    await vi.advanceTimersByTimeAsync(3000);
    expect(z.classList.contains("is-revealed")).toBe(true);
    view.destroy();
  });

  it("a rebuilt strip is re-revealed when the pointer is already on it", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    seed(ref(16, 17));
    const { view } = await mount(BEFORE, plugin, build);

    document.dispatchEvent(new MouseEvent("pointermove", { clientX: 0, clientY: 0 }));
    button(view, sel.plus).click();
    await new Promise((r) => setTimeout(r, 300)); // commit, rebuild, next frame
    await settle();
    expect(view.state.doc.toString()).toBe("Read {John 3:16-17} today.");
    expect(zone(view).classList.contains("is-revealed")).toBe(true);
    view.destroy();
  });

  it("a rebuilt strip stays hidden when the pointer is elsewhere", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    seed(ref(16, 17));
    const { view } = await mount(BEFORE, plugin, build);

    document.dispatchEvent(new MouseEvent("pointermove", { clientX: 500, clientY: 500 }));
    button(view, sel.plus).click();
    await new Promise((r) => setTimeout(r, 300));
    await settle();
    expect(view.state.doc.toString()).toBe("Read {John 3:16-17} today.");
    expect(zone(view).classList.contains("is-revealed")).toBe(false);
    view.destroy();
  });
});
