"use client";
import { ExternalLink, PlayCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useMediaDock, type DockSource } from "./media-dock";

/**
 * "Watch": plays in Röznoma's own player (it keeps playing across pages);
 * the small button beside it opens the original site (YouTube…) instead.
 * Without a playable source (or without the player, e.g. for guests) it is
 * the plain outside link.
 */
export function WatchButton({ source, url }: { source: DockSource | null; url: string | null }) {
  const t = useTranslations("resource");
  const dock = useMediaDock();
  const outside = url && /^https?:\/\//.test(url) ? url : null;
  if (!source || !dock) {
    if (!outside) return null;
    return (
      <Button asChild>
        <a href={outside} target="_blank" rel="noopener noreferrer nofollow">
          <PlayCircle /> <span className="max-sm:sr-only">{t("watch")}</span>
        </a>
      </Button>
    );
  }
  const site = outside ? new URL(outside).hostname.replace(/^www\./, "") : null;
  return (
    <span className="inline-flex">
      <Button onClick={() => dock.open(source)} className={outside ? "rounded-r-none" : undefined}>
        <PlayCircle /> <span className="max-sm:sr-only">{t("watch")}</span>
      </Button>
      {outside && (
        <Button asChild variant="outline" className="rounded-l-none border-l-0 px-2.5">
          <a
            href={outside}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label={t("watchOutside", { site: site ?? "" })}
            title={t("watchOutside", { site: site ?? "" })}
          >
            <ExternalLink />
          </a>
        </Button>
      )}
    </span>
  );
}
