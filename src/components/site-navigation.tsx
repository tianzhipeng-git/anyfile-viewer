"use client";

import { usePathname } from "next/navigation";
import { ArrowRightIcon } from "lucide-react";

import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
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

function isCurrentPath(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteNavigation({
  groups,
  formatsIndex,
  capabilityLinks,
  label,
  formatsLabel,
  menuLabel,
}: {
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

  return (
    <>
      <NavigationMenu className="hidden lg:flex" aria-label={label}>
        <NavigationMenuList className="gap-1">
          <NavigationMenuItem>
            <NavigationMenuTrigger
              className={cn(isFormatsSection && "underline decoration-primary decoration-2 underline-offset-4")}
            >
              {formatsLabel}
            </NavigationMenuTrigger>
            <NavigationMenuContent>
              <div className="flex w-[34rem] max-w-[calc(100vw-2rem)] flex-col gap-3 p-2">
                <NavigationMenuLink
                  closeOnClick
                  aria-current={pathname === formatsIndex.href ? "page" : undefined}
                  className="justify-between rounded-md border bg-muted/50 px-3 py-2.5"
                  render={<IsolationBoundaryLink href={formatsIndex.href} />}
                >
                  <span className="flex flex-col gap-0.5">
                    <span className="font-semibold text-foreground">{formatsIndex.label}</span>
                    <span className="text-xs text-muted-foreground">{formatsIndex.description}</span>
                  </span>
                  <ArrowRightIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                </NavigationMenuLink>
                <div className="grid grid-cols-2 gap-3">
                  {groups.map((group) => (
                    <div key={group.label} className="flex flex-col gap-1">
                      <p className="px-2 py-1 text-xs font-semibold text-muted-foreground">{group.label}</p>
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
                  className={cn(
                    navigationMenuTriggerStyle(),
                    active && "underline decoration-primary decoration-2 underline-offset-4",
                  )}
                  render={<IsolationBoundaryLink href={link.href} />}
                >
                  {link.label}
                </NavigationMenuLink>
              </NavigationMenuItem>
            );
          })}
        </NavigationMenuList>
      </NavigationMenu>

      <NavigationMenu align="center" className="lg:hidden" aria-label={label}>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuTrigger>{menuLabel}</NavigationMenuTrigger>
            <NavigationMenuContent>
              <div className="flex max-h-[70dvh] w-72 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto p-2">
                <ul className="flex flex-col gap-0.5 border-b pb-2">
                  <li>
                    <NavigationMenuLink
                      closeOnClick
                      aria-current={pathname === formatsIndex.href ? "page" : undefined}
                      render={<IsolationBoundaryLink href={formatsIndex.href} />}
                    >
                      <span className="font-semibold">{formatsIndex.label}</span>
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
                </ul>

                {groups.map((group) => (
                  <div key={group.label}>
                    <p className="px-2 py-1 text-xs font-semibold text-muted-foreground">{group.label}</p>
                    <ul>
                      {group.links.map((link) => (
                        <li key={link.href}>
                          <NavigationMenuLink
                            closeOnClick
                            aria-current={isCurrentPath(pathname, link.href) ? "page" : undefined}
                            render={<IsolationBoundaryLink href={link.href} />}
                          >
                            <span className="flex flex-col gap-0.5">
                              <span>{link.label}</span>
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
    </>
  );
}
