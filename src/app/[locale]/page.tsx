import Link from "next/link";
import {
  ArrowRightIcon,
  Code2Icon,
  CpuIcon,
  FolderOpenIcon,
  GitForkIcon,
  LockKeyholeIcon,
  ScaleIcon,
  ShieldCheckIcon,
  TerminalIcon,
  ZapIcon,
} from "lucide-react";

import { CategoryCard } from "@/components/category-card";
import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import { JsonLd } from "@/components/json-ld";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { isPublishedLocale, localePath, siteUrl } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { getCategories } from "@/lib/catalog";

const principleIcons = [LockKeyholeIcon, ZapIcon, FolderOpenIcon];
const agentIcons = [TerminalIcon, CpuIcon, ShieldCheckIcon];
const openSourceIcons = [Code2Icon, GitForkIcon, ScaleIcon];
const agentToolNames = ["inspect", "read", "query", "render"] as const;

const agentQuickStartCode = `# Install the Skill for Claude Code, Codex, Cursor, or Gemini CLI
npx skills add tianzhipeng-git/anyfile-skills

# Or run the CLI directly
npx -y anyfile-cli inspect ./drawing.dwg
npx -y anyfile-cli render ./drawing.dwg --out preview.png`;

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: candidate } = await params;
  if (!isPublishedLocale(candidate)) return null;
  const dictionary = await getDictionary(candidate);
  const categories = getCategories(candidate);
  const pageUrl = new URL(localePath(candidate), siteUrl()).toString();

  return (
    <>
      <JsonLd value={{
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "WebSite", "@id": `${pageUrl}#website`, url: pageUrl, name: "Anyfile", description: dictionary.metadata.siteDescription, inLanguage: candidate },
          {
            "@type": "WebApplication", "@id": `${pageUrl}#application`, name: "Anyfile", url: pageUrl,
            description: dictionary.metadata.siteDescription, applicationCategory: "UtilitiesApplication",
            operatingSystem: "Any operating system with a supported web browser", browserRequirements: "JavaScript and local file access",
            inLanguage: candidate, isAccessibleForFree: true,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          },
        ],
      }} />

      <section className="bg-background py-16 sm:py-24">
        <div className="content-shell flex max-w-4xl flex-col items-center gap-6 text-center">
          <p className="text-sm font-semibold text-primary">{dictionary.home.localFirst}</p>
          <div className="flex flex-col gap-4">
            <h1 className="display-title text-5xl leading-none sm:text-7xl">{dictionary.home.title}</h1>
            <p className="mx-auto max-w-2xl text-lg leading-8 text-muted-foreground sm:text-2xl">{dictionary.home.description}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <Button nativeButton={false} size="lg" render={<IsolationBoundaryLink href={localePath(candidate, "/view")} />}>
              {dictionary.home.selectFile}<ArrowRightIcon data-icon="inline-end" />
            </Button>
            <Button nativeButton={false} size="lg" variant="outline" render={<Link href={localePath(candidate, "/formats")} />}>
              {dictionary.home.browse}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{dictionary.home.trust}</p>
        </div>
      </section>

      <section className="bg-foreground py-20 text-background">
        <div className="content-shell grid gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:items-center">
          <div className="flex flex-col gap-5">
            <p className="text-sm font-semibold text-primary">{dictionary.home.privacyEyebrow}</p>
            <h2 className="display-title text-4xl leading-tight sm:text-5xl">{dictionary.home.privacyTitle}</h2>
            <p className="max-w-xl text-lg leading-8 opacity-70">{dictionary.home.privacyDescription}</p>
          </div>
          <div className="grid gap-px overflow-hidden rounded-2xl bg-background/10 sm:grid-cols-3">
            {dictionary.home.principles.map(({ title, description }, index) => {
              const Icon = principleIcons[index];
              return (
                <div key={title} className="flex flex-col gap-5 bg-foreground p-7">
                  <Icon className="size-7 text-primary" aria-hidden="true" />
                  <div className="flex flex-col gap-2">
                    <h3 className="text-lg font-semibold">{title}</h3>
                    <p className="text-sm leading-6 opacity-65">{description}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section id="formats" className="bg-muted py-20 sm:py-24">
        <div className="content-shell flex flex-col gap-10">
          <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
            <div className="flex max-w-2xl flex-col gap-3">
              <p className="text-sm font-semibold text-primary">{dictionary.home.formatsEyebrow}</p>
              <h2 className="display-title text-4xl sm:text-5xl">{dictionary.home.formatsTitle}</h2>
              <p className="text-lg leading-7 text-muted-foreground">{dictionary.home.formatsDescription}</p>
            </div>
            <Button nativeButton={false} variant="outline" render={<Link href={localePath(candidate, "/formats")} />}>
              {dictionary.home.browseAllFormats}
              <ArrowRightIcon data-icon="inline-end" />
            </Button>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {categories.map((category) => (
              <CategoryCard key={category.slug} category={category} locale={candidate} browseLabel={dictionary.home.browseCount} />
            ))}
          </div>
        </div>
      </section>

      <section className="bg-background py-20 sm:py-24">
        <div className="content-shell flex flex-col gap-12">
          <div className="grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
            <div className="flex flex-col gap-5">
              <p className="text-sm font-semibold text-primary">{dictionary.home.agentEyebrow}</p>
              <h2 className="display-title text-4xl leading-tight sm:text-5xl">{dictionary.home.agentTitle}</h2>
              <p className="max-w-xl text-lg leading-8 text-muted-foreground">{dictionary.home.agentDescription}</p>
              <div className="flex flex-wrap gap-2">
                {agentToolNames.map((tool) => (
                  <Badge key={tool} variant="secondary" className="font-mono text-xs">
                    {tool}
                  </Badge>
                ))}
              </div>
              <div className="pt-1">
                <Button nativeButton={false} size="lg" render={<Link href={localePath(candidate, "/agent")} />}>
                  {dictionary.home.agentCta}
                  <ArrowRightIcon data-icon="inline-end" />
                </Button>
              </div>
            </div>
            <div className="min-w-0 rounded-2xl border bg-foreground p-6 text-background">
              <p className="mb-3 text-xs font-semibold tracking-wide text-primary uppercase">
                {dictionary.home.agentQuickStartLabel}
              </p>
              <pre className="overflow-x-auto text-xs leading-6 opacity-90 sm:text-sm">
                <code>{agentQuickStartCode}</code>
              </pre>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {dictionary.home.agentPoints.map(({ title, description }, index) => {
              const Icon = agentIcons[index];
              return (
                <div key={title} className="flex flex-col gap-3 rounded-xl border bg-muted/40 p-6">
                  <Icon className="size-6 text-primary" aria-hidden="true" />
                  <h3 className="text-base font-semibold">{title}</h3>
                  <p className="text-sm leading-6 text-muted-foreground">{description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="bg-foreground py-20 text-background sm:py-24">
        <div className="content-shell flex flex-col gap-12">
          <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
            <div className="flex max-w-3xl flex-col gap-4">
              <p className="text-sm font-semibold text-primary">{dictionary.home.openSourceEyebrow}</p>
              <h2 className="display-title text-4xl sm:text-5xl">{dictionary.home.openSourceTitle}</h2>
              <p className="text-lg leading-8 opacity-70">{dictionary.home.openSourceDescription}</p>
            </div>
            <a className={buttonVariants({ variant: "secondary", size: "lg" })} href="https://github.com/tianzhipeng-git/anyfile-viewer" rel="noreferrer" target="_blank">
              {dictionary.home.openSourceCta}<ArrowRightIcon data-icon="inline-end" />
            </a>
          </div>
          <div className="grid gap-px overflow-hidden rounded-2xl bg-background/10 md:grid-cols-3">
            {dictionary.home.openSourcePrinciples.map(({ title, description }, index) => {
              const Icon = openSourceIcons[index];
              return (
                <div className="flex flex-col gap-4 bg-foreground p-7" key={title}>
                  <Icon className="size-7 text-primary" aria-hidden="true" />
                  <h3 className="text-lg font-semibold">{title}</h3>
                  <p className="text-sm leading-6 opacity-65">{description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}
