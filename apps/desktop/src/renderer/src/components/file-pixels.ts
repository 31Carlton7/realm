import { mediaKindFor, mediaUrl, mimeForPath } from "@realm/contracts";
import type { Pixels } from "./file-info";

/** A picture's or a video's size in pixels, read by decoding it from the media scheme; null when it
 *  does not decode. A video loads its metadata only. */
export function readPixels(path: string): Promise<Pixels | null> {
  const src = mediaUrl(path);
  return new Promise((done) => {
    if (mediaKindFor(mimeForPath(path)) === "video") {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      const finish = (p: Pixels | null) => { video.removeAttribute("src"); video.load(); done(p); };
      video.onloadedmetadata = () => finish(video.videoWidth ? { w: video.videoWidth, h: video.videoHeight } : null);
      video.onerror = () => finish(null);
      video.src = src;
      return;
    }
    const img = new Image();
    img.onload = () => done(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => done(null);
    img.src = src;
  });
}
