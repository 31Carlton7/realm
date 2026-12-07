import { useId } from "react"

const MARK =
  "M0.5196 24.9A1.8 1.8 0 0 1 0.5196 23.1L9.4804 7.5795A1.8 1.8 0 0 1 11.0392 6.6795L28.9608 6.6795A1.8 1.8 0 0 1 30.5196 7.5795L39.4804 23.1A1.8 1.8 0 0 1 39.4804 24.9L30.5196 40.4205A1.8 1.8 0 0 1 28.9608 41.3205L11.0392 41.3205A1.8 1.8 0 0 1 9.4804 40.4205ZM24.4 20.8823L28.2 14.3005L35.9 27.6373L32.1 34.2191Z"

export function Mark({ className }: { className?: string }) {
  const clip = useId()
  return (
    <svg viewBox="0 0 40 48" aria-hidden className={className} fill="none">
      <clipPath id={clip}>
        <path clipRule="evenodd" d={MARK} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <path fill="#9cc1ff" d="M20 24L0 24L10 6.6795L30 6.6795Z" />
        <path fill="#4f8cf5" d="M20 24L30 41.3205L10 41.3205L0 24Z" />
        <path fill="#2457c4" d="M20 24L30 6.6795L40 24L30 41.3205Z" />
      </g>
    </svg>
  )
}
