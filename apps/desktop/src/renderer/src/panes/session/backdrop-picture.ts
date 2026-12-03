import { yourBackgroundUrl } from "../../state/your-backgrounds";
import type { Backdrop } from "./backdrop-gallery";
import type { Picture } from "./hero-backdrop-color";

/** The picture for a face, as a URL: a shipped look's own file, or a kept picture asked of main. */
export async function pictureFor(b: Backdrop, dark: boolean): Promise<Picture | null> {
  if ("mine" in b.image) {
    const url = await yourBackgroundUrl(b.image.mine, "full");
    return url ? { key: `mine:${b.image.mine}`, url } : null;
  }
  const url = dark ? b.image.dark : b.image.light;
  return { key: url, url };
}
