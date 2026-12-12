import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { ChevronRight } from "lucide-react";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";

export const DISCLAIMER_METADATA: Metadata = {
  title: "Disclaimer and use policy",
  alternates: { canonical: "/policies/disclaimer-and-use-policy" },
};

const SECTIONS = [
  {
    id: "introduction",
    heading: "Introduction",
    content:
      "Welcome to EFT Toolset, a fan-made website offering a suite of tools for players of Escape from Tarkov (EFT). By using this website, you acknowledge and agree to comply with the following disclaimer and use policy. Please read this document carefully before using our services.",
  },
  {
    id: "third-party-api",
    heading: "Third-Party API Use",
    content: (
      <>
        Our website utilizes a third-party API,{" "}
        <a href="https://tarkov.dev/" rel="noopener noreferrer" className="text-accent-hi underline underline-offset-2 hover:text-ink-title">
          tarkov.dev
        </a>
        , to fetch information and data related to Escape from Tarkov. While we strive to provide accurate and
        up-to-date information, we cannot guarantee the accuracy, completeness, or reliability of the data obtained from
        this API. Users should independently verify any information before relying on it. Our AI assistant (MCP) tools
        can also read a copy of the community{" "}
        <a
          href="https://escapefromtarkov.fandom.com/wiki/Escape_from_Tarkov_Wiki"
          rel="noopener noreferrer"
          className="text-accent-hi underline underline-offset-2 hover:text-ink-title"
        >
          Escape from Tarkov Wiki
        </a>{" "}
        on Fandom, made from the database dump the wiki publishes, whose text is written by its contributors and
        licensed CC BY-NC-SA. We do not control or check that text, and results that quote it credit the wiki page it
        came from.
      </>
    ),
  },
  {
    id: "credits",
    heading: "Credits",
    content: (
      <>
        Every source we use, its licence, and how we use it are listed on our{" "}
        <Link href="/credits" className="text-accent-hi underline underline-offset-2">
          Credits
        </Link>{" "}
        page.
      </>
    ),
  },
  {
    id: "anonymous-usage-stats",
    heading: "Anonymous Usage Stats",
    content:
      "To learn which tools, weapons, maps and items people use, the website and our AI assistant (MCP) tools record anonymous events: what was done (such as running the optimiser or opening a map), which tool, weapon, map or item it was about, the game mode (PVP, PVE or seasonal), whether it worked, roughly how long it took, the kind of page (never its full address), and your country. We never record your name, email, account id, IP address or anything you type, and we set no tracking cookies. To count unique visitors, each event carries an ID made by scrambling your account id, or your IP address and browser when you're signed out, with a secret key that is replaced and deleted every day (and a weekly one that works the same way), so the ID can't be traced back to you. If your browser sends Global Privacy Control or Do Not Track, the website sends no events. Events are kept for three months. Page views are also counted by Cloudflare Web Analytics, which uses no cookies.",
  },
  {
    id: "no-affiliation",
    heading: "No Affiliation with Battlestate Games",
    content:
      "EFT Toolset is an unofficial, fan-made website and is not endorsed, supported, or affiliated with Battlestate Games, the developers of Escape from Tarkov. Any trademarks, logos, or brand names mentioned on this site are the property of their respective owners and are used for identification purposes only.",
  },
  {
    id: "use-at-your-own-risk",
    heading: "Use at Your Own Risk",
    content:
      "The use of EFT Toolset and its tools is entirely at your own risk. We are not responsible for any potential issues, losses, or damages that may arise from using our website or the information provided. This includes, but is not limited to, in-game consequences, data loss, or any other impact on your gaming experience.",
  },
  {
    id: "accuracy",
    heading: "Accuracy of Information",
    content:
      "While we make every effort to ensure the information on our website is accurate and up-to-date, we cannot guarantee its completeness or accuracy. Escape From Tarkov is subject to frequent updates and changes, which may affect the validity of the information provided. Users are encouraged to verify information through official sources whenever possible.",
  },
  {
    id: "external-links",
    heading: "External Links",
    content:
      "Our website may contain links to third-party websites or resources. We are not responsible for the content, availability, or accuracy of these external sites. Users should exercise caution when visiting external links and review the terms and privacy policies of any third-party sites.",
  },
  {
    id: "limitation-of-liability",
    heading: "Limitation of Liability",
    content:
      "To the fullest extent permitted by law, EFT Toolset and its administrators disclaim all warranties, express or implied, regarding the website and its content. We shall not be liable for any direct, indirect, incidental, consequential, or punitive damages arising from the use or inability to use our website and its tools.",
  },
  {
    id: "changes",
    heading: "Changes to the Disclaimer and Use Policy",
    content:
      "We reserve the right to modify this disclaimer and use policy at any time without prior notice. Any changes will be posted on this page, and it is the user's responsibility to review this document periodically to stay informed of any updates.",
  },
  {
    id: "conclusion",
    heading: "Conclusion",
    content:
      "By using EFT Toolset, you agree to the terms outlined in this disclaimer and use policy. If you do not agree with these terms, please do not use our website.",
  },
];

export function DisclaimerPage() {
  return (
    <main className={PAGE_MAIN}>
      <article className={PAGE_COLUMN}>
        <PageHeader
          title="Disclaimer and Use Policy"
          intro="How EFT Toolset sources its data, how anonymous usage stats work, and the terms for using the site."
        />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:items-start">
          {/* Contents on phones: folded away, opening to a list of full-width rows. */}
          <details className="group border border-line bg-panel sm:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-3xs font-bold uppercase tracking-widest text-ink-low [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-accent transition-transform group-open:rotate-90" />
              Contents
              <span className="ml-auto font-normal tabular-nums text-ink-dim">{SECTIONS.length} sections</span>
            </summary>
            <nav aria-label="Policy sections">
              <ol className="flex flex-col border-t border-line py-1">
                {SECTIONS.map((section, index) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="flex min-h-10 items-center gap-2.5 px-3 text-sm text-ink-soft transition-colors hover:bg-raised hover:text-ink-title"
                    >
                      <span className="text-3xs tabular-nums text-ink-dim">{String(index + 1).padStart(2, "0")}</span>
                      <span>{section.heading}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          </details>

          {/* Contents sidebar (a row of chips from sm, a column from lg) */}
          <nav
            aria-label="Policy sections"
            className="hidden border border-line bg-panel p-3 sm:block lg:sticky lg:top-6"
          >
            <h2 className="mb-2 text-3xs font-bold uppercase tracking-widest text-ink-low">Contents</h2>
            <ol className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
              {SECTIONS.map((section, index) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="inline-flex items-baseline gap-2 border border-line-2 bg-base px-2 py-1 text-xs text-ink-soft transition-colors hover:border-accent hover:text-ink-title lg:flex lg:border-0 lg:bg-transparent lg:px-1 lg:py-0.5"
                  >
                    <span className="text-3xs tabular-nums text-ink-dim">{String(index + 1).padStart(2, "0")}</span>
                    <span>{section.heading}</span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          {/* Policy sections */}
          <ol className="flex flex-col gap-4">
            {SECTIONS.map((section, index) => (
              <li
                key={section.id}
                id={section.id}
                className="scroll-mt-20 border border-line bg-panel"
              >
                <header className="flex items-center gap-2.5 border-b border-line bg-raised px-4 py-2.5">
                  <span className="text-3xs font-bold tabular-nums text-ink-dim">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h2 className={SECTION_HEADING}>{section.heading}</h2>
                </header>
                <p className="max-w-3xl p-4 text-sm leading-relaxed text-ink-mid">{section.content}</p>
              </li>
            ))}
          </ol>
        </div>
      </article>
    </main>
  );
}
