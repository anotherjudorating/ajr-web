// Past weeks' tables as files in Cloudflare R2 (ajr-backend ajr/tables,
// docs/audits/2026-11-08-r2-tables-plan.md): one table a week, on Monday (a table barely
// moves between tournaments, and they end at weekends); a past week never changes
// unless the rating does, so the update job computes it once and the site reads the
// file instead of asking the database. A day's table is its week's Monday's. Each file
// is exactly what api.leaderboard / api.p4p / api.teams answer for that Monday. The
// manifest says the version (a hash of the rating settings), the Mondays covered and the
// generations (a week computed again gets a new file name, as files are cached a year
// at the edge).
//
// Anything missing — AJR_DATA_URL unset, the manifest or a file not there, R2 switched
// off by its kill switch, a network error — returns null, and lib/api.ts asks the
// database as before. So unsetting AJR_DATA_URL is the way back.

import { AwsClient } from "aws4fetch";
import { cacheLife } from "next/cache";

import type { CountryWeek } from "@/lib/api";
import type { Places } from "@/lib/places";

const DATA_URL = process.env.AJR_DATA_URL; // https://data.anotherjudorating.com
// The server reads the bucket itself through R2's S3 endpoint when it has a read-only
// key (infra/render.tf): data.<domain> is behind the zone's Bot Fight Mode, which takes
// Render for a bot (403). Without the key, through DATA_URL as before; the links the
// pages show stay on DATA_URL either way.
const R2_ENDPOINT = process.env.AJR_R2_ENDPOINT; // https://<account>.r2.cloudflarestorage.com
const R2_BUCKET = process.env.AJR_R2_BUCKET;
const r2 =
  R2_ENDPOINT && R2_BUCKET && process.env.AJR_R2_ACCESS_KEY_ID && process.env.AJR_R2_SECRET_ACCESS_KEY
    ? new AwsClient({
        accessKeyId: process.env.AJR_R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.AJR_R2_SECRET_ACCESS_KEY,
        service: "s3",
        region: "auto",
      })
    : null;
const TIMEOUT_MS = 5000;

type ArchiveFile = { bytes: number; rows: number; sha256: string; updated_at: string };

type Manifest = {
  version: string;
  first_day: string;
  last_day: string;
  generations?: { from: string; g: number }[];
  settings?: Record<string, unknown>; // the rating's settings this version was computed with
  archive?: Record<string, ArchiveFile>; // the open-data files: name → size, rows, checksum
  readme?: string | null;
  license?: string;
};

async function get<T>(path: string): Promise<T | null> {
  if (!DATA_URL) return null;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const response = r2
      ? await r2.fetch(`${R2_ENDPOINT}/${R2_BUCKET}/${path}`, { signal })
      : await fetch(`${DATA_URL}/${path}`, { signal });
    if (!response.ok) {
      if (response.status !== 404) console.warn(`tables: ${path}: HTTP ${response.status}`);
      return null;
    }
    return (await response.json()) as T;
  } catch (error) {
    console.warn(`tables: ${path}: ${error}`);
    return null;
  }
}

// The manifest changes when a day is added or computed again: a few minutes in cache.
async function manifest(): Promise<Manifest | null> {
  "use cache: remote";
  cacheLife("manifest");
  return get<Manifest>("manifest.json");
}

// A file never changes (its name has the version and the generation).
async function file<T>(path: string): Promise<{ rows: T[] } | null> {
  "use cache: remote";
  cacheLife("tables");
  return get<{ rows: T[] }>(path);
}

// The Monday of a day's week, YYYY-MM-DD (the day itself on a Monday).
function monday(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function generation(m: Manifest, day: string): number {
  return Math.max(0, ...(m.generations ?? []).filter((g) => g.from <= day).map((g) => g.g));
}

// The rows of a past day's table from R2, or null (then the database answers).
// table: "rankings" (name: the weight's slug), "p4p" (men, women), "teams" (men, women, mixed).
export async function pastTable<T>(table: "rankings" | "p4p" | "teams", name: string, day: string): Promise<T[] | null> {
  if (!DATA_URL) return null;
  const m = await manifest();
  const week = monday(day);
  if (!m || week < m.first_day || week > m.last_day) return null; // this week's: the database
  const g = generation(m, week);
  const doc = await file<T>(`v/${m.version}/${table}/${name}/${week.slice(0, 4)}/${week}${g ? `.g${g}` : ""}.json`);
  return doc?.rows ?? null;
}

// The open-data archive (the /data page): the files with their full URLs, the README,
// the license and the formula's version and settings. Null without R2 or a manifest.
export type Archive = {
  version: string;
  settings: Record<string, unknown>;
  files: (ArchiveFile & { name: string; url: string })[];
  readme: string | null;
  license: string | null;
};

export async function archive(): Promise<Archive | null> {
  if (!DATA_URL) return null;
  const m = await manifest();
  if (!m?.archive || Object.keys(m.archive).length === 0) return null;
  return {
    version: m.version,
    settings: m.settings ?? {},
    files: Object.entries(m.archive).map(([name, file]) => ({
      name,
      url: `${DATA_URL}/archive/${m.version}/${name}`,
      ...file,
    })),
    readme: m.readme ? `${DATA_URL}/${m.readme}` : null,
    license: m.license ?? null,
  };
}

// An athlete's place every Monday (the tables job's places/<version>/athletes/<id>.json;
// lib/places.ts). The file changes every week: an hour in cache, here and at the edge.
export async function athletePlaces(id: number): Promise<Places | null> {
  if (!DATA_URL) return null;
  const m = await manifest();
  if (!m) return null;
  return placesFile(`places/${m.version}/athletes/${id}.json`);
}

// A nation's mixed rating and place every week (Sundays), the earliest first: the
// tables job's places/<version>/nations/<IOC>.json (the database keeps them no more);
// none when it is missing. An hour in cache, as an athlete's places.
export async function nationWeeks(ioc: string): Promise<CountryWeek[]> {
  if (!DATA_URL) return [];
  const m = await manifest();
  if (!m) return [];
  return nationFile(`places/${m.version}/nations/${ioc}.json`);
}

async function nationFile(path: string): Promise<CountryWeek[]> {
  "use cache: remote";
  cacheLife("hours");
  const doc = await get<{ weeks: [string, number, number][] }>(path);
  return (doc?.weeks ?? []).map(([day, place, rating]) => ({ day, place, rating }));
}

async function placesFile(path: string): Promise<Places | null> {
  "use cache: remote";
  cacheLife("hours");
  const doc = await get<Places>(path);
  return doc?.from ? { from: doc.from, weeks: doc.weeks } : null;
}
