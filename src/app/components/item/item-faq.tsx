import Link from "@/app/lib/navigation/link";
import { ChevronRight } from "lucide-react";
import { ITEM_HUB_NAME } from "@/app/lib/seo/site-copy";

export function ItemBreadcrumb({ name }: { name: string }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 text-2xs uppercase tracking-widest text-ink-low">
      <ol className="flex min-w-0 items-center gap-1">
        <li className="shrink-0">
          <Link href="/item" className="hover:text-accent-hi hover:underline underline-offset-2">
            {ITEM_HUB_NAME}
          </Link>
        </li>
        <li aria-hidden className="shrink-0">
          <ChevronRight className="h-3 w-3" />
        </li>
        <li aria-current="page" className="truncate text-ink-mid">
          {name}
        </li>
      </ol>
    </nav>
  );
}
