import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from "react";

export const OnboardingArtContext = createContext<RefObject<HTMLImageElement | null> | null>(null);

export function OnboardingArt({ src, ready = false }: { src: string; ready?: boolean }) {
  const shared = useContext(OnboardingArtContext);
  const local = useRef<HTMLImageElement>(null);
  const artwork = shared ?? local;
  const host = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const image = artwork.current ?? new Image();
    image.alt = "";
    image.draggable = false;
    image.decoding = "sync";
    // Moving the image keeps the last painted artwork while Chromium decodes the next source.
    artwork.current = image;
    if (image.parentNode !== host.current) host.current?.append(image);
    image.src = src;
  }, [artwork, src]);

  return <div ref={host} className={ready ? "onboarding-art onboarding-ready-art" : "onboarding-art"} aria-hidden="true" />;
}
