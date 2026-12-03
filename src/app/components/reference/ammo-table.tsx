import Link from "@/app/lib/navigation/link";
import type { Caliber } from "@/app/lib/seo/ammo";
import { Rubles } from "@/app/lib/currency";

const cell = "px-2 py-1.5 text-right tabular-nums";

/** One calibre's rounds, most penetration first, with stats and the cheapest price. */
export function AmmoTable({ caliber, headingLevel = 2 }: { caliber: Caliber; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const id = `caliber-${caliber.slug}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <Heading id={id} className="text-xs font-bold uppercase tracking-widest text-accent">
        {headingLevel === 3 ? (
          <Link href={`/ammo/${caliber.slug}`} className="hover:text-accent-hi hover:underline underline-offset-2">
            {caliber.name} ammo
          </Link>
        ) : (
          `${caliber.name} ammo chart`
        )}
      </Heading>
      <div className="overflow-x-auto border border-line bg-panel">
        <table className="w-full min-w-160 text-sm">
          <thead className="text-3xs uppercase tracking-widest text-ink-dim">
            <tr>
              <th scope="col" className="px-3 py-1.5 text-left font-bold">Round</th>
              <th scope="col" className={`${cell} font-bold`} title="Penetration">Pen</th>
              <th scope="col" className={`${cell} font-bold`}>Damage</th>
              <th scope="col" className={`${cell} font-bold`} title="Armor damage">Armor dmg</th>
              <th scope="col" className={`${cell} font-bold`} title="Fragmentation chance">Frag</th>
              <th scope="col" className={`${cell} font-bold`}>Speed</th>
              <th scope="col" className={`${cell} font-bold`}>Recoil</th>
              <th scope="col" className="px-3 py-1.5 text-right font-bold">Price</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-raised-2">
            {caliber.rounds.map((round) => (
              <tr key={round.name} className="hover:bg-accent-deep">
                <th scope="row" className="px-3 py-1.5 text-left font-normal">
                  {round.slug ? (
                    <Link href={`/item/${round.slug}`} className="text-ink underline-offset-2 hover:text-ink-title hover:underline">
                      {round.name}
                    </Link>
                  ) : (
                    <span className="text-ink">{round.name}</span>
                  )}
                </th>
                <td className={`${cell} text-ink-title`}>{round.penetration}</td>
                <td className={`${cell} text-ink-strong`}>{round.projectiles > 1 ? `${round.projectiles}×${round.damage}` : round.damage}</td>
                <td className={`${cell} text-ink-soft`}>{round.armorDamage}%</td>
                <td className={`${cell} text-ink-soft`}>{round.fragmentation}%</td>
                <td className={`${cell} text-ink-soft`}>{round.speed === null ? "—" : `${Math.round(round.speed)} m/s`}</td>
                <td className={`${cell} text-ink-soft`}>{round.recoil === 0 ? "0" : `${round.recoil > 0 ? "+" : ""}${Math.round(round.recoil * 100)}%`}</td>
                <td className="px-3 py-1.5 text-right">
                  <span className="block tabular-nums text-ink-strong">{round.price === null ? "—" : Rubles.format(round.price)}</span>
                  <span className="block text-3xs text-ink-low">{round.source ?? "Loot only"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
