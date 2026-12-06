"use client";

import Link from "@/components/Link";
import { useRouter } from "@/i18n/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { Flag } from "@/components/Flag";
import { Icon } from "@/components/Icon";
import { useI18n } from "@/i18n/client";
import type { Format } from "@/i18n/format";
import { loadSearchIndex, type SearchHit, type SearchIndex, searchSite } from "@/lib/search-index";
import { shortName } from "@/lib/format";
import { WEIGHTS } from "@/lib/weights";

const GROUPS = [
  { kind: "athlete", title: "athletes" },
  { kind: "tournament", title: "tournaments" },
  { kind: "nation", title: "nations" },
] as const;

function hrefOf(hit: SearchHit): string {
  if (hit.kind === "athlete") return `/athletes/${hit.id}`;
  if (hit.kind === "tournament") return `/tournaments/${hit.id}`;
  return `/countries/${(hit.country ?? "").toLowerCase()}`;
}

function labelOf(hit: SearchHit, f: Format): { name: string; detail: string } {
  if (hit.kind === "athlete") {
    const weight = WEIGHTS.find((w) => w.api === hit.weight && w.gender === (hit.gender === "female" ? "women" : "men"));
    return { name: shortName(hit.family_name, hit.given_name), detail: weight ? f.weightTitle(weight) : (hit.weight ?? "") };
  }
  if (hit.kind === "tournament") {
    return { name: hit.name ?? "", detail: hit.date_from ? `${f.dateRange(hit.date_from, hit.date_to)} ${hit.date_from.slice(0, 4)}` : "" };
  }
  return { name: hit.name ?? "", detail: hit.country ?? "" };
}

// The header's search box and its instant results, as in the prototype: athletes,
// tournaments and nations under the box, and "Search in Explore" for the rest.
// `wide`: the phone's row, the results across the whole screen.
// onDone: a result opened (the phone's search row closes)
export function SiteSearch({ wide = false, autoFocus = false, onDone }: { wide?: boolean; autoFocus?: boolean; onDone?: () => void }) {
  const { d, f } = useI18n();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<SearchIndex | null>(null); // loaded on the first focus
  const [open, setOpen] = useState(false);
  const load = () => {
    loadSearchIndex().then(setIndex, () => {});
  };

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const q = query.trim();
  const hits = useMemo(() => (index && q.length >= 2 ? searchSite(index, q) : null), [index, q]);
  const shown = open && hits !== null;
  const explore = `/explore/athletes?q=${encodeURIComponent(q)}`;
  const go = (href: string) => {
    setOpen(false);
    router.push(href);
    onDone?.();
  };
  // a quick result picked: the box empty again, the keyboard closed on a phone
  const picked = () => {
    setOpen(false);
    setQuery("");
    (document.activeElement as HTMLElement | null)?.blur();
    onDone?.();
  };

  return (
    <div ref={box} className={wide ? "relative flex-1" : "relative w-60"}>
      <Icon size={18} name="search" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
      <input
        type="text"
        autoComplete="off"
        autoFocus={autoFocus}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          load();
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            e.currentTarget.blur();
          }
          if (e.key === "Enter" && q.length >= 2) {
            if (hits?.[0]) {
              router.push(hrefOf(hits[0]));
              picked();
            } else go(explore);
          }
        }}
        placeholder={d.site.search.placeholder}
        className={`w-full h-8 pl-8 pr-2.5 bg-paper border rounded-none text-[12px] text-ink placeholder:text-muted focus:outline-none focus:border-ink transition-colors ${wide ? "border-ink" : "border-rule"}`}
      />
      {shown && (
        <div
          className={`z-[60] bg-paper border border-ink shadow-[0_8px_24px_rgba(51,48,46,0.12)] max-h-[70vh] overflow-auto ${
            wide ? "fixed left-0 right-0 top-[56px] border-x-0" : "absolute right-0 top-full mt-1 w-[360px]"
          }`}
        >
          {GROUPS.map(({ kind, title }) => {
            const group = hits.filter((h) => h.kind === kind);
            if (group.length === 0) return null;
            return (
              <div key={kind}>
                <div className="px-3 pt-2 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">{d.site.search[title]}</div>
                {group.map((hit) => {
                  const { name, detail } = labelOf(hit, f);
                  return (
                    <Link
                      key={`${kind}-${hit.id ?? hit.country}`}
                      href={hrefOf(hit)}
                      onClick={picked}
                      className="flex items-center justify-between gap-3 px-3 h-8 text-[13px] text-ink hover:bg-panel"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Flag ioc={hit.country} />
                        <span className="truncate font-medium">{name}</span>
                      </span>
                      <span className="shrink-0 text-[12px] text-muted">{detail}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
          {hits.length === 0 && <div className="px-3 py-3 text-[13px] text-muted">{d.site.search.noMatches}</div>}
          <Link
            href={explore}
            onClick={() => {
              setOpen(false);
              onDone?.();
            }}
            className="flex items-center justify-between px-3 h-10 mt-1 border-t border-rule font-serif text-[14px] font-semibold text-claret hover:bg-panel"
          >
            {d.site.search.inExplore}
            <Icon size={18} name="arrow_forward" />
          </Link>
        </div>
      )}
    </div>
  );
}
