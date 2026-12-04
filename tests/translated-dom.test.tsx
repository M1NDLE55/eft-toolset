import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { guardTranslatedDom } from "@/app/lib/browser/translated-dom";

// The item group page's two shapes that crashed under Chrome's translate (group-page.tsx): an icon
// that switches in front of a label, and an "s" that comes and goes before more text.
function Page({ copied, count }: { copied: boolean; count: number }) {
  return (
    <div>
      <button type="button">
        {copied ? <b data-icon="check" /> : <i data-icon="list" />}
        {copied ? "Copied" : "Copy list"}
      </button>
      <p>
        {count} item{count === 1 ? "" : "s"}
        {count > 0 && (
          <>
            {" · "}
            <span>{count * 100}</span> best total
          </>
        )}
      </p>
    </div>
  );
}

/** What Chrome's translate does to a page: every text node becomes <font><font>translated</font></font>. */
function translate(root: Node) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue?.trim()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const outer = document.createElement("font");
    const inner = document.createElement("font");
    inner.textContent = `訳${node.nodeValue}`;
    outer.appendChild(inner);
    node.parentNode!.replaceChild(outer, node);
  }
}

const original = { removeChild: Node.prototype.removeChild, insertBefore: Node.prototype.insertBefore };

async function renderTranslated(steps: { copied: boolean; count: number }[]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const errors: unknown[] = [];
  const root = createRoot(host, { onUncaughtError: (error) => errors.push(error) });
  await act(async () => root.render(<Page {...steps[0]} />));
  translate(host);
  for (const step of steps.slice(1)) await act(async () => root.render(<Page {...step} />));
  return { host, errors, root };
}

// The first test runs before the guard is installed; the rest after. Vitest runs them in order.
describe("a page changed by browser translation", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterAll(() => {
    Node.prototype.removeChild = original.removeChild;
    Node.prototype.insertBefore = original.insertBefore;
    vi.restoreAllMocks();
  });

  it("crashes React without the guard, as it did on the item group page", async () => {
    // insertBefore the label's text node (the reported crash), then removeChild of the "s".
    await expect(renderTranslated([{ copied: false, count: 2 }, { copied: true, count: 2 }])).rejects.toMatchObject({ name: "NotFoundError" });
    await expect(renderTranslated([{ copied: false, count: 2 }, { copied: false, count: 1 }])).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("keeps the page when an icon switches in front of a translated label", async () => {
    guardTranslatedDom();
    const { host, errors } = await renderTranslated([
      { copied: false, count: 2 },
      { copied: true, count: 2 },
      { copied: false, count: 2 },
    ]);
    expect(errors).toEqual([]);
    const button = host.querySelector("button")!;
    expect(button.querySelectorAll("[data-icon]")).toHaveLength(1);
    expect(button.querySelector("[data-icon]")!.getAttribute("data-icon")).toBe("list");
  });

  it("keeps the page when translated words come and go", async () => {
    guardTranslatedDom();
    const { host, errors } = await renderTranslated([
      { copied: false, count: 2 },
      { copied: false, count: 1 },
      { copied: false, count: 3 },
      { copied: false, count: 0 },
    ]);
    expect(errors).toEqual([]);
    expect(host.querySelector("p span")).toBeNull();
  });

  it("leaves untouched pages to the browser's own DOM calls", async () => {
    guardTranslatedDom();
    const warn = vi.mocked(console.warn);
    const host = document.createElement("div");
    const root = createRoot(host);
    for (const step of [{ copied: false, count: 2 }, { copied: true, count: 1 }, { copied: false, count: 0 }]) {
      await act(async () => root.render(<Page {...step} />));
    }
    expect(host.textContent).toBe("Copy list0 items");
    expect(warn).not.toHaveBeenCalled();
  });

  it("leaves a node outside the parent where it is, and appends before it", () => {
    guardTranslatedDom();
    const parent = document.createElement("div");
    const stranger = document.createElement("span");
    document.createElement("div").appendChild(stranger);
    // A stranger outside the parent is left alone rather than pulled out of its own parent.
    expect(parent.removeChild(stranger)).toBe(stranger);
    expect(stranger.parentNode).not.toBeNull();
    // Inserting before it appends.
    const added = parent.insertBefore(document.createElement("em"), stranger);
    expect(parent.lastChild).toBe(added);
  });
});
