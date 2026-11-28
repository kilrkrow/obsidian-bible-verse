import type { EditorView } from "@codemirror/view";
import { INLINE_TOKEN_SOURCE, InlineSpec } from "./parser";
import { rewriteToken } from "./shift";

/**
 * Debounced writes of control-strip edits back to the note (#49, #59).
 *
 * One controller per widget. Clicks on the strip accumulate in a pending patch
 * and are written to the document once, after SHIFT_SETTLE_MS of quiet — so
 * following a teacher through ten verses is one document change and one undo
 * step rather than ten of each, and the widget survives the burst instead of
 * being torn down and refetched on every tap.
 *
 * The controller owns the pending patch, the settle timer, resolving where the
 * token is now, the re-match guard and the dispatch. What the patch means, and
 * what the widget does after a write, stay with the widget.
 */

/**
 * Quiet period before a burst of verse-shift clicks is written to the document
 * (#49). Long enough to coalesce repeated tapping into one change and one undo
 * step, short enough that a single click still feels immediate.
 */
export const SHIFT_SETTLE_MS = 250;

/** What the controller needs to know about the widget it serves. */
export interface CommitHost {
  /** The widget's rendered DOM, or null once destroyed. */
  container(): HTMLElement | null;
  /** The whole `{…}` token text this widget was built from. */
  token(): string;
  /** True while something else (a bake) owns the token and edits must wait. */
  busy(): boolean;
  /** Called after a patch has been written, with the patch that was written. */
  committed?(patch: Partial<InlineSpec>): void;
}

/** Where the widget's token starts, and what the document holds there. */
export interface TokenLocation {
  /** Document offset of the widget, resolved from its DOM at call time. */
  from: number;
  /** End of the line holding that offset. */
  lineTo: number;
  /** The inline token that starts at `from`, or null if none does. */
  matched: string | null;
}

export class CommitController {
  private patch: Partial<InlineSpec> = {};
  private timer: number | null = null;

  constructor(private readonly host: CommitHost) {}

  /**
   * The edits waiting to be written. The live object: the widget adds fields to
   * it as the user clicks, and it is replaced (not cleared) when taken.
   */
  get pending(): Partial<InlineSpec> {
    return this.patch;
  }

  /** Restart the settle timer; whatever has accumulated lands when it fires. */
  schedule(view: EditorView): void {
    // A bake in flight owns the token. Edits that arrive meanwhile (an async
    // Strong's toggle, a word pick) stay pending: they are written if the bake
    // does not land, and are moot once the token is baked.
    if (this.host.busy()) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      const patch = this.patch;
      this.patch = {};
      if (Object.keys(patch).length > 0) this.commit(view, patch);
    }, SHIFT_SETTLE_MS);
  }

  /**
   * Take the pending edits without writing them, cancelling the timer. The bake
   * folds them into its own single transaction instead.
   */
  take(): Partial<InlineSpec> {
    this.cancelTimer();
    const patch = this.patch;
    this.patch = {};
    return patch;
  }

  /**
   * After a bake that did not land, write the edits it had absorbed, merged with
   * anything clicked meanwhile, as one change.
   */
  restore(view: EditorView, patch: Partial<InlineSpec>): void {
    const merged = { ...patch, ...this.patch };
    this.patch = {};
    this.cancelTimer();
    if (Object.keys(merged).length > 0) this.commit(view, merged);
  }

  /**
   * Resolve where the token is now.
   *
   * The position is resolved here rather than captured at build time: the
   * widget's `eq()` does not compare position, so CodeMirror reuses an instance
   * when only its offset moved, and any stored offset would be stale.
   * `posAtDOM` is always current. Null when the widget has no live DOM.
   */
  locate(view: EditorView): TokenLocation | null {
    const container = this.host.container();
    if (!container || !container.isConnected) return null;

    const from = view.posAtDOM(container);
    const line = view.state.doc.lineAt(from);
    const match = new RegExp(`^(?:${INLINE_TOKEN_SOURCE})`).exec(
      view.state.doc.sliceString(from, line.to)
    );
    return { from, lineTo: line.to, matched: match ? match[0] : null };
  }

  /**
   * Write the accumulated edits to the document as one change.
   *
   * The token is re-matched at the resolved offset before writing — if anything
   * has shifted underneath us, bail rather than corrupt the note. Cheap
   * insurance against a stale DOM reference, and the difference between a no-op
   * and mangling unrelated text.
   */
  commit(view: EditorView, patch: Partial<InlineSpec>): void {
    const at = this.locate(view);
    if (!at || at.matched === null || at.matched !== this.host.token()) return;

    const insert = rewriteToken(at.matched, patch);
    if (insert === null) return;

    view.dispatch({
      changes: { from: at.from, to: at.from + at.matched.length, insert },
    });

    this.host.committed?.(patch);
  }

  /**
   * Drop a pending timer when the widget goes away, so it cannot fire against
   * detached DOM. Any taps not yet written are lost, which needs an external
   * document change within the settle window to happen at all — and a dispatch
   * from here would re-enter CodeMirror's update cycle, which is worse.
   */
  destroy(): void {
    this.cancelTimer();
    this.patch = {};
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
