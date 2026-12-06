"use client";
/**
 * Whether there is a page of ours to go back to. The browser's history may
 * hold another site before Röznoma; this counts the moves made inside the app
 * (AppShell notes each new address), so "back" never leaves the site.
 * shortcut: a back-and-forth also counts as a move; fine for "go back after a delete".
 */
let moves = 0;
let last: string | null = null;

export function noteAddress(path: string) {
  if (last !== null && last !== path) moves++;
  last = path;
}

/** Back to the page before (fresh: the action already revalidated), else `fallback`. */
export function goBack(
  router: { back: () => void; replace: (href: string) => void },
  fallback = "/library",
) {
  if (moves > 0) router.back();
  else router.replace(fallback);
}
