import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KnightMarkdown, compactLinkLabel, safeHref, urlLabel } from "@/app/lib/knight/markdown";

function render(text: string, allowLocalhost = false) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<KnightMarkdown text={text} allowLocalhost={allowLocalhost} />);
  return host;
}

const LONG_BUILD = `https://www.eft-toolset.com/gun-builder#b=gz.${"H4sIAAAAAAAAA".repeat(200)}`;

describe("Knight markdown", () => {
  it("renders paragraphs, bold, italic and inline code", () => {
    const host = render("First line\nsecond line\n\n**Sell** the *LEDX* now, use `M855A1`.");
    const paragraphs = host.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].querySelector("br")).not.toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("Sell");
    expect(host.querySelector("em")?.textContent).toBe("LEDX");
    expect(host.querySelector("code")?.textContent).toBe("M855A1");
  });

  it("leaves formatting characters inside inline code alone", () => {
    const host = render("Run `**not bold**` please");
    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("code")?.textContent).toBe("**not bold**");
  });

  it("does not italicise snake_case words or multiplication", () => {
    const host = render("Call get_item_prices for 5*3*2 rounds");
    expect(host.querySelector("em")).toBeNull();
    expect(host.textContent).toBe("Call get_item_prices for 5*3*2 rounds");
  });

  it("renders unordered, ordered and nested lists", () => {
    const host = render("Keep:\n- LEDX\n* GPU\n  - for the Hideout\n\n3. Sell\n4. Buy");
    const ul = host.querySelector("ul");
    expect(ul?.children).toHaveLength(2);
    expect(host.querySelector("ul ul li")?.textContent).toBe("for the Hideout");
    const ol = host.querySelector("ol");
    expect(ol?.getAttribute("start")).toBe("3");
    expect(ol?.children).toHaveLength(2);
    expect(host.querySelector("p")?.textContent).toBe("Keep:");
  });

  it("renders fenced code blocks verbatim, even unclosed while streaming", () => {
    const host = render("```json\n{ \"a\": \"**b**\" }\n```\nafter");
    expect(host.querySelector("pre code")?.textContent).toBe('{ "a": "**b**" }');
    expect(host.querySelector("pre strong")).toBeNull();
    expect(host.querySelector("p")?.textContent).toBe("after");
    expect(render("```\nstill typing").querySelector("pre")?.textContent).toBe("still typing");
  });

  it("renders tables", () => {
    const host = render("| Item | Price |\n|---|---:|\n| LEDX | **1.2M** |\n| GPU | 900k |");
    expect(host.querySelectorAll("th")).toHaveLength(2);
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(host.querySelector("td strong")?.textContent).toBe("1.2M");
  });

  it("links https URLs in a new tab", () => {
    const host = render("See [the wiki](https://escapefromtarkov.fandom.com/wiki/LEDX) or https://tarkov.dev/item/ledx.");
    const links = host.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("https://escapefromtarkov.fandom.com/wiki/LEDX");
    expect(links[0].textContent).toBe("the wiki");
    expect(links[1].getAttribute("href")).toBe("https://tarkov.dev/item/ledx");
    // The full stop after a bare URL stays in the sentence.
    expect(host.textContent?.endsWith("ledx.")).toBe(true);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("keeps a closing bracket that isn't part of a bare URL out of it", () => {
    const host = render("(open https://www.eft-toolset.com/item/ledx)");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("https://www.eft-toolset.com/item/ledx");
    expect(host.textContent?.endsWith(")")).toBe(true);
  });

  it("labels long gun builder share links compactly", () => {
    const host = render(`Here you go: ${LONG_BUILD}`);
    const link = host.querySelector("a");
    expect(link?.getAttribute("href")).toBe(LONG_BUILD);
    expect(link?.textContent).toContain("Open build in Gun Builder");
    expect(link?.textContent?.length).toBeLessThan(40);
    expect(host.textContent).not.toContain("H4sI");
  });

  it("labels a markdown link whose label is the URL compactly, and keeps a real label", () => {
    expect(render(`[${LONG_BUILD}](${LONG_BUILD})`).querySelector("a")?.textContent).toContain("Open build in Gun Builder");
    expect(render(`[Low-recoil M4A1](${LONG_BUILD})`).querySelector("a")?.textContent).toBe("Low-recoil M4A1");
  });

  it("labels Raid Briefing and import links", () => {
    const briefing = render("https://www.eft-toolset.com/briefing/p/3f9c2a7b1d").querySelector("a");
    expect(briefing?.textContent).toContain("Open Raid Briefing");
    const data = render(`https://www.eft-toolset.com/data#i=gz.${"x".repeat(500)}`).querySelector("a");
    expect(data?.textContent).toContain("Open Backup & Import");
    expect(compactLinkLabel("https://www.eft-toolset.com/item/ledx")).toBeNull();
    expect(compactLinkLabel(LONG_BUILD.replace("www.eft-toolset.com", "example.com"))).toBeNull();
  });

  it("shortens other long URLs it shows as their own label", () => {
    const long = `https://tarkov.dev/item/${"a".repeat(120)}`;
    const label = urlLabel(long);
    expect(label.length).toBeLessThanOrEqual(56);
    expect(label.startsWith("tarkov.dev/item/")).toBe(true);
    expect(label.endsWith("…")).toBe(true);
  });

  it("never links javascript:, data: or other protocols", () => {
    const host = render(
      "[click](javascript:alert(1)) [img](data:text/html;base64,PHNjcmlwdD4=) [ftp](ftp://example.com/x) [plain](http://example.com) javascript:alert(2)"
    );
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).toContain("click");
    expect(host.textContent).toContain("plain");
    expect(host.innerHTML).not.toContain("href");
  });

  it("allows localhost links only when asked (a dev server)", () => {
    expect(render("http://localhost:5173/gun-builder", true).querySelector("a")?.getAttribute("href")).toBe("http://localhost:5173/gun-builder");
    expect(render("[x](http://localhost:5173/gun-builder)", false).querySelector("a")).toBeNull();
  });

  it("checks hrefs: https and site paths only", () => {
    expect(safeHref("https://www.eft-toolset.com/maps")).toBe("https://www.eft-toolset.com/maps");
    expect(safeHref("/briefing")).toBe("/briefing");
    expect(safeHref("//evil.example/x")).toBeNull();
    expect(safeHref("/\\evil.example")).toBeNull();
    expect(safeHref("JavaScript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,hi")).toBeNull();
    expect(safeHref("vbscript:msgbox")).toBeNull();
    expect(safeHref("http://localhost:3000/", { allowLocalhost: false })).toBeNull();
  });

  it("escapes HTML in replies instead of rendering it", () => {
    const host = render('<img src=x onerror="alert(1)"> **<b>hi</b>**');
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("b")).toBeNull();
    expect(host.textContent).toContain("<img src=x");
  });
});
