/**
 * Hover and sticky reveal for the Live Preview control strip (#49, #59).
 *
 * One controller per widget. It owns the pointer tracking, the `is-revealed`
 * class, the hold that keeps the strip open for a moment after a click, and the
 * re-check after a rebuild. The widget builds the strip and calls in; this
 * module never creates or removes controls.
 */

/**
 * How long the control strip stays open after a click, regardless of hover.
 * Covers the rebuild that follows a commit and absorbs small mouse drift while
 * tapping, without leaving the strip open once you have moved on.
 */
export const REVEAL_STICKY_MS = 3000;

/** Set on the label/controls wrapper while the controls should be visible. */
export const REVEALED_CLASS = "is-revealed";

/**
 * Last known pointer position per document, so a rebuilt control strip can tell
 * whether the cursor is already sitting on it. Chromium does not re-evaluate
 * `:hover` for a newly inserted element until the pointer moves, and a burst of
 * shift clicks rebuilds the widget under a stationary cursor.
 *
 * One passive listener per document, registered on first use. Obsidian pop-out
 * windows each have their own, hence the map rather than a single pair.
 */
const pointerPositions = new WeakMap<Document, { x: number; y: number }>();

function trackPointer(doc: Document): void {
  if (pointerPositions.has(doc)) return;
  pointerPositions.set(doc, { x: -1, y: -1 });
  doc.addEventListener(
    "pointermove",
    (e: PointerEvent) => pointerPositions.set(doc, { x: e.clientX, y: e.clientY }),
    { passive: true }
  );
}

/** Whether the last known pointer position falls inside an element's box. */
export function pointerIsInside(el: HTMLElement): boolean {
  const at = pointerPositions.get(el.ownerDocument);
  if (!at || at.x < 0) return false;
  const r = el.getBoundingClientRect();
  return at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
}

export class RevealController {
  /** Non-null while a recent click is holding the control strip open. */
  private timer: number | null = null;

  /**
   * @param currentZone Finds the widget's strip as it is now. The widget
   * rebuilds its strip whenever the verse re-renders, while the hold outlives
   * any one strip, so the zone is looked up when needed rather than captured.
   */
  constructor(private readonly currentZone: () => HTMLElement | null) {}

  /** Whether a click is currently holding the strip open. */
  get holding(): boolean {
    return this.timer !== null;
  }

  /**
   * Wire the hover reveal on a freshly built strip.
   *
   * CSS `:hover` alone is not enough. When a shift commits, the widget is
   * rebuilt, and Chromium will not re-apply `:hover` to a freshly inserted
   * element until the pointer next moves — so the controls would disappear
   * under a stationary cursor mid-burst, exactly when they are being used. The
   * pointer position is tracked globally and re-checked against the new zone
   * once it lands, which restores the reveal without needing a mouse move.
   */
  bind(zone: HTMLElement): void {
    trackPointer(zone.ownerDocument);

    zone.addEventListener("pointerenter", () => {
      this.clear();
      zone.addClass(REVEALED_CLASS);
    });

    zone.addEventListener("pointerleave", () => {
      // A recent click holds the strip open through small mouse drift; let the
      // sticky timer close it instead of closing immediately.
      if (this.timer === null) zone.removeClass(REVEALED_CLASS);
    });

    // The zone is not in the document yet. Once it is, reveal it if the pointer
    // is already inside — the post-commit rebuild case.
    //
    // Scheduled on the window that owns the element, not the main window: in an
    // Obsidian pop-out the strip lives in another document driven by that
    // window's own frame loop, and a main-window callback would run out of step
    // with the layout it is measuring. The pointer map above is keyed by
    // document for the same reason.
    const win = zone.ownerDocument.defaultView ?? window;
    win.requestAnimationFrame(() => {
      if (!zone.isConnected) return;
      if (pointerIsInside(zone) || this.timer !== null) {
        zone.addClass(REVEALED_CLASS);
      }
    });
  }

  /** Hold the strip open for a moment after a click, then let hover decide. */
  hold(): void {
    const zone = this.currentZone();
    if (zone) zone.addClass(REVEALED_CLASS);

    this.clear();
    this.timer = window.setTimeout(() => {
      this.timer = null;
      const current = this.currentZone();
      if (current && !pointerIsInside(current)) current.removeClass(REVEALED_CLASS);
    }, REVEAL_STICKY_MS);
  }

  /** Cancel the hold without touching the strip. */
  clear(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** The widget is going away: nothing may fire against detached DOM. */
  destroy(): void {
    this.clear();
  }
}
