// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { RevealController, REVEALED_CLASS, REVEAL_STICKY_MS, pointerIsInside } from "../src/reveal-controller";

/** The reveal/hover controller on its own (#59), with fake timers and jsdom. */

beforeAll(() => {
  const P = HTMLElement.prototype as unknown as Record<string, unknown>;
  P.addClass = function (this: HTMLElement, c: string) { this.classList.add(c); };
  P.removeClass = function (this: HTMLElement, c: string) { this.classList.remove(c); };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function strip(connected = true): HTMLElement {
  const z = document.createElement("span");
  z.className = "bible-verse-shift-zone";
  if (connected) document.body.appendChild(z);
  return z;
}

/** jsdom boxes are all zero-sized at the origin, so (0, 0) is inside, 50/50 is not. */
function pointerAt(x: number, y: number): void {
  // Tracking starts the first time a strip is bound in a document.
  new RevealController(() => null).bind(document.createElement("span"));
  document.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y }));
}

/** Run the next-frame callback by hand, as the browser would. */
function frames(win: Window): { run: () => void } {
  let cb: FrameRequestCallback | null = null;
  vi.spyOn(win, "requestAnimationFrame").mockImplementation((f) => {
    cb = f;
    return 1;
  });
  return { run: () => cb?.(0) };
}

describe("RevealController hold", () => {
  it("opens the strip at once and closes it after the sticky period", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    pointerAt(50, 50);
    reveal.hold();
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
    expect(reveal.holding).toBe(true);
    vi.advanceTimersByTime(REVEAL_STICKY_MS - 1);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
    expect(reveal.holding).toBe(false);
  });

  it("the sticky period is 3000 ms", () => {
    expect(REVEAL_STICKY_MS).toBe(3000);
  });

  it("a second hold restarts the period", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    pointerAt(50, 50);
    reveal.hold();
    vi.advanceTimersByTime(2000);
    reveal.hold();
    vi.advanceTimersByTime(2999);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("leaves the strip open when the pointer is still inside it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    pointerAt(0, 0);
    reveal.hold();
    vi.advanceTimersByTime(REVEAL_STICKY_MS);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
    expect(reveal.holding).toBe(false);
  });

  it("closes the strip as it is when the hold ends, not the one it began on", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = strip();
    const second = strip();
    let current = first;
    const reveal = new RevealController(() => current);
    pointerAt(50, 50);
    reveal.hold();
    current = second; // the verse re-rendered and the widget built a new strip
    second.classList.add(REVEALED_CLASS);
    vi.advanceTimersByTime(REVEAL_STICKY_MS);
    expect(second.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("copes with no strip at all", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reveal = new RevealController(() => null);
    reveal.hold();
    expect(() => vi.advanceTimersByTime(REVEAL_STICKY_MS)).not.toThrow();
  });

  it("clear cancels the hold without touching the strip", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    pointerAt(50, 50);
    reveal.hold();
    reveal.clear();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(REVEAL_STICKY_MS * 2);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
  });

  it("destroy leaves no timer that fires later", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    pointerAt(50, 50);
    reveal.hold();
    reveal.destroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(REVEAL_STICKY_MS * 2);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true); // nothing ran
  });
});

describe("RevealController bind (hover)", () => {
  it("pointer enter reveals and leave hides", () => {
    const z = strip();
    new RevealController(() => z).bind(z);
    z.dispatchEvent(new Event("pointerenter"));
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
    z.dispatchEvent(new Event("pointerleave"));
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("leave does not hide the strip while a click is holding it open", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    reveal.bind(z);
    pointerAt(50, 50);
    reveal.hold();
    z.dispatchEvent(new Event("pointerleave"));
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
    vi.advanceTimersByTime(REVEAL_STICKY_MS);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("pointer enter takes over from the hold", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const reveal = new RevealController(() => z);
    reveal.bind(z);
    reveal.hold();
    z.dispatchEvent(new Event("pointerenter"));
    expect(reveal.holding).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    z.dispatchEvent(new Event("pointerleave"));
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("a strip built under a stationary pointer is revealed on the next frame", () => {
    const z = strip();
    const f = frames(window);
    pointerAt(0, 0);
    new RevealController(() => z).bind(z);
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false); // not before it is laid out
    f.run();
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
  });

  it("a strip built while a hold is active is revealed on the next frame", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const z = strip();
    const f = frames(window);
    pointerAt(50, 50);
    const reveal = new RevealController(() => z);
    reveal.hold();
    z.classList.remove(REVEALED_CLASS); // a rebuilt strip starts without the class
    reveal.bind(z);
    f.run();
    expect(z.classList.contains(REVEALED_CLASS)).toBe(true);
  });

  it("a strip built elsewhere from the pointer stays hidden", () => {
    const z = strip();
    const f = frames(window);
    pointerAt(50, 50);
    new RevealController(() => z).bind(z);
    f.run();
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("a strip that left the document before the frame is ignored", () => {
    const z = strip();
    const f = frames(window);
    pointerAt(0, 0);
    new RevealController(() => z).bind(z);
    z.remove();
    f.run();
    expect(z.classList.contains(REVEALED_CLASS)).toBe(false);
  });

  it("registers one passive pointermove listener per document, however many strips", () => {
    const add = vi.spyOn(Document.prototype, "addEventListener");
    const doc = document.implementation.createHTMLDocument("popout");
    const a = doc.createElement("span");
    const b = doc.createElement("span");
    doc.body.append(a, b);
    new RevealController(() => a).bind(a);
    new RevealController(() => b).bind(b);
    const moves = add.mock.calls.filter(([type]) => type === "pointermove");
    expect(moves).toHaveLength(1);
    expect(moves[0][2]).toEqual({ passive: true });
  });
});

describe("pointerIsInside", () => {
  it("is false before any pointer movement in that document", () => {
    const doc = document.implementation.createHTMLDocument("fresh");
    const el = doc.createElement("span");
    doc.body.appendChild(el);
    expect(pointerIsInside(el)).toBe(false);
  });
});
