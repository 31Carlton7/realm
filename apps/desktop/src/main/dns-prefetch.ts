/**
 * Blink's settings with DNS prefetch turned off, after whatever the command line already asked for.
 * Blink reads the list in order and the last value wins, so this one does.
 *
 * A view the agent wrote can insert <link rel="dns-prefetch"> from its script. That lookup goes from
 * the network service straight to the system resolver: it is no request, so onBeforeRequest never
 * sees it, no CSP directive covers it, and `x-dns-prefetch-control: off` did not stop it. A name it
 * asks for can carry data to whoever answers for that domain. The setting is process-wide, so
 * browser panes lose the prefetch hint too, which costs a page only the time of its first lookup.
 */
export function blinkSettingsWithoutDnsPrefetch(existing: string): string {
  return existing ? `${existing},dnsPrefetchingEnabled=false` : "dnsPrefetchingEnabled=false";
}
