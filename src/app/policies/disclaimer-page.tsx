import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { ReferenceDocument } from "@/app/components/global/reference-document";

export const DISCLAIMER_METADATA: Metadata = {
  title: "Disclaimer and use policy",
  description: "How EFT Toolset sources its data, records anonymous usage statistics, handles Knight chats and feedback, and sets out the terms of use.",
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
        <p>
          Our website utilizes a third-party API,{" "}
          <a
            href="https://tarkov.dev/"
            rel="noopener noreferrer"
            className="text-accent-hi underline underline-offset-2 hover:text-ink-title"
          >
            tarkov.dev
          </a>
          , to fetch information and data related to Escape from Tarkov. While we strive to provide accurate and
          up-to-date information, we cannot guarantee the accuracy, completeness, or reliability of the data obtained
          from this API. Users should independently verify any information before relying on it.
        </p>
        <p>
          Our AI assistant (MCP) tools can also read a copy of the community{" "}
          <a
            href="https://escapefromtarkov.fandom.com/wiki/Escape_from_Tarkov_Wiki"
            rel="noopener noreferrer"
            className="text-accent-hi underline underline-offset-2 hover:text-ink-title"
          >
            Escape from Tarkov Wiki
          </a>{" "}
          on Fandom, made from the database dump the wiki publishes and its public API, whose text is written by its contributors and
          licensed CC BY-NC-SA. We do not control or check that text, and results that quote it credit the wiki page it
          came from.
        </p>
      </>
    ),
  },
  {
    id: "credits",
    heading: "Credits",
    content: (
      <>
        <p>
          Every source we use, its licence, and how we use it are listed on our{" "}
          <Link href="/credits" className="text-accent-hi underline underline-offset-2">
            Credits
          </Link>{" "}
          page.
        </p>
      </>
    ),
  },
  {
    id: "anonymous-usage-stats",
    heading: "Anonymous Usage Stats",
    content: (
      <>
        <p>
          To learn which tools, weapons, maps and items people use, the website and our AI assistant (MCP) tools record
          anonymous events: what was done (such as running the optimiser or opening a map), which tool, weapon, map or
          item it was about, the game mode (PVP, PVE or seasonal), whether it worked, roughly how long it took, the kind
          of page (never its full address), and your country. Usage events never record your name, email, account id,
          IP address or anything you type, and we set no tracking cookies.
        </p>
        <p>
          To count unique visitors, each event carries an ID made by scrambling your account id, or your IP address and
          browser when you&apos;re signed out, with a secret key that is replaced and deleted every day (and a weekly one
          that works the same way), so the ID can&apos;t be traced back to you.
        </p>
        <p>
          If your browser sends Global Privacy Control or Do Not Track, the website sends no events. Events are kept for
          three months. Page views are also counted by Cloudflare Web Analytics, which uses no cookies.
        </p>
      </>
    ),
  },
  {
    id: "knight-feedback",
    heading: "Knight and Response Feedback",
    content: (
      <>
        <p>
          Knight, our AI assistant, sends your messages and the parts of your account&apos;s game state it needs (game
          mode, level, faction, quests and the saved items a question refers to) through OpenRouter to its pinned
          model hosts, Cohere and Wafer, to write its replies.
        </p>
        <p>
          Your Knight chat log is stored in your account for up to 365 days, or until you start a new chat or delete
          your account. Technical traces of each reply (which tools ran, how long they took, and the model and
          provider used) are kept for 24 hours.
        </p>
        <p>
          When you click thumbs up or thumbs down on a reply, we keep a frozen snapshot of that reply and the
          conversation session before it (up to the 8-hour context window), with the reply&apos;s technical trace and
          any reason or note you add, so we can look into problems and improve Knight.
        </p>
        <p>
          Snapshots are stored without your name, email, IP address or account id, and share links, invites and other
          players&apos; names are removed, but anything you typed in the chat may still identify you, so please
          don&apos;t share personal information with Knight. Snapshots are kept for 90 days. They stay if you start a
          new chat (after which the rating can&apos;t be undone), and are deleted when you undo your rating or delete
          your account.
        </p>
      </>
    ),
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
    <ReferenceDocument
      title="Disclaimer and use policy"
      intro="How EFT Toolset sources its data, how anonymous usage stats work, how Knight chats and feedback are handled, and the terms for using the site."
      sections={SECTIONS.map((section) => ({
        ...section,
        content: typeof section.content === "string" ? <p>{section.content}</p> : section.content,
      }))}
      related={{ href: "/credits", label: "Credits and licences" }}
    />
  );
}
