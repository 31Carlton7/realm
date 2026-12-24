export function Spinner({ size = 16, className }: { size?: 10 | 12 | 14 | 16 | 24 | 32; className?: string }) {
  return (
    <span className={className ? `spinner ${className}` : "spinner"} data-size={size} aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => <span className="spinner-cell" key={i} />)}
    </span>
  );
}
