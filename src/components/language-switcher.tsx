"use client";

import { usePathname, useRouter } from "next/navigation";
import { ChevronDownIcon, GlobeIcon } from "lucide-react";
import { localeNames } from "@anyfile/i18n";

import { PUBLISHED_LOCALES, type PublishedLocale } from "@/i18n/config";

export function LanguageSwitcher({ locale, label }: { locale: PublishedLocale; label: string }) {
  const pathname = usePathname();
  const router = useRouter();

  return (
    <label className="relative inline-flex h-8 items-center">
      <span className="sr-only">{label}</span>
      <GlobeIcon
        className="pointer-events-none absolute left-2.5 size-3.5 text-background/65"
        aria-hidden="true"
      />
      <select
        className="h-8 cursor-pointer appearance-none rounded-full border border-background/15 bg-background/5 pr-7 pl-7.5 text-xs font-medium text-background/85 transition-colors outline-none hover:border-background/25 hover:bg-background/10 hover:text-background focus-visible:ring-2 focus-visible:ring-ring"
        value={locale}
        aria-label={label}
        onChange={(event) => {
          const nextLocale = event.currentTarget.value as PublishedLocale;
          const nextPath = pathname.replace(/^\/(?:en|zh-CN)(?=\/|$)/, `/${nextLocale}`);
          // Soft navigation keeps the mounted /view workspace (same document),
          // so the opened file and loaded tree survive the language switch.
          router.replace(`${nextPath}${window.location.search}${window.location.hash}`);
        }}
      >
        {PUBLISHED_LOCALES.map((candidate) => (
          <option key={candidate} value={candidate} className="bg-foreground text-background">
            {localeNames[candidate]}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        className="pointer-events-none absolute right-2.5 size-3.5 text-background/65"
        aria-hidden="true"
      />
    </label>
  );
}
