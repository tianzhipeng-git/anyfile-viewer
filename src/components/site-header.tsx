import { ArrowUpRightIcon } from "lucide-react";

import { getCategory } from "@/content";
import { SiteNavigation } from "@/components/site-navigation";
import { FeedbackTrigger } from "@/components/feedback/feedback-provider";
import { BrandMark } from "@/components/brand-mark";
import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { Button } from "@/components/ui/button";
import { LanguageSwitcher } from "@/components/language-switcher";
import { localePath, type PublishedLocale } from "@/i18n/config";
import type { AppDictionary } from "@/i18n/types";

export function SiteHeader({ locale, dictionary }: { locale: PublishedLocale; dictionary: AppDictionary }) {
  const formatGroups = [
    { label: dictionary.nav.media, categories: [["images-video", "JPG · PNG · MP4 · MP3"], ["360-cameras", "INSV · INSP · 360 · OSV"]] },
    { label: dictionary.nav.reading, categories: [["documents", "PDF · DOCX · XLSX · PPTX"], ["ebooks", "EPUB · MOBI · FB2 · CBZ"]] },
    { label: dictionary.nav.designEngineering, categories: [["graphic-design", "PSD · PSB · AI · PXD"], ["3d-models", "GLB · glTF · OBJ · STL"], ["engineering", "DWG · DXF · STEP · IGES"]] },
    { label: dictionary.nav.dataDevelopment, categories: [["code-data", "CSV · JSON · Parquet · SQLite"], ["developer-artifacts", "TXT · XML · WASM · NPY"]] },
  ].map(({ label, categories }) => ({
    label,
    links: categories.map(([slug, formats]) => ({
      href: localePath(locale, `/categories/${slug}`),
      label: getCategory(slug, locale)!.name,
      formats,
    })),
  }));

  const capabilityLinks = [
    { href: localePath(locale, "/agent"), label: dictionary.nav.agent },
    { href: localePath(locale, "/integrations"), label: dictionary.nav.integrations },
  ];

  const formatsIndex = {
    href: localePath(locale, "/formats"),
    label: dictionary.nav.allFormats,
    description: dictionary.nav.allFormatsDescription,
  };

  return (
    <header className="sticky top-0 z-20 border-b border-background/10 bg-foreground/95 text-background backdrop-blur-md">
      <div className="content-shell flex h-14 items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <IsolationBoundaryLink
            href={localePath(locale)}
            aria-label={`Anyfile ${dictionary.common.home}`}
            className="inline-flex h-8 shrink-0 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <BrandMark />
          </IsolationBoundaryLink>
          <span className="hidden h-4 w-px bg-background/15 lg:block" aria-hidden="true" />
          <div className="hidden items-center gap-1 lg:flex">
            <SiteNavigation
              mode="desktop"
              groups={formatGroups}
              formatsIndex={formatsIndex}
              capabilityLinks={capabilityLinks}
              label={dictionary.common.mainNavigation}
              formatsLabel={dictionary.nav.formats}
              menuLabel={dictionary.nav.menu}
            />
            <FeedbackTrigger
              variant="ghost"
              showIcon={false}
              className="h-8 rounded-full px-3 text-sm font-medium text-background/75 hover:bg-background/10 hover:text-background"
            />
            <PwaInstallButton dictionary={dictionary.pwa} />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <LanguageSwitcher locale={locale} label={dictionary.common.language} />
          <Button
            nativeButton={false}
            size="sm"
            className="h-8 rounded-full px-3.5 text-xs font-medium"
            render={<IsolationBoundaryLink href={localePath(locale, "/view")} />}
          >
            {dictionary.common.openFile}
            <ArrowUpRightIcon data-icon="inline-end" />
          </Button>
          <SiteNavigation
            mode="mobile"
            groups={formatGroups}
            formatsIndex={formatsIndex}
            capabilityLinks={capabilityLinks}
            label={dictionary.common.mainNavigation}
            formatsLabel={dictionary.nav.formats}
            menuLabel={dictionary.nav.menu}
          />
        </div>
      </div>
    </header>
  );
}
