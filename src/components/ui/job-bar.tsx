"use client";
/**
 * A server job the person may leave (study cards, audiobook preparation…):
 * percent, a bar that keeps creeping between the server's steps (a long single
 * AI request never sits at 0 %), Cancel, and a line saying it goes on without
 * this page.
 */
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { JobView } from "@/server/jobs";

export function JobBar({
  job,
  label,
  onCancel,
  className = "",
}: {
  job: JobView;
  label: string;
  onCancel: () => void;
  className?: string;
}) {
  const t = useTranslations("common");
  const stopping = job.state === "cancelling";
  const [since, setSince] = useState(() => ({ done: job.done, at: Date.now() }));
  const [now, setNow] = useState(() => Date.now());
  if (since.done !== job.done) setSince({ done: job.done, at: now });
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const total = Math.max(1, job.total);
  const creep = stopping ? 0 : 0.85 * (1 - Math.exp(-(now - since.at) / 30_000));
  const pct = Math.min(99, Math.round(((Math.min(job.done, total) + creep) / total) * 100));
  return (
    <div
      className={`bg-primary-soft/60 flex flex-col gap-2 rounded-xl p-3 ${className}`}
      aria-live="polite"
    >
      <div className="flex items-center gap-2 text-sm">
        <Loader2 className="text-primary size-4 shrink-0 animate-spin" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {stopping ? t("jobStopping") : label}
          {job.label ? <span className="text-muted font-normal"> · {job.label}</span> : null}
        </span>
        <span className="text-primary font-semibold tabular-nums">{pct}%</span>
        <Button size="sm" variant="outline" disabled={stopping} onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
      <div
        className="bg-surface h-1.5 overflow-hidden rounded-full"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="bg-primary h-full rounded-full transition-[width] duration-700"
          style={{ width: `${Math.max(3, pct)}%` }}
        />
      </div>
      <p className="text-muted text-xs">{t("jobLeave")}</p>
    </div>
  );
}
