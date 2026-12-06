"use client";

import { usePathname } from "next/navigation";
import { ArrowRightIcon, MenuIcon } from "lucide-react";

import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import { FeedbackTrigger } from "@/components/feedback/feedback-provider";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/components/ui/navigation-menu";
import { cn } from "@/lib/utils";

type NavigationGroup = {
  label: string;
  links: { href: string; label: string; formats: string }[];
};

type CapabilityLink = {
  href: string;
  label: string;
};

type FormatsIndexLink = {
  href: string;
  label: string;
  description: string;
};

const darkNavItemClass =
  "inline-flex h-8 w-max items-center justify-center gap-1.5 rounded-full bg-transparent px-3 py-0 text-sm font-medium text-background/75 transition-colors outline-none hover:bg-background/10 hover:text-background focus:bg-background/10 focus:text-background focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-background/15 data-popup-open:text-background data-popup-open:hover:bg-background/15 data-open:bg-background/15 data-open:text-background data-open:hover:bg-background/15";

const darkNavActiveClass = "bg-background/15 text-background";

function isCurrentPath(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteNavigation({
  mode,
  groups,
  formatsIndex,
  capabilityLinks,
  label,
  formatsLabel,
  menuLabel,
}: {
  mode: "desktop" | "mobile";
  groups: NavigationGroup[];
  formatsIndex: FormatsIndexLink;
  capabilityLinks: CapabilityLink[];
  label: string;
  formatsLabel: string;
  menuLabel: string;
}) {
  const pathname = usePathname();
  const isFormatsSection =
    isCurrentPath(pathname, formatsIndex.href)
    || Boolean(pathname && /\/categories(\/|$)/.test(pathname));

  if (mode === "mobile") {
    return (
      <NavigationMenu align="end" className="lg:hidden" aria-label={label}>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuTrigger
              aria-label={menuLabel}
              className={cn(darkNavItemClass, "px-2.5 text-xs")}
            >
              <MenuIcon className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{menuLabel}</span>
            </NavigationMenuTrigger>
            <NavigationMenuContent>
              <div className="flex max-h-[75dvh] w-72 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto p-2">
                <ul className="flex flex-col gap-0.5 border-b pb-2">
                  <li>
                    <NavigationMenuLink
                      closeOnClick
                      aria-current={pathname === formatsIndex.href ? "page" : undefined}
                      className="justify-between font-semibold"
                      render={<IsolationBoundaryLink href={formatsIndex.href} />}
                    >
                      <span>{formatsIndex.label}</span>
                      <ArrowRightIcon className="size-3.5 text-primary" aria-hidden="true" />
                    </NavigationMenuLink>
                  </li>
                  {capabilityLinks.map((link) => (
                    <li key={link.href}>
                      <NavigationMenuLink
                        closeOnClick
                        aria-current={isCurrentPath(pathname, link.href) ? "page" : undefined}
                        render={<IsolationBoundaryLink href={link.href} />}
                      >
                        <span className="font-medium">{link.label}</span>
                      </NavigationMenuLink>
                    </li>
                  ))}
                  <li className="lg:hidden">
                    <FeedbackTrigger
                      variant="ghost"
                      showIcon={false}
                      className="h-9 w-full justify-start rounded-md px-2 text-sm font-medium text-foreground hover:bg-muted"
                    />
                  </li>
                </ul>

                {groups.map((group) => (
                  <div key={group.label}>
                    <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                      {group.label}
                    </p>
                    <ul className="flex flex-col gap-0.5">
                      {group.links.map((link) => (
                        <li key={link.href}>
                          <NavigationMenuLink
                            closeOnClick
                            aria-current={isCurrentPath(pathname, link.href) ? "page" : undefined}
                            render={<IsolationBoundaryLink href={link.href} />}
                          >
                            <span className="flex flex-col gap-0.5">
                              <span className="font-medium">{link.label}</span>
                              <span className="text-xs text-muted-foreground">{link.formats}</span>
                            </span>
                          </NavigationMenuLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </NavigationMenuContent>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>
    );
  }

  return (
    <NavigationMenu className="hidden lg:flex" aria-label={label}>
      <NavigationMenuList className="gap-1">
        <NavigationMenuItem>
          <NavigationMenuTrigger
            className={cn(darkNavItemClass, isFormatsSection && darkNavActiveClass)}
          >
            {formatsLabel}
          </NavigationMenuTrigger>
          <NavigationMenuContent>
            <div className="flex w-[34rem] max-w-[calc(100vw-2rem)] flex-col gap-3 p-2.5">
              <NavigationMenuLink
                closeOnClick
                aria-current={pathname === formatsIndex.href ? "page" : undefined}
                className="justify-between rounded-lg border bg-muted/50 px-3.5 py-2.5 hover:bg-muted"
                render={<IsolationBoundaryLink href={formatsIndex.href} />}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="font-semibold text-foreground">{formatsIndex.label}</span>
                  <span className="text-xs text-muted-foreground">{formatsIndex.description}</span>
                </span>
                <ArrowRightIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
              </NavigationMenuLink>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                {groups.map((group) => (
                  <div key={group.label} className="flex flex-col gap-1">
                    <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                      {group.label}
                    </p>
                    <ul className="flex flex-col gap-0.5">
                      {group.links.map((link) => (
                        <li key={link.href}>
                          <NavigationMenuLink
                            closeOnClick
                            aria-current={isCurrentPath(pathname, link.href) ? "page" : undefined}
                            render={<IsolationBoundaryLink href={link.href} />}
                          >
                            <span className="flex flex-col gap-0.5">
                              <span className="font-medium">{link.label}</span>
                              <span className="text-xs text-muted-foreground">{link.formats}</span>
                            </span>
                          </NavigationMenuLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </NavigationMenuContent>
        </NavigationMenuItem>

        {capabilityLinks.map((link) => {
          const active = isCurrentPath(pathname, link.href);
          return (
            <NavigationMenuItem key={link.href}>
              <NavigationMenuLink
                aria-current={active ? "page" : undefined}
                className={cn(darkNavItemClass, active && darkNavActiveClass)}
                render={<IsolationBoundaryLink href={link.href} />}
              >
                {link.label}
              </NavigationMenuLink>
            </NavigationMenuItem>
          );
        })}
      </NavigationMenuList>
    </NavigationMenu>
  );
}
