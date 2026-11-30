import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import { Button } from "@/components/ui/button";
import { agentPageContent } from "@/content/agent";
import { isPublishedLocale, localePath } from "@/i18n/config";
import { localizedPageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isPublishedLocale(locale)) return {};
  const content = agentPageContent(locale);
  return localizedPageMetadata({ locale, path: "/agent", title: content.title, description: content.description });
}

export default async function AgentPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isPublishedLocale(locale)) notFound();
  const content = agentPageContent(locale);

  return (
    <section className="bg-background py-14 sm:py-20">
      <div className="content-shell flex max-w-4xl flex-col gap-10">
        <header className="flex flex-col gap-5">
          <h1 className="display-title text-4xl sm:text-5xl">{content.title}</h1>
          <p className="text-xl leading-8 text-muted-foreground">{content.description}</p>
          <p className="leading-7">{content.intro}</p>
          <div className="flex flex-wrap gap-3">
            <Button nativeButton={false} render={<IsolationBoundaryLink href={localePath(locale, "/view")} />}>
              {content.ctaViewer}
            </Button>
            <Button
              nativeButton={false}
              variant="outline"
              render={<a href="https://github.com/tianzhipeng-git/anyfile-viewer/tree/main/viewer/agent" rel="noreferrer" target="_blank" />}
            >
              {content.ctaGitHub}
            </Button>
          </div>
        </header>

        <section className="flex min-w-0 flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.toolsTitle}</h2>
          <p className="leading-7 text-muted-foreground">{content.toolsDescription}</p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-muted/60 text-foreground">
                <tr>
                  <th className="border-b px-4 py-3 font-semibold">{content.toolColMcp}</th>
                  <th className="border-b px-4 py-3 font-semibold">{content.toolColCli}</th>
                  <th className="border-b px-4 py-3 font-semibold">{content.toolColSummary}</th>
                </tr>
              </thead>
              <tbody>
                {content.tools.map((row) => (
                  <tr key={row.mcp} className="border-b last:border-b-0">
                    <td className="px-4 py-3 align-top font-mono text-xs">{row.mcp}</td>
                    <td className="px-4 py-3 align-top font-mono text-xs">{row.cli}</td>
                    <td className="px-4 py-3 align-top leading-6 text-muted-foreground">{row.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="flex min-w-0 flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.cliTitle}</h2>
          <p className="leading-7 text-muted-foreground">{content.cliDescription}</p>
          <pre className="overflow-x-auto rounded-lg bg-muted p-4 text-sm"><code>{content.cliCode}</code></pre>
        </section>

        <section className="flex min-w-0 flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.mcpTitle}</h2>
          <p className="leading-7 text-muted-foreground">{content.mcpDescription}</p>
          <pre className="overflow-x-auto rounded-lg bg-muted p-4 text-sm"><code>{content.mcpCode}</code></pre>
        </section>

        <section className="flex flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.skillTitle}</h2>
          <p className="leading-7 text-muted-foreground">{content.skillBody}</p>
        </section>

        <section className="flex flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.renderingTitle}</h2>
          {content.renderingBody.map((paragraph) => (
            <p className="leading-7 text-muted-foreground" key={paragraph}>{paragraph}</p>
          ))}
        </section>

        <section className="flex min-w-0 flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.cacheTitle}</h2>
          <p className="leading-7 text-muted-foreground">{content.cacheBody}</p>
          <pre className="overflow-x-auto rounded-lg bg-muted p-4 text-sm"><code>{content.cacheCode}</code></pre>
        </section>

        <section className="flex flex-col gap-4 border-t pt-8">
          <h2 className="text-2xl font-semibold">{content.securityTitle}</h2>
          {content.securityBody.map((paragraph) => (
            <p className="leading-7 text-muted-foreground" key={paragraph}>{paragraph}</p>
          ))}
        </section>
      </div>
    </section>
  );
}
