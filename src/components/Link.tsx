"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";

import { useLang } from "@/i18n/client";
import { localePath } from "@/i18n/locales";

// next/link with the page's language in front of the path: href="/rankings/men-73"
// opens /ru/rankings/men-73 on a Russian page and /rankings/men-73 on an English one.
// The only place next/link is imported (eslint no-restricted-imports); every link to
// a page of the site goes through here, so a path is written once, without a prefix.
// No prefetch unless a link asks for it: a page loaded the data of every link it showed
// in advance, and those requests are not cached at the edge (each one a render and
// bandwidth on Render): in December 2026 bots that ran the pages sent 24 thousand a day
// for two links of the menu alone. A click asks for that one page.
export default function Link({ href, prefetch = false, ...rest }: ComponentProps<typeof NextLink>) {
  const lang = useLang();
  return <NextLink href={typeof href === "string" ? localePath(lang, href) : href} prefetch={prefetch} {...rest} />;
}
