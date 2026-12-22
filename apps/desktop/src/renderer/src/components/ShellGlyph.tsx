import { Icon } from "@realm/ui";

export function ShellGlyph({ name, size, className }: { name: string; size: number; className?: string }) {
  return <Icon name={name} size={size} className={className} />;
}
