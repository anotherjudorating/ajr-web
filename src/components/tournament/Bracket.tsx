"use client";

import Link from "@/components/Link";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Flag } from "@/components/Flag";
import { isUpset } from "@/components/rankings/Changes";
import { useI18n } from "@/i18n/client";
import type { CompetitionContest, Slot as Place } from "@/lib/api";
import { roundCode, shortName, signed } from "@/lib/format";

// The main rounds, the first to the final; their columns' titles are the codes (as
// everywhere on the site: the fractions of the final), the final written out.
const MAIN = ["1/64", "1/32", "1/16", "1/8", "1/4", "1/2", "F"];

type Slot =
  | { kind: "contest"; contest: CompetitionContest }
  | { kind: "bye"; id: number; name: string; country: string | null }
  | { kind: "next"; places: Place[] } // both athletes known, not fought: their chances
  | { kind: "likely"; places: Place[] } // not known yet: the likeliest athletes
  | { kind: "open" };

// The bracket from its places (ajr/rating/chances.py): every contest by its number,
// the rounds still to come with who is likely in them.
function fromPlaces(places: Place[], contests: CompetitionContest[]): { cols: { code: string; slots: Slot[] }[]; side: (code: string) => Slot[] } {
  const byNumber = new Map<number, Place[]>();
  for (const p of places) byNumber.set(p.fight_no, [...(byNumber.get(p.fight_no) ?? []), p]);
  const contest = new Map(contests.map((c) => [c.contest_id, c]));
  // the first round: the contests of the earliest stage
  const earliest = MAIN.find((code) => places.some((p) => p.round === code));
  const firstRoundLast = Math.max(...places.filter((p) => p.round === earliest).map((p) => p.fight_no));
  // a contest's two athletes as the bracket has them: the one from the contest above on
  // top (as a contest fought: white, the upper one), not the likelier
  const before = (id: number, number: number) => Math.max(-1, ...places.filter((p) => p.athlete_id === id && p.fight_no < number).map((p) => p.fight_no));
  const inOrder = (rows: Place[], number: number) => [...rows].sort((a, b) => before(a.athlete_id, number) - before(b.athlete_id, number));
  const slotOf = (rows: Place[] | undefined, number: number): Slot => {
    if (!rows?.length) return { kind: "open" };
    const fought = rows.find((r) => r.contest_id !== null && contest.has(r.contest_id));
    if (fought) return { kind: "contest", contest: contest.get(fought.contest_id!)! };
    const sure = rows.filter((r) => r.here >= 0.999);
    if (sure.length === 1 && rows.length === 1 && number <= firstRoundLast)
      return { kind: "bye", id: sure[0].athlete_id, name: shortName(sure[0].family_name, sure[0].given_name), country: sure[0].country };
    if (sure.length === 2) return { kind: "next", places: inOrder(sure, number) };
    return { kind: "likely", places: inOrder(rows.slice(0, 2), number) };
  };
  const numbers = [...byNumber.keys()].sort((a, b) => a - b);
  const roundOf = (n: number) => byNumber.get(n)![0].round;
  const cols = MAIN.filter((code) => numbers.some((n) => roundOf(n) === code)).map((code) => ({
    code,
    slots: numbers.filter((n) => roundOf(n) === code).map((n) => slotOf(byNumber.get(n), n)),
  }));
  const side = (code: string) => numbers.filter((n) => roundOf(n) === code).map((n) => slotOf(byNumber.get(n), n));
  return { cols, side };
}

const sides = (c: CompetitionContest) => [
  { id: c.white_id, name: shortName(c.white_family_name, c.white_given_name), country: c.white_country, chance: c.white_chance },
  { id: c.blue_id, name: shortName(c.blue_family_name, c.blue_given_name), country: c.blue_country, chance: c.blue_chance },
];

// The bracket's columns, each a list of slots in the bracket's order: from the
// latest round played back, by who met whom (an athlete without a contest in a round
// came through a bye), and on to the final with the slots still to be fought.
// A weight fought as a bracket (not a pool of a few athletes, round robin).
export const hasBracket = (contests: CompetitionContest[]) => contests.some((c) => MAIN.includes(roundCode(c.round)));

function columns(contests: CompetitionContest[]): { code: string; slots: Slot[] }[] {
  const byRound = new Map<string, CompetitionContest[]>();
  for (const c of contests) {
    const code = roundCode(c.round);
    if (MAIN.includes(code)) byRound.set(code, [...(byRound.get(code) ?? []), c]);
  }
  const played = MAIN.filter((code) => byRound.has(code));
  if (!played.length) return [];
  const last = played.at(-1)!;
  const cols: { code: string; slots: Slot[] }[] = [{ code: last, slots: byRound.get(last)!.map((contest) => ({ kind: "contest", contest })) }];
  // back from the latest round: each slot's two athletes, and how each got there
  for (let i = MAIN.indexOf(last) - 1; i >= MAIN.indexOf(played[0]); i--) {
    const earlier = byRound.get(MAIN[i]) ?? [];
    const slots: Slot[] = [];
    for (const s of cols[0].slots) {
      if (s.kind !== "contest") {
        slots.push({ kind: "open" }, { kind: "open" });
        continue;
      }
      for (const side of sides(s.contest)) {
        const before = earlier.find((c) => c.white_id === side.id || c.blue_id === side.id);
        slots.push(before ? { kind: "contest", contest: before } : { kind: "bye", ...side });
      }
    }
    cols.unshift({ code: MAIN[i], slots });
  }
  // on to the final: the slots still to be fought, half as many each round
  let size = 2 ** Math.ceil(Math.log2(Math.max(cols.at(-1)!.slots.length, 1)));
  for (let i = MAIN.indexOf(last) + 1; i < MAIN.length; i++) {
    size = Math.max(1, size / 2);
    cols.push({ code: MAIN[i], slots: Array.from({ length: size }, () => ({ kind: "open" }) as Slot) });
  }
  return cols;
}

const pct = (p: number) => (p < 0.01 ? "<1%" : p > 0.99 ? ">99%" : `${Math.round(p * 100)}%`);

function Box({ slot }: { slot: Slot }) {
  const { d, f } = useI18n();
  const words = d.tournament.contests;
  if (slot.kind === "next") {
    const id = slot.places.find((p) => p.contest_id !== null)?.contest_id;
    return (
      <Link href={id ? `/contests/${id}` : "#"} className="block h-[58px] sm:h-[50px] border border-ink/40 bg-paper text-[13px] sm:text-[12px] hover:border-ink" title={words.nextTitle}>
        {slot.places.map((p) => (
          <div key={p.athlete_id} className="h-7 sm:h-6 px-2 flex items-center gap-1.5 text-ink">
            <Flag ioc={p.country} />
            <span className="truncate">{shortName(p.family_name, p.given_name)}</span>
            <span className="ml-auto w-10 pr-1 text-right tabular-nums text-muted">{pct(p.wins)}</span>
            <span className="w-4 text-center text-muted">—</span>
            <span className="w-9 text-right text-muted">—</span>
          </div>
        ))}
      </Link>
    );
  }
  if (slot.kind === "likely")
    return (
      <div className="h-[58px] sm:h-[50px] border border-dashed border-rule text-[13px] sm:text-[12px] text-muted overflow-hidden" title={words.likelyTitle}>
        {slot.places.slice(0, 2).map((p) => (
          <div key={p.athlete_id} className="h-7 sm:h-6 px-2 flex items-center gap-1.5">
            <span className="opacity-60">
              <Flag ioc={p.country} />
            </span>
            <span className="truncate">{shortName(p.family_name, p.given_name)}</span>
            <span className="ml-auto w-10 pr-1 text-right tabular-nums">{pct(p.wins)}</span>
            <span className="w-4 text-center">—</span>
            <span className="w-9 text-right">—</span>
          </div>
        ))}
      </div>
    );
  if (slot.kind === "open") return <div className="h-[58px] sm:h-[50px] border border-dashed border-rule bg-paper/40" aria-label={words.toBeFought} />;
  if (slot.kind === "bye")
    return (
      // no contest to open: the athlete's page
      <Link href={`/athletes/${slot.id}`} className="block h-[58px] sm:h-[50px] border border-rule bg-paper text-[13px] sm:text-[12px] hover:border-ink">
        <div className="h-7 sm:h-6 px-2 flex items-center gap-1.5 font-semibold">
          <Flag ioc={slot.country} />
          <span className="truncate">{slot.name}</span>
        </div>
        <div className="h-7 sm:h-6 px-2 flex items-center text-muted" title={words.bye}>—</div>
      </Link>
    );
  const c = slot.contest;
  const winner = sides(c).find((s) => s.id === c.winner_id);
  const upset = c.real_fight && winner?.chance != null && isUpset(true, winner.chance);
  return (
    // an upset: the chances in colour, as the contests' list shows them on a phone
    <Link href={`/contests/${c.contest_id}`} className="block h-[58px] sm:h-[50px] border border-rule bg-paper text-[13px] sm:text-[12px] hover:border-ink">
      {sides(c).map((s, i) => {
        const won = s.id === c.winner_id;
        const before = i === 0 ? c.white_score_before : c.blue_score_before;
        const after = i === 0 ? c.white_score_after : c.blue_score_after;
        const change = before === null || after === null ? null : after - before;
        return (
          <div key={s.id} className={`h-7 sm:h-6 px-2 flex items-center gap-1.5 tabular-nums ${won ? "font-semibold text-ink" : "text-muted"}`}>
            <Flag ioc={s.country} />
            <span className="truncate flex-1">{s.name}</span>
            {c.real_fight && s.chance !== null && <span className={`w-10 pr-1 text-right ${upset ? (won ? "text-gain" : "text-drop font-semibold") : ""}`} title={upset ? words.anUpset : undefined}>{f.formatChance(s.chance, 0)}</span>}
            {/* a walkover: the one who did not fight WO, no rating change */}
            {c.real_fight || won ? (
              <span className={`w-4 text-center font-bold ${won ? "text-gain" : "text-drop"}`}>{won ? words.win : words.loss}</span>
            ) : (
              <span className="w-4 text-center text-[10px] font-bold text-muted" title={words.walkoverTitle}>
                {words.walkoverCode}
              </span>
            )}
            <span className={`w-9 text-right font-semibold ${change === null ? "text-muted font-normal" : change >= 0 ? "text-gain" : "text-drop"}`}>
              {change === null ? "—" : signed(change)}
            </span>
          </div>
        );
      })}
    </Link>
  );
}

// The contests as a bracket: the main rounds left to right, each slot level with the
// two it comes from and joined to them by lines; the repechage and the bronze medal
// contests under them. A weight under way: the rounds to come as empty slots.
// a slot of the first round, its gap included, and a round's width: on a phone bigger
// boxes and more room between them (the --row and --col of the bracket's box)
const ROW = "var(--row)";
const MIN_ZOOM = 0.3; // a bracket of 64 on a phone's width
const clampZoom = (z: number) => Math.min(1, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
const POOLS = ["A", "B", "C", "D"];
export function Bracket({ contests, places = [] }: { contests: CompetitionContest[]; places?: Place[] }) {
  const { d, t } = useI18n();
  const built = places.length ? fromPlaces(places, contests) : null;
  const cols = built ? built.cols : columns(contests);
  const side = (code: string): Slot[] =>
    built ? built.side(code) : contests.filter((c) => roundCode(c.round) === code).map((contest) => ({ kind: "contest", contest }));
  // the first round on a power of two (under way, its byes are not known yet: its
  // slots in order, and no lines from it into the next round)
  const rows = 2 ** Math.ceil(Math.log2(Math.max(cols[0]?.slots.length ?? 1, 1)));
  const exact = rows === cols[0]?.slots.length;
  // the IJF's pools A to D: the quarters of the bracket, up to the quarter-finals
  const quarter = cols.findIndex((col) => col.code === "1/4");
  // (under way, the first round's places are not known: no pools)
  const pools = exact && quarter >= 0 && rows >= 4 ? POOLS : [];
  const template = `14px repeat(${cols.length}, minmax(var(--col), 1fr))`;
  const width = `calc(14px + ${cols.length} * (var(--col) + 16px))`;
  // the rounds' row stays on top of the page; on a narrow screen the bracket scrolls
  // sideways in its box, and the row follows it
  const head = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // wider than its box: a hand over it, to drag it
  const [wide, setWide] = useState(false);
  const measure = useCallback(() => {
    const el = body.current;
    if (el) setWide(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  // a mouse drags the bracket sideways; a drag is not a click on the box under it
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const moved = useRef(false);
  // the repechage and the bronze medal contests in the first two rounds' columns, where
  // the bracket opens: each repechage's winner goes on to the bronze level with it
  const repColumn = 0;
  const brColumn = Math.min(repColumn + 1, cols.length - 1);
  const rep = side("REP");
  const br = side("BR");
  const medalRows = Math.max(rep.length, br.length, 2);
  const open: Slot = { kind: "open" };
  // the scale: two fingers on the bracket (a phone sees a few rounds at once at its full
  // size), a trackpad's pinch or Ctrl and the wheel on a computer; the whole bracket,
  // its text too, about the point between the fingers (or
  // under the pointer), as a map. Its box scrolls both ways and keeps its height (the
  // full bracket's, a screen at most) whatever the scale.
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  // scaled by a transform (Safari's zoom shrinks the boxes but not their text): the
  // content at its full width, and a box of its scaled size around it to scroll
  const zoomed = zoom < 1;
  const scaled = zoomed ? { width, transform: `scale(${zoom})`, transformOrigin: "0 0" } : undefined;
  const content = useRef<HTMLDivElement>(null);
  // the rounds' row: its text at full size whatever the scale, its columns over the
  // bracket's (their widths and gaps scaled)
  const roundsRow = (z: number) =>
    z < 1
      ? { gridTemplateColumns: `${14 * z}px repeat(${cols.length}, calc(var(--col) * ${z}))`, columnGap: `${16 * z}px`, width: `calc((${width}) * ${z})` }
      : { gridTemplateColumns: template, columnGap: "16px", minWidth: width };
  // for the pinch's handlers, attached once
  const rowAt = useRef(roundsRow);
  useLayoutEffect(() => {
    rowAt.current = roundsRow;
  });
  const [natural, setNatural] = useState<number | null>(null);
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setNatural(el.offsetHeight)); // a transform leaves it as laid out
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // the point to keep in place: on the screen, and the bracket's point under it
  const anchor = useRef<{ x: number; y: number; left: number; top: number; zoom: number } | null>(null);
  // the scale on the screen: a pinch sends several moves a frame, each before the
  // last one is drawn; the point under the fingers is taken once, at the drawn scale
  const drawn = useRef(zoom);
  const zoomAt = useCallback((next: number, x: number, y: number) => {
    const el = body.current;
    const z = clampZoom(next);
    if (!el || z === zoomRef.current) return;
    if (anchor.current) Object.assign(anchor.current, { x, y });
    else {
      const box = el.getBoundingClientRect();
      anchor.current = { x, y, left: el.scrollLeft + x - box.left, top: el.scrollTop + y - box.top, zoom: drawn.current };
    }
    zoomRef.current = z;
    setZoom(z);
  }, []);
  useLayoutEffect(() => {
    const el = body.current;
    const a = anchor.current;
    anchor.current = null;
    drawn.current = zoom;
    if (el && a) {
      const ratio = zoom / a.zoom;
      const box = el.getBoundingClientRect();
      el.scrollLeft = a.left * ratio - (a.x - box.left);
      el.scrollTop = a.top * ratio - (a.y - box.top);
    }
    measure();
  }, [zoom, measure]);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    // a pinch on a phone: drawn by a transform while the fingers move (Safari owns the
    // box's scroll under the fingers and undoes any set then), the scale and the
    // scroll set once they are lifted. The bracket's point under the fingers at the
    // start (in its full-size units) stays under them.
    let pinch: { distance: number; zoom: number; point: { x: number; y: number }; origin: { x: number; y: number }; to: number; at: readonly [number, number] } | null = null;
    // the bracket's box and the rounds' row above it (the same columns: scaled alike,
    // the row only sideways)
    const preview = () => el.firstElementChild as HTMLElement | null;
    const row = () => head.current?.firstElementChild as HTMLElement | null;
    const distance = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const middle = (e: TouchEvent) => [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2] as const;
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault(); // two fingers here are the bracket's: not the page's zoom, nor Safari's tabs
      const box = el.getBoundingClientRect();
      const [x, y] = middle(e);
      // the point in the box's content (the scaled size), and in full-size units
      const origin = { x: el.scrollLeft + x - box.left, y: el.scrollTop + y - box.top };
      const z = zoomRef.current;
      pinch = { distance: distance(e), zoom: z, origin, point: { x: origin.x / z, y: origin.y / z }, to: z, at: [x, y] };
    };
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault(); // the bracket's zoom, not the page's
      pinch.to = clampZoom((pinch.zoom * distance(e)) / pinch.distance);
      pinch.at = middle(e);
      const box = el.getBoundingClientRect();
      const ratio = pinch.to / pinch.zoom;
      const target = preview();
      // the point follows the fingers, but no further than the scroll can go once they
      // lift: the bracket stops at its edges, as it will stand
      const edge = (point: number, at: number, size: number, view: number) => {
        const scroll = point * ratio - at;
        return scroll - Math.min(Math.max(scroll, 0), Math.max(0, size * ratio - view));
      };
      const shift = {
        x: pinch.at[0] - box.left + el.scrollLeft - pinch.origin.x + edge(pinch.origin.x, pinch.at[0] - box.left, target?.offsetWidth ?? 0, el.clientWidth),
        y: pinch.at[1] - box.top + el.scrollTop - pinch.origin.y + edge(pinch.origin.y, pinch.at[1] - box.top, target?.offsetHeight ?? 0, el.clientHeight),
      };
      if (target) {
        target.style.transformOrigin = `${pinch.origin.x}px ${pinch.origin.y}px`;
        target.style.transform = `translate(${shift.x}px, ${shift.y}px) scale(${ratio})`;
      }
      const rounds = row();
      if (rounds) {
        Object.assign(rounds.style, rowAt.current(Math.min(pinch.to, 0.999)), { transform: `translateX(${pinch.origin.x * (1 - ratio) + shift.x}px)` });
      }
    };
    const end = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const p = pinch;
      pinch = null;
      for (const target of [preview(), row()]) {
        if (!target) continue;
        target.style.transform = "";
        target.style.transformOrigin = "";
      }
      const rounds = row();
      if (rounds) Object.assign(rounds.style, { width: "", minWidth: "", columnGap: "", gridTemplateColumns: "" }, rowAt.current(p.to));
      if (p.to === zoomRef.current) return;
      // the full-size point under the fingers now: as drawn by the scroll set after
      anchor.current = { x: p.at[0], y: p.at[1], left: p.point.x * p.zoom, top: p.point.y * p.zoom, zoom: p.zoom };
      zoomRef.current = p.to;
      setZoom(p.to);
    };
    // a trackpad's pinch (and Ctrl with the wheel) comes as a wheel with Ctrl held
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomAt(zoomRef.current * Math.exp(-e.deltaY / 100), e.clientX, e.clientY);
    };
    // Safari's own gesture events: on a Mac's trackpad its pinch; on an iPhone they come
    // with the touches, which zoom already (both would fight), so only kept from the page
    let gestureFrom = 1;
    const gestureStart = (e: Event) => {
      e.preventDefault();
      gestureFrom = zoomRef.current;
    };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      if (pinch) return;
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      zoomAt(gestureFrom * g.scale, g.clientX, g.clientY);
    };
    el.addEventListener("gesturestart", gestureStart);
    el.addEventListener("gesturechange", gestureChange);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("gesturestart", gestureStart);
      el.removeEventListener("gesturechange", gestureChange);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [zoomAt]);
  return (
    // no node of the bracket anchors the page's scroll: a zoom moves them all
    <div className="mt-4 [--row:76px] [--col:256px] sm:[--row:58px] sm:[--col:232px] [overflow-anchor:none]">
      <div className="pb-2">
        <div className="sticky top-[84px] md:top-16 z-20 bg-paper border-b border-rule">
          <div ref={head} className="overflow-hidden">
            <div className="grid h-8 items-center" style={roundsRow(zoom)}>
              <span />
              {cols.map((col) => (
                <div key={col.code} className="text-[11px] font-semibold uppercase tracking-wider text-muted whitespace-nowrap">
                  {col.code === "F" ? d.common.rounds.F : col.code}
                </div>
              ))}
            </div>
          </div>
        </div>
        <div
          ref={body}
          className="overflow-auto overscroll-contain"
          onScroll={(e) => {
            if (head.current) head.current.scrollLeft = e.currentTarget.scrollLeft;
          }}
          // a mouse's press selects no text: it may be a drag
          onMouseDown={(e) => {
            if (e.button === 0) e.preventDefault();
          }}
          onPointerDown={(e) => {
            if (e.pointerType !== "mouse" || e.button !== 0) return;
            drag.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop, moved: false };
            moved.current = false;
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (!d.moved && Math.hypot(dx, dy) < 5) return;
            if (!d.moved) {
              d.moved = moved.current = true;
              window.getSelection()?.removeAllRanges();
              e.currentTarget.setPointerCapture(e.pointerId);
              e.currentTarget.style.cursor = "grabbing";
            }
            e.currentTarget.scrollLeft = d.left - dx;
            e.currentTarget.scrollTop = d.top - dy;
          }}
          onPointerUp={(e) => {
            drag.current = null;
            e.currentTarget.style.cursor = wide ? "grab" : "";
          }}
          onPointerCancel={(e) => {
            drag.current = null;
            e.currentTarget.style.cursor = wide ? "grab" : "";
          }}
          onClickCapture={(e) => {
            if (moved.current) {
              e.preventDefault();
              e.stopPropagation();
              moved.current = false;
            }
          }}
          onDragStart={(e) => e.preventDefault()}
          style={{ cursor: wide ? "grab" : undefined, height: natural ? `min(${natural}px, calc(100svh - 160px))` : undefined, touchAction: "pan-x pan-y", overflowAnchor: "none" }}
        >
        <div style={zoomed && natural ? { width: `calc((${width}) * ${zoom})`, height: natural * zoom } : undefined}>
        <div ref={content} style={scaled}>
        <div className="grid gap-x-4 mt-2" style={{ gridTemplateColumns: template, gridTemplateRows: `repeat(${rows}, ${ROW})`, minWidth: width }}>
          {pools.map((pool, p) => (
            <Fragment key={pool}>
              {/* the pool: a band behind its rounds, its letter at the left */}
              <div
                aria-hidden
                className={`-mr-2 ${p % 2 ? "" : "bg-panel/50"} ${p ? "border-t border-rule" : ""}`}
                style={{ gridColumn: `1 / ${quarter + 3}`, gridRow: `${(p * rows) / 4 + 1} / span ${rows / 4}` }}
              />
              <div
                className="flex items-center justify-center text-[11px] font-bold text-muted"
                style={{ gridColumn: 1, gridRow: `${(p * rows) / 4 + 1} / span ${rows / 4}` }}
                title={t(d.tournament.contests.pool, { letter: pool })}
              >
                {pool}
              </div>
            </Fragment>
          ))}
          {cols.map((col, c) =>
            col.slots.map((slot, i) => {
              const span = rows / col.slots.length;
              const joined = c > 0 && (c > 1 || exact);
              return (
                <div key={`${c}-${i}`} className="relative z-10 flex items-center" style={{ gridColumn: c + 2, gridRow: `${i * span + 1} / span ${span}` }}>
                  {joined && (
                    <>
                      {/* from the two slots before: their stubs and the line joining them */}
                      <span aria-hidden className="absolute -left-4 w-2 border-y border-r border-muted/60" style={{ top: "25%", bottom: "25%" }} />
                      <span aria-hidden className="absolute -left-2 w-2 top-1/2 border-t border-muted/60" />
                    </>
                  )}
                  <div className="w-full">
                    <Box slot={slot} />
                  </div>
                </div>
              );
            }),
          )}
        </div>
        {/* the repechage and the bronze medal contests, scrolling with the bracket */}
        <div
          className="grid gap-x-4 mt-6 pt-2 border-t border-rule"
          style={{ gridTemplateColumns: template, gridTemplateRows: `24px repeat(${medalRows}, ${ROW})`, minWidth: width }}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted self-center" style={{ gridColumn: repColumn + 2, gridRow: 1 }}>
            {d.common.rounds.REP}
          </div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted self-center" style={{ gridColumn: brColumn + 2, gridRow: 1 }}>
            {d.common.results.bronze}
          </div>
          {Array.from({ length: medalRows }, (_, i) => (
            <Fragment key={i}>
              <div className="flex items-center" style={{ gridColumn: repColumn + 2, gridRow: i + 2 }}>
                <div className="w-full">
                  <Box slot={rep[i] ?? open} />
                </div>
              </div>
              <div className="relative flex items-center" style={{ gridColumn: brColumn + 2, gridRow: i + 2 }}>
                {/* from the repechage: its winner fights for the bronze */}
                {brColumn > repColumn && <span aria-hidden className="absolute -left-4 w-4 top-1/2 border-t border-muted/60" />}
                <div className="w-full">
                  <Box slot={br[i] ?? open} />
                </div>
              </div>
            </Fragment>
          ))}
        </div>
        </div>
        </div>
        </div>
      </div>
    </div>
  );
}

