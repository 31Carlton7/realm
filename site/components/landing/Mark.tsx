import { useId } from "react"

const MARK =
  "M0.5196 24.9A1.8 1.8 0 0 1 0.5196 23.1L9.4804 7.5795A1.8 1.8 0 0 1 11.0392 6.6795L28.9608 6.6795A1.8 1.8 0 0 1 30.5196 7.5795L39.4804 23.1A1.8 1.8 0 0 1 39.4804 24.9L30.5196 40.4205A1.8 1.8 0 0 1 28.9608 41.3205L11.0392 41.3205A1.8 1.8 0 0 1 9.4804 40.4205ZM24.4 20.8823L28.2 14.3005L35.9 27.6373L32.1 34.2191Z"

/**
 * The mark's three faces in its own 40 × 48 box, for a drawing that has the mark in it. The left wall is
 * laid under the other two rather than beside them, so no ground shows through where they meet.
 */
export function MarkFaces() {
  const clip = useId()
  return (
    <>
      <clipPath id={clip}>
        <path clipRule="evenodd" d={MARK} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <path fill="#4f8cf5" d="M0 6H40V42H0Z" />
        <path fill="#9cc1ff" d="M20 24L-1 24L-1 6L30.39 6Z" />
        <path fill="#2457c4" d="M20 24L30.39 6L41 6L41 42L30.39 42Z" />
      </g>
    </>
  )
}

/** The mark, its box cut to the hexagon: at an even height its top, middle and foot all fall on whole pixels. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 6.6795 40 34.641" aria-hidden className={className} fill="none">
      <MarkFaces />
    </svg>
  )
}
