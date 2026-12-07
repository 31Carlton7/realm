import { Mark } from "@/components/landing/Mark"

/**
 * The mark beside the name. The app icon has a tile; the wordmark does not.
 *
 * Two sizes: `nav` for the landing page and header, `display` for the share card, where the whole
 * image is read at thumbnail size and a nav-sized mark would be a smudge.
 *
 * Every size carries the app icon's three flat blue planes. The header and footer draw them inline,
 * and the share card reads them from public/realm-mark.svg.
 * `nameClassName` lets a crowded bar keep the name for screen readers while it shows the mark alone.
 * scripts/render-icons.mjs draws both from the same silhouette and doorway.
 */
const sizes = {
  nav: { mark: "h-[26px]", name: "text-[17px]", gap: "gap-3" },
  display: { mark: "h-[64px]", name: "text-[42px]", gap: "gap-5" },
} as const

export function Wordmark({ className, size = "nav", nameClassName = "" }: { className?: string; size?: keyof typeof sizes; nameClassName?: string }) {
  const s = sizes[size]
  return (
    <span className={`inline-flex items-center ${s.gap} ${className ?? ""}`}>
      {size === "display" ? (
        <img src="/realm-mark.svg" alt="" aria-hidden width={40} height={48} className={`${s.mark} w-auto`} />
      ) : (
        <Mark className={`${s.mark} w-auto`} />
      )}
      <span className={`${s.name} font-semibold tracking-[-0.02em] ${nameClassName}`}>Realm</span>
    </span>
  )
}
