import { Icon } from "@realm/ui";

export function ChangedFilesGlyph({ size = 14 }: { size?: number }) {
  return <Icon name="transcriptFileCode" size={size} />;
}

export function ComposerCloseGlyph() {
  return <Icon name="close" size={12} />;
}
