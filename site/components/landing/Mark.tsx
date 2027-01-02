const MARK =
  "M0.5196 24.9A1.8 1.8 0 0 1 0.5196 23.1L9.4804 7.5795A1.8 1.8 0 0 1 11.0392 6.6795L28.9608 6.6795A1.8 1.8 0 0 1 30.5196 7.5795L39.4804 23.1A1.8 1.8 0 0 1 39.4804 24.9L30.5196 40.4205A1.8 1.8 0 0 1 28.9608 41.3205L11.0392 41.3205A1.8 1.8 0 0 1 9.4804 40.4205ZM24.8 20.8823L28.2 14.9933L33.4 24L30 29.889Z"

/** The mark in its own 40 × 48 box, one flat blue with the doorway cut out, for a drawing that has the mark in it. */
export const MarkShape = ({ fill = "#4f8cf5" }: { fill?: string }) => <path fill={fill} fillRule="evenodd" d={MARK} />

/** The mark, its box cut to the hexagon: at an even height its top, middle and foot all fall on whole pixels. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 6.6795 40 34.641" aria-hidden className={className} fill="none">
      <MarkShape />
    </svg>
  )
}
