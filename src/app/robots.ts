import type { MetadataRoute } from "next";

import { DEFAULT_LANG, localePath, PUBLISHED } from "@/i18n/locales";
import { SITE } from "@/lib/seo";

// What crawlers may fetch. Every page a crawler opens for the first time after a
// data change costs a render and database calls, so the endless or low-value URLs
// are closed: single contests (230 thousand), past days' tables, filtered lists, the
// site's own API (a head-to-head pair is open: the pages of pairs that have met are
// indexed). Search and answer bots (Googlebot, Bingbot, OAI-SearchBot,
// Claude-SearchBot, PerplexityBot) follow the first group; bots that only collect
// training data get the cached core of the site (two of them, among the heaviest on
// 2026-11-10, slowly); the SEO tools' link crawlers get nothing: half of the site's
// traffic on 2026-11-10 and still ~150 MB a day each at a page every 10 s, no visitors.
// Amazon's search bot and the answer bots are left be.
export default function robots(): MetadataRoute.Robots {
  // each closed path once a published language ("/contests/", "/ru/contests/")
  const inEveryLanguage = (paths: string[]) => PUBLISHED.flatMap((locale) => paths.map((path) => localePath(locale.code, path)));
  // head-to-head in the other languages: endless pairs, six times over (OAI-SearchBot fetched ~50
  // thousand a day in November 2026), the English pairs are enough for search
  const otherLanguages = PUBLISHED.filter((locale) => locale.code !== DEFAULT_LANG).map((locale) => localePath(locale.code, "/head-to-head"));
  const closed = ["/api/", ...inEveryLanguage(["/contests/", "/rankings/*/20", "/explore/*?"]), ...otherLanguages];
  const core = [...closed, ...inEveryLanguage(["/athletes/", "/tournaments/", "/explore/", "/head-to-head"])]; // training bots: the core only
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: closed },
      { userAgent: ["AhrefsBot", "SemrushBot", "SERankingBacklinksBot", "MJ12bot", "DotBot"], disallow: "/" },
      // Meta's crawlers: ~40 thousand pages and ~1 GB a day in November 2026, no visitors from
      // Meta (its link previews, facebookexternalhit, are left be)
      { userAgent: ["meta-webindexer", "meta-externalagent"], disallow: "/" },
      {
        userAgent: ["GPTBot", "ClaudeBot", "CCBot", "Bytespider", "Amazonbot", "Applebot-Extended"],
        allow: "/",
        disallow: [...core],
      },
      {
        userAgent: ["ElevenlabsCrawler", "Reflectionbot"],
        allow: "/",
        disallow: [...core],
        crawlDelay: 10,
      },
    ],
    sitemap: `${SITE}/sitemap.xml`,
  };
}
