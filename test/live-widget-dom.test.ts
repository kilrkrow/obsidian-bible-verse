// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import {
  notices, livePreview, installDomShims, fakePlugin, ref, mount, settle,
} from "./helpers/live-widget-harness";

/**
 * The DOM each `toDOM` path of the Live Preview widget produces (#59). Written
 * before the widget was decomposed: the committed snapshots are what `main`
 * built, and the refactor has to reproduce them byte for byte.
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
    setIcon: (el: HTMLElement, name: string) => el.setAttribute("data-icon", name),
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
  notices.length = 0;
  document.body.replaceChildren();
});

/** One element per line, so a snapshot diff points at the node that changed. */
function pretty(el: Element, depth = 0): string {
  const pad = "  ".repeat(depth);
  const attrs = Array.from(el.attributes)
    .map((a) => ` ${a.name}="${a.value}"`)
    .join("");
  const kids = Array.from(el.childNodes);
  if (kids.length === 0) return `${pad}<${el.localName}${attrs}/>`;
  const body = kids
    .map((k) => (k.nodeType === 1 ? pretty(k as Element, depth + 1) : `${pad}  ${JSON.stringify(k.textContent)}`))
    .join("\n");
  return `${pad}<${el.localName}${attrs}>\n${body}\n${pad}</${el.localName}>`;
}

async function widgetDom(doc: string, plugin: unknown): Promise<string> {
  const { view } = await mount(doc, plugin, build);
  await settle();
  const widget = view.contentDOM.querySelector(".bible-verse-livepreview");
  if (!widget) throw new Error("no widget rendered");
  const out = pretty(widget);
  view.destroy();
  return out;
}

describe("Live Preview widget DOM, per toDOM path (#59)", () => {
  it("bake-pending placeholder (bake token)", async () => {
    const { plugin } = fakePlugin();
    expect(await widgetDom("Read {John 3:16, bake} today.", plugin)).toMatchSnapshot();
  });

  it("link-only pill with controls", async () => {
    const { plugin } = fakePlugin({ linkOnly: ["NIV"] });
    expect(await widgetDom("Read {John 3:16, NIV} today.", plugin)).toMatchSnapshot();
  });

  it("comparison from cached verses", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16), "KJV");
    seed(ref(16), "WEB");
    expect(await widgetDom("Read {John 3:16, KJV, WEB} today.", plugin)).toMatchSnapshot();
  });

  it("comparison fetched on demand (pill, then fetch-and-update)", async () => {
    const { plugin } = fakePlugin();
    expect(await widgetDom("Read {John 3:16, KJV, WEB} today.", plugin)).toMatchSnapshot();
  });

  it("cached single verse with controls", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16));
    expect(await widgetDom("Read {John 3:16} today.", plugin)).toMatchSnapshot();
  });

  it("cached single verse, range with pinned flags", async () => {
    const { plugin, seed } = fakePlugin();
    seed(ref(16, 17));
    expect(await widgetDom("Read {John 3:16-17, v, nl} today.", plugin)).toMatchSnapshot();
  });

  it("uncached single verse (pill, then fetch-and-update)", async () => {
    const { plugin, fetched } = fakePlugin();
    const dom = await widgetDom("Read {John 3:16} today.", plugin);
    expect(fetched).toEqual(["John 3:16"]);
    expect(dom).toMatchSnapshot();
  });

  it("failed fetch keeps the controls beside the error", async () => {
    const { plugin } = fakePlugin();
    plugin.fetchFromProvider = async () => {
      throw new Error("offline");
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const dom = await widgetDom("Read {John 3:16} today.", plugin);
    spy.mockRestore();
    expect(dom).toMatchSnapshot();
  });

  it("refused reference shows the rejection widget", async () => {
    const { plugin } = fakePlugin();
    expect(await widgetDom("Read {John 3:16-5:2} today.", plugin)).toMatchSnapshot();
  });
});
