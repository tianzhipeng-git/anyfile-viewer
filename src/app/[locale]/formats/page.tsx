import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRightIcon, ArrowUpRightIcon } from "lucide-react";

import { FormatsDirectory } from "@/components/formats-directory";
import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { isPublishedLocale, localePath, siteUrl } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { getFormatMatrix } from "@/lib/format-matrix";
import { localizedPageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isPublishedLocale(locale)) return {};
  const dictionary = await getDictionary(locale);
  return localizedPageMetadata({
    locale,
    path: "/formats",
    title: dictionary.formatsDirectory.metaTitle,
    description: dictionary.formatsDirectory.metaDescription,
  });
}

export default async function FormatsIndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isPublishedLocale(locale)) notFound();

  const dictionary = await getDictionary(locale);
  const copy = dictionary.formatsDirectory;
  const { summary, categories, rows } = getFormatMatrix(locale);
  const absolute = (path: string) => new URL(localePath(locale, path), siteUrl()).toString();

  const stats = [
    { label: copy.statFormats, value: summary.totalFormats },
    { label: copy.statExtensions, value: summary.totalExtensions },
    { label: copy.statPlugins, value: summary.totalPlugins },
    { label: copy.statAgentExtract, value: summary.agentExtractFormats },
  ];

  return (
    <>
      <JsonLd
        value={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: dictionary.common.home, item: absolute("/") },
            { "@type": "ListItem", position: 2, name: dictionary.nav.formats, item: absolute("/formats") },
          ],
        }}
      />
      <section className="bg-background py-12 sm:py-16">
        <div className="content-shell flex flex-col gap-8">
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink render={<Link href={localePath(locale)} />}>
                  {dictionary.common.home}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{dictionary.nav.formats}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>

          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="flex max-w-3xl flex-col gap-4">
              <p className="text-sm font-semibold text-primary">{copy.eyebrow}</p>
              <h1 className="display-title text-4xl sm:text-5xl">{copy.title}</h1>
              <p className="text-lg leading-7 text-muted-foreground">{copy.description}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button nativeButton={false} render={<IsolationBoundaryLink href={localePath(locale, "/view")} />}>
                {dictionary.common.openFile}
                <ArrowUpRightIcon data-icon="inline-end" />
              </Button>
              <Button nativeButton={false} variant="outline" render={<Link href={localePath(locale, "/agent")} />}>
                {copy.agentGuideCta}
                <ArrowRightIcon data-icon="inline-end" />
              </Button>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-xl border bg-muted/40 px-4 py-3">
                <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                <dd className="mt-1 text-2xl font-semibold tracking-tight">{stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="flex-1 bg-muted py-10 sm:py-14">
        <div className="content-shell">
          <FormatsDirectory locale={locale} categories={categories} rows={rows} copy={copy} />
        </div>
      </section>
    </>
  );
}
