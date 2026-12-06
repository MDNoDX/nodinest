"use client";
import { LifeBuoy, Menu, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Logo } from "@/components/brand/logo";
import { AudiobookProvider } from "@/components/audiobook/engine";
import { MediaDockProvider } from "@/components/media/media-dock";
import { LiveTalkProvider } from "@/components/assistant/live-talk-host";
import { OnboardingTour } from "@/components/onboarding/tour";
import { AlarmWatcher } from "@/components/roznoma/alarm-watcher";
import { cn } from "@/lib/cn";
import { SECTION_HUE, hueStyle } from "@/lib/hues";
import { BottomNav, IMMERSIVE_RE } from "./bottom-nav";
import { CommandPalette } from "./command-palette";
import { fillOrder, sortByOrder, useNavOrder, writeNavOrder } from "@/lib/nav-order";
import { NotificationBell } from "@/components/notifications/bell";
import { ChatsButton, useUnreadChats } from "@/components/chat/chats-button";
import { UploadTray } from "@/components/chat/upload-tray";
import { InstallBanner } from "@/components/pwa/install-banner";
import { HeaderPlayer } from "@/components/audiobook/header-player";
import { OutboxSync } from "./outbox-sync";
import { LocaleToggle } from "./locale-toggle";
import { ThemeToggle } from "./theme-toggle";
import { useDragOrder } from "@/lib/use-drag-order";
import { usePhoneTabs } from "@/lib/phone-tabs";
import { noteAddress } from "@/lib/nav-history";
import { NAV_PRIMARY, NAV_SECONDARY, type NavItem } from "./nav-items";
import { UserMenu } from "./user-menu";

const SIDEBAR_KEY = "nodinest-sidebar";
function readSidebar() {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "collapsed";
  } catch {
    return false;
  }
}
const TABLET = "(min-width: 768px) and (max-width: 1023px)";
function subscribeTablet(cb: () => void) {
  const m = window.matchMedia(TABLET);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
const readTablet = () => window.matchMedia(TABLET).matches;

function writeSidebar(collapsed: boolean) {
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "collapsed" : "expanded");
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event("nodinest-sidebar"));
}
function subscribeSidebar(cb: () => void) {
  window.addEventListener("nodinest-sidebar", cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener("nodinest-sidebar", cb);
    window.removeEventListener("storage", cb);
  };
}

// Pages that use the whole width beside the menu (their own layouts keep text readable).
const WIDE_RE = /^\/(library\/[^/]+\/taqriz|assistant|chats|media)(\/|$)|^\/$/;

type ShellUser = {
  name: string;
  email: string;
  image: string | null;
  role: "user" | "superadmin";
  /** Sees the admin section (the superadmin in admin mode, or an admin). */
  admin?: boolean;
  username?: string | null;
  premium?: boolean;
};

function isActive(pathname: string, item: NavItem) {
  const hit = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
  return hit(item.href) || (item.includes ?? []).some(hit);
}

function NavList({
  items,
  collapsed,
  pathname,
  onNavigate,
  badge,
  onReorder,
}: {
  items: NavItem[];
  collapsed: boolean;
  pathname: string;
  onNavigate?: () => void;
  badge?: Record<string, number>;
  /** The group's new order (hrefs) after a drag. */
  onReorder?: (hrefs: string[]) => void;
}) {
  const t = useTranslations("nav");
  const { list, shown, drag, start, swallowClick, dragged } = useDragOrder(
    items,
    (i) => i.href,
    onReorder,
  );
  return (
    <ul ref={list} className={cn("flex flex-col gap-0.5", drag && "select-none")}>
      {shown.map((item) => {
        const active = isActive(pathname, item);
        const Icon = item.icon;
        const count = badge?.[item.key];
        return (
          <li
            key={item.href}
            onPointerDown={(e) => start(e, items.indexOf(item))}
            className={cn(
              "rounded-xl transition-transform",
              dragged === item.href && "bg-surface-2 ring-primary/40 scale-[1.03] shadow-lg ring-2",
            )}
          >
            <Link
              href={item.to ?? item.href}
              draggable={false}
              onContextMenu={(e) => drag && e.preventDefault()}
              onClick={(e) => {
                if (swallowClick.current) {
                  e.preventDefault();
                  return;
                }
                onNavigate?.();
              }}
              aria-current={active ? "page" : undefined}
              title={collapsed ? t(item.key) : undefined}
              data-tour={`nav-${item.key}`}
              style={hueStyle(SECTION_HUE[item.key] ?? "indigo")}
              className={cn(
                "group relative flex h-10 items-center gap-3 rounded-xl px-2 text-sm font-medium transition-colors",
                active
                  ? "hue-soft text-foreground shadow-sm"
                  : "text-muted hover:bg-surface-2 hover:text-foreground",
                collapsed && "justify-center px-0",
              )}
            >
              {active && !collapsed && (
                <span
                  aria-hidden
                  className="hue-bar absolute top-2 bottom-2 -left-2 w-1 rounded-r-full"
                />
              )}
              <span
                aria-hidden
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-lg transition-colors",
                  // Each section keeps its own colour; brighter when active or hovered.
                  active ? "chip" : "text-[var(--hue)] opacity-75 group-hover:opacity-100",
                )}
              >
                <Icon className="size-[17px]" />
              </span>
              <span className={cn("truncate", collapsed && "sr-only")}>{t(item.key)}</span>
              {!!count && !collapsed && (
                <span className="bg-accent-soft text-accent ml-auto rounded-full px-1.5 text-[11px] font-semibold tabular-nums">
                  {count}
                </span>
              )}
              {!!count && collapsed && (
                <span className="bg-accent absolute top-1.5 right-1.5 size-1.5 rounded-full" />
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AppShell({
  user,
  pendingSuggestions,
  unread,
  unreadChats,
  alarms,
  timerSlot,
  aiDailyLimit,
  sideAd,
  children,
}: {
  /** An ad card at the bottom of the side menu (free plan), or null. */
  sideAd?: React.ReactNode;
  /** Daily AI requests for this account; null = unlimited (superadmin). */
  aiDailyLimit: number | null;
  user: ShellUser;
  pendingSuggestions: number;
  unread: number;
  /** Conversations with something unread (kept fresh while a page is open). */
  unreadChats: number;
  alarms: { on: boolean; sound: boolean };
  timerSlot: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("nav");
  const tc = useTranslations("common");
  const pathname = usePathname();
  // Counts moves inside the app, so "go back" after a delete stays on the site.
  useEffect(() => noteAddress(pathname), [pathname]);
  const chosen = useSyncExternalStore(subscribeSidebar, readSidebar, () => false);
  // Tablets (768-1023 px): the menu is always the narrow one, beside the page.
  const tablet = useSyncExternalStore(subscribeTablet, readTablet, () => false);
  const collapsed = chosen || tablet;
  // The drawer remembers the path it was opened on, so navigating closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const mobileOpen = openedOn === pathname;
  const setMobileOpen = (open: boolean) => setOpenedOn(open ? pathname : null);
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenedOn(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const toggle = () => writeSidebar(!chosen);

  // Phones: room for the bottom bar (the page end and the player sit above it).
  // On the root, so the player (rendered outside this tree) sees it too.
  const immersive = IMMERSIVE_RE.test(pathname);
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--bottom-nav",
      immersive ? "0px" : "calc(4rem + env(safe-area-inset-bottom))",
    );
  }, [immersive]);

  const order = useNavOrder();
  // Both groups are saved together (each keeps its own items).
  const reorder = (a: string[] | NavItem[], b: string[] | NavItem[]) =>
    writeNavOrder([...a, ...b].map((x) => (typeof x === "string" ? x : x.href)));
  const hrefsOf = (list: NavItem[]) => list.map((i) => i.href);
  const primary = sortByOrder(NAV_PRIMARY, order);
  const secondary = sortByOrder(
    NAV_SECONDARY.filter((i) => !i.admin || user.admin),
    order,
  ).map((i) => (i.key === "profile" && user.username ? { ...i, to: `/u/${user.username}` } : i));
  const { chats, bell } = useUnreadChats(unreadChats, unread);
  const badge = { admin: pendingSuggestions, chats };
  // Phones: the chosen sections sit in the bottom bar and are left out of the menu.
  const everything = [...primary, ...secondary];
  const phoneHrefs = usePhoneTabs(everything.map((i) => i.href));
  const phoneItems = phoneHrefs
    .map((h) => everything.find((i) => i.href === h))
    .filter((i): i is NavItem => !!i);
  const notOnBar = (list: NavItem[]) => list.filter((i) => !phoneHrefs.includes(i.href));

  const sidebar = (mobile: boolean) => (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          "flex h-14 items-center gap-2 px-3",
          collapsed && !mobile && "justify-center px-0",
        )}
      >
        <Link href="/" className="rounded-md" aria-label="Röznoma">
          <Logo compact={collapsed && !mobile} />
        </Link>
        {mobile && (
          <button
            className="text-muted hover:bg-surface-2 ml-auto rounded-md p-2"
            onClick={() => setMobileOpen(false)}
            aria-label={t("closeMenu")}
          >
            <X className="size-5" />
          </button>
        )}
      </div>
      <nav aria-label={t("main")} className="flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-2">
        <NavList
          items={mobile ? notOnBar(primary) : primary}
          collapsed={collapsed && !mobile}
          pathname={pathname}
          onReorder={(h) => reorder(fillOrder(hrefsOf(primary), h), secondary)}
        />
        <div className="border-border mx-2 border-t" />
        <NavList
          items={mobile ? notOnBar(secondary) : secondary}
          collapsed={collapsed && !mobile}
          pathname={pathname}
          badge={badge}
          onReorder={(h) => reorder(primary, fillOrder(hrefsOf(secondary), h))}
        />
        {sideAd && !collapsed && !mobile && <div className="mt-auto px-1 pb-1">{sideAd}</div>}
        {!collapsed && (
          // Takliflar moved out of the menu: one quiet line for ideas and messages to the admin.
          <Link
            href="/suggestions"
            className={cn(
              "text-muted hover:text-foreground mx-2 mb-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium",
              (!sideAd || mobile) && "mt-auto",
            )}
          >
            <MessageSquarePlus className="size-4" /> {t("feedback")}
          </Link>
        )}
        {mobile && (
          // Phones have no avatar menu: the theme, the language and the guide live
          // here (signing out is in Settings → Profile).
          <div className="border-border mx-2 mb-2 flex items-center gap-1 border-t pt-2">
            <ThemeToggle />
            <LocaleToggle />
            <Link
              href="/guide"
              aria-label={t("guide")}
              title={t("guide")}
              className="text-muted hover:bg-surface-2 hover:text-foreground grid size-9 place-items-center rounded-lg transition-colors"
            >
              <LifeBuoy className="size-[18px]" />
            </Link>
          </div>
        )}
      </nav>
      {!mobile && (
        <div
          className={cn(
            "border-border border-t p-2 max-lg:hidden",
            collapsed && "flex justify-center",
          )}
        >
          <button
            onClick={toggle}
            className="text-muted hover:bg-surface-2 hover:text-foreground flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-sm"
            aria-label={collapsed ? t("expand") : t("collapse")}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen className="mx-auto size-[18px]" />
            ) : (
              <PanelLeftClose className="size-[18px]" />
            )}
            {!collapsed && <span>{t("collapse")}</span>}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <MediaDockProvider>
      <LiveTalkProvider>
        <AudiobookProvider>
          <div className="flex min-h-dvh">
            <a
              href="#main"
              className="bg-surface sr-only z-50 rounded-md px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
            >
              {tc("skipToContent")}
            </a>
            <aside
              data-shell
              className={cn(
                "border-border bg-surface/70 sticky top-0 hidden h-dvh shrink-0 border-r backdrop-blur-xl transition-[width] duration-200 md:block",
                collapsed ? "w-[64px]" : "w-[248px]",
              )}
            >
              {sidebar(false)}
            </aside>

            {mobileOpen && (
              <div
                className="fixed inset-0 z-40 md:hidden"
                role="dialog"
                aria-modal="true"
                aria-label={t("main")}
              >
                <div
                  className="animate-fade-in absolute inset-0 bg-black/40"
                  onClick={() => setMobileOpen(false)}
                />
                <div className="border-border bg-surface animate-slide-up absolute inset-y-0 left-0 w-[280px] max-w-[85vw] border-r shadow-2xl">
                  {sidebar(true)}
                </div>
              </div>
            )}

            {/* --ai-panel: width of a side panel docked at the right edge (taqriz AI). */}
            <div className="flex min-w-0 flex-1 flex-col lg:pr-[var(--ai-panel,0px)]">
              <header
                data-shell
                className="border-border bg-background/85 sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-3 backdrop-blur sm:px-5"
              >
                <button
                  className="text-muted hover:bg-surface-2 relative rounded-md p-2 md:hidden"
                  onClick={() => setMobileOpen(true)}
                  data-tour="nav-more"
                  aria-label={t("openMenu")}
                  aria-expanded={mobileOpen}
                >
                  <Menu className="size-5" />
                  {pendingSuggestions > 0 && (
                    <span className="bg-accent absolute top-1.5 right-1.5 size-2 rounded-full" />
                  )}
                </button>
                <CommandPalette />
                <HeaderPlayer className="hidden w-80 max-w-[34vw] lg:flex" />
                <div className="ml-auto flex items-center gap-1.5">
                  {timerSlot}
                  {/* Phones: the theme is in the avatar menu and Settings (less crowding on top). */}
                  <span className="max-md:hidden">
                    <ThemeToggle />
                  </span>
                  <span className="max-md:hidden">
                    <ChatsButton count={chats} />
                  </span>
                  <NotificationBell count={bell} />
                  {/* Phones: the profile is in the bottom bar; theme and sign-out in the menu. */}
                  <span className="max-md:hidden">
                    <UserMenu user={user} />
                  </span>
                </div>
              </header>
              <div data-shell className="sticky top-14 z-20 px-3 pt-2 empty:hidden lg:hidden">
                <HeaderPlayer />
              </div>
              <main
                id="main"
                className={cn(
                  "page-enter mx-auto w-full flex-1 px-4 py-6 sm:px-6 sm:py-8",
                  "max-md:pb-[calc(var(--bottom-nav,0px)+1.5rem)]",
                  // Writing pages use the whole width (their panels hug the edges).
                  WIDE_RE.test(pathname) ? "max-w-none" : "max-w-6xl",
                )}
              >
                {children}
              </main>
            </div>
            {!immersive && <BottomNav pathname={pathname} items={phoneItems} chats={chats} />}
            <OnboardingTour aiLimit={aiDailyLimit} />
            {alarms.on && <AlarmWatcher sound={alarms.sound} />}
            <OutboxSync />
            <UploadTray />
            <InstallBanner />
          </div>
        </AudiobookProvider>
      </LiveTalkProvider>
    </MediaDockProvider>
  );
}
