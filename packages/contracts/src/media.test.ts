import { describe, expect, it } from "vitest";
import {
  MAX_MEDIA_CANDIDATES, directoriesNamedIn, filesNamedIn, isAudioMime, isPlayablePath, isVideoMime, mediaCandidatesIn, mediaKindFor,
  documentImageSrc, mediaUrl, pathFromMediaUrl, spaceImageFromMediaUrl,
} from "./media";

describe("mediaKindFor", () => {
  it("names the element that plays each family", () => {
    expect(mediaKindFor("image/png")).toBe("image");
    expect(mediaKindFor("video/mp4")).toBe("video");
    expect(mediaKindFor("audio/mpeg")).toBe("audio");
  });
  it("refuses everything else, including the near misses", () => {
    expect(mediaKindFor("application/pdf")).toBeNull();
    expect(mediaKindFor("text/plain")).toBeNull();
    // The prefix has to be the family, not a substring of the subtype.
    expect(mediaKindFor("application/x-video-thing")).toBeNull();
    expect(isVideoMime("video/quicktime")).toBe(true);
    expect(isAudioMime("audio/mp4")).toBe(true);
  });
});

describe("isPlayablePath", () => {
  it("admits the media extensions and nothing else", () => {
    expect(isPlayablePath("/a/clip.mp4")).toBe(true);
    expect(isPlayablePath("/a/CLIP.MOV")).toBe(true);
    expect(isPlayablePath("/a/shot.png")).toBe(true);
    expect(isPlayablePath("/a/track.wav")).toBe(true);
  });
  /* This is the whole gate on the protocol handler: if a source file or a secret could be spelled
     as a playable path, the renderer could fetch it. */
  it("refuses source, config and secrets", () => {
    expect(isPlayablePath("/a/.env")).toBe(false);
    expect(isPlayablePath("/a/index.ts")).toBe(false);
    expect(isPlayablePath("/a/id_rsa")).toBe(false);
    expect(isPlayablePath("/a/notes.pdf")).toBe(false);
    // A media extension in a DIRECTORY name is not a media file.
    expect(isPlayablePath("/home/me.png/secrets")).toBe(false);
  });
});

describe("mediaUrl / pathFromMediaUrl", () => {
  it("round-trips a plain path", () => {
    expect(pathFromMediaUrl(mediaUrl("/Users/me/out/clip.mp4"))).toBe("/Users/me/out/clip.mp4");
  });
  /* The reason the path is one encoded segment rather than an interpolated one: each of these
     characters would otherwise truncate or re-point the URL. */
  it("round-trips the characters that would break an interpolated URL", () => {
    for (const path of [
      "/a/my clip.mp4",
      "/a/what?.png",
      "/a/frame#3.png",
      "/a/100%.png",
      "/a/quote'and\"dbl.mp4",
      "/a/café/naïve.png",
      "/a/back\\slash.png",
    ]) expect(pathFromMediaUrl(mediaUrl(path)), path).toBe(path);
  });
  it("refuses anything that is not one of ours", () => {
    expect(pathFromMediaUrl("file:///a/clip.mp4")).toBeNull();
    expect(pathFromMediaUrl("https://example.com/clip.mp4")).toBeNull();
    expect(pathFromMediaUrl("realm-media://elsewhere/%2Fa%2Fclip.mp4")).toBeNull();
    expect(pathFromMediaUrl("realm-media://f/")).toBeNull();
    expect(pathFromMediaUrl("not a url")).toBeNull();
    // A malformed escape is not a path; decodeURIComponent throws and the answer is null, not a crash.
    expect(pathFromMediaUrl("realm-media://f/%E0%A4%A")).toBeNull();
  });
});

describe("mediaCandidatesIn", () => {
  it("leaves a file named in a realm-file fence to its card, and keeps the prose around it", () => {
    expect(mediaCandidatesIn("Done.\n\n```realm-file\nout/clip.mp4\n```\n", null)).toEqual([]);
    expect(mediaCandidatesIn("See ~/out/a.mp4\n\n```realm-file\nout/clip.mp4\n```\n", null)).toEqual(["~/out/a.mp4"]);
  });
  it("takes a stated path as it stands", () => {
    expect(mediaCandidatesIn("wrote ~/out/clip.mp4 just now", null)).toEqual(["~/out/clip.mp4"]);
  });

  /* The case this function exists for — the shape of the message in the mockups session: the
     directory is named once in prose and the files are named in a table. Neither half is a usable
     path alone. */
  it("joins a message's bare filenames to the directory it named", () => {
    const text = [
      "Done — three mockup videos are in `~/Desktop/mockups/`:",
      "",
      "| File | Length |",
      "|---|---|",
      "| `versed-mockup-1-1403.mp4` | 1:41 |",
      "| `versed-mockup-2-1404.mp4` | 1:00 |",
    ].join("\n");
    expect(mediaCandidatesIn(text, null)).toEqual([
      "~/Desktop/mockups/versed-mockup-1-1403.mp4",
      "~/Desktop/mockups/versed-mockup-2-1404.mp4",
    ]);
  });

  it("joins bare names to the session's cwd when the message named no directory", () => {
    expect(mediaCandidatesIn("Rendered `hero.png`.", "/work/site")).toEqual(["/work/site/hero.png"]);
    // A cwd without its trailing separator must not produce `/work/sitehero.png`.
    expect(mediaCandidatesIn("Rendered `hero.png`.", "/work/site/")).toEqual(["/work/site/hero.png"]);
  });

  it("takes the directory of a non-media path as a place its siblings may live", () => {
    expect(mediaCandidatesIn("see ~/out/README.md, and `hero.png`", null)).toEqual(["~/out/hero.png"]);
  });

  it("does not ask twice about a file it already has a full path for", () => {
    expect(mediaCandidatesIn("`clip.mp4` is at /a/clip.mp4", "/a")).toEqual(["/a/clip.mp4"]);
  });

  it("leaves sentence punctuation out of the path", () => {
    expect(mediaCandidatesIn("It is at /a/clip.mp4.", null)).toEqual(["/a/clip.mp4"]);
    expect(mediaCandidatesIn("(see /a/shot.png)", null)).toEqual(["/a/shot.png"]);
    expect(mediaCandidatesIn("in `~/out/`. Named `a.png`", null)).toEqual(["~/out/a.png"]);
    /* The case that makes the trim load-bearing rather than a belt: a path with no directory above
       the root has no directory to fall back on, so if the full stop stays attached the file is
       lost entirely instead of being rejoined from its bare name. */
    expect(mediaCandidatesIn("saved to /clip.mp4.", null)).toEqual(["/clip.mp4"]);
  });

  it("proposes nothing for prose with no files in it", () => {
    expect(mediaCandidatesIn("All three encodes finished cleanly.", "/work")).toEqual([]);
    // A non-media file is not a candidate however it is spelled.
    expect(mediaCandidatesIn("Updated /a/index.ts and /a/.env", "/work")).toEqual([]);
  });

  it("caps what one message can ask about", () => {
    const names = Array.from({ length: 40 }, (_, i) => `\`f${i}.png\``).join(" ");
    expect(mediaCandidatesIn(`in \`/out/\`: ${names}`, "/work").length).toBe(MAX_MEDIA_CANDIDATES);
  });

  it("dedupes a name that resolves the same way twice", () => {
    // Two mentions of one directory, one filename: one candidate, not two.
    expect(mediaCandidatesIn("in `/out/` — see `/out/` — `a.png`", null)).toEqual(["/out/a.png"]);
  });
});

describe("directoriesNamedIn", () => {
  it("finds the folder a real clipboard-save command wrote into, quoted the way osascript needs", () => {
    // Verbatim from the session that made the forgot-it-by-lunch deck.
    const command = "D=~/Realm/work/versed/content/decks/forgot-it-by-lunch/photos; mkdir -p $D; osascript -e 'clipboard info' 2>&1 | head -3; osascript -e \"set png to (the clipboard as «class PNGf»)\" -e \"set f to open for access POSIX file \\\"$D/01.png\\\" with write permission\" -e \"set eof of f to 0\" -e \"write png to f\" -e \"close access f\" 2>&1 | tail -2; sips -g pixelWidth -g pixelHeight $D/01.png 2>/dev/null | tail -2";
    // THE mutant: trimEdge leaving the `;` on, which names a folder that does not exist.
    expect(directoriesNamedIn(command)).toContain("~/Realm/work/versed/content/decks/forgot-it-by-lunch/photos");
  });

  it("names the folder a cd went into, and the folder of a file it ran", () => {
    const dirs = directoriesNamedIn("cd ~/Realm/work/versed/content/decks && node compose.mjs forgot-it-by-lunch v1");
    // THE mutants: only file paths count, so a bare `cd` target is lost; or its parent is named too,
    // which widens every sweep by a level for nothing.
    expect(dirs).toEqual(["~/Realm/work/versed/content/decks"]);
    expect(directoriesNamedIn("wrote them to ~/out/renders/ and ~/out/notes.md")).toEqual(["~/out/renders", "~/out"]);
  });

  it("dedupes, and keeps paths as written", () => {
    expect(directoriesNamedIn("/a/b/x.png /a/b/y.png")).toEqual(["/a/b"]);
  });
});

describe("filesNamedIn", () => {
  it("names each file path once, as written, without the folders or the sentence's full stop", () => {
    // THE mutant: folders counted as files, so an `ls` of a folder would claim everything in it.
    expect(filesNamedIn("cd ~/out && screencapture -x ~/out/1.png /tmp/s/2.png. ls /tmp/s/ ~/out/1.png")).toEqual(["~/out/1.png", "/tmp/s/2.png"]);
  });
});

describe("documentImageSrc", () => {
  const root = "/Users/me/My Space";
  const shown = (src: string, doc = "note.md") => spaceImageFromMediaUrl(documentImageSrc(src, doc, root));

  it("resolves a picture beside the document, and one in a folder under it", () => {
    expect(shown("pic.png")).toEqual({ root, path: "pic.png" });
    expect(shown("img/pic.png")).toEqual({ root, path: "img/pic.png" });
    expect(shown("./pic.png", "notes/week 1.md")).toEqual({ root, path: "notes/pic.png" });
    expect(shown("../pic.png", "notes/week 1.md")).toEqual({ root, path: "pic.png" });
  });

  it("reads a leading slash as the space folder, the way a repository's own Markdown does", () => {
    expect(shown("/img/pic.png", "notes/week 1.md")).toEqual({ root, path: "img/pic.png" });
  });

  it("decodes the escapes markdown-it writes into a link, and drops a query or fragment", () => {
    expect(shown("my%20pic.png")).toEqual({ root, path: "my pic.png" });
    expect(shown("pic.png?v=2#top")).toEqual({ root, path: "pic.png" });
  });

  it("keeps a climb out of the space for main to refuse", () => {
    expect(shown("../../secret.png", "notes/a.md")).toEqual({ root, path: "../secret.png" });
  });

  it("leaves a src with a scheme, a protocol-relative one, and an empty one alone", () => {
    for (const src of ["https://example.com/a.png", "http://127.0.0.1:8788/a.png", "data:image/png;base64,iVBORw0KGgo=", "//cdn.example.com/a.png", ""]) {
      expect(documentImageSrc(src, "note.md", root)).toBe(src);
    }
  });

  it("leaves it alone without a space folder, or for a file outside the space", () => {
    expect(documentImageSrc("pic.png", "note.md", null)).toBe("pic.png");
    expect(documentImageSrc("pic.png", "/Users/me/Downloads/readme.md", root)).toBe("pic.png");
  });

  it("leaves a Windows file outside the space alone, by drive letter or UNC share", () => {
    for (const doc of ["C:\\Users\\me\\readme.md", "c:/Users/me/readme.md", "\\\\server\\share\\readme.md"]) {
      expect(documentImageSrc("pic.png", doc, root), doc).toBe("pic.png");
    }
  });

  describe("in a file outside the space (#1621)", () => {
    const beside = "http://127.0.0.1:4321/p/tok/doc1/";
    const at = (src: string, doc = "/Users/me/Downloads/notes/readme.md") => documentImageSrc(src, doc, root, beside);

    it("resolves a picture against the file's own folder, through the workspace's preview address", () => {
      expect(at("shot.png")).toBe(`${beside}/Users/me/Downloads/notes/shot.png`);
      expect(at("./img/my%20shot.png?v=2")).toBe(`${beside}/Users/me/Downloads/notes/img/my%20shot.png`);
      expect(at("../up.png")).toBe(`${beside}/Users/me/Downloads/up.png`);
      expect(documentImageSrc("shot.png", "/tmp/out/readme.md", null, beside)).toBe(`${beside}/tmp/out/shot.png`);
    });

    it("encodes each segment, so a ? or # in a name cannot cut the address short", () => {
      expect(at("a%3Fb%23c.png")).toBe(`${beside}/Users/me/Downloads/notes/a%3Fb%23c.png`);
    });

    it("stops a climb at the top of the disk rather than writing it into the address", () => {
      expect(at("../../../../../../etc/x.png")).toBe(`${beside}/etc/x.png`);
    });

    it("leaves alone a leading slash, which has no space folder to mean, and a Windows file", () => {
      expect(at("/img/shot.png")).toBe("/img/shot.png");
      expect(at("%2Fimg/shot.png")).toBe("%2Fimg/shot.png");
      expect(at("%5Cimg/shot.png")).toBe("%5Cimg/shot.png");
      expect(documentImageSrc("shot.png", "C:\\Users\\me\\readme.md", root, beside)).toBe("shot.png");
    });

    it("still draws a file inside the space from the space folder", () => {
      expect(spaceImageFromMediaUrl(documentImageSrc("pic.png", "notes/a.md", root, beside))).toEqual({ root, path: "notes/pic.png" });
    });
  });

  it("reads backslashes as folder separators in the document's path and in the src", () => {
    expect(shown("./pic.png", "notes\\week 1.md")).toEqual({ root, path: "notes/pic.png" });
    expect(shown("../pic.png", "notes\\week 1.md")).toEqual({ root, path: "pic.png" });
    expect(shown("img%5Cpic.png", "notes/week 1.md")).toEqual({ root, path: "notes/img/pic.png" });
  });
});

describe("spaceImageFromMediaUrl", () => {
  it("is not fooled by the plain media URL", () => {
    expect(spaceImageFromMediaUrl(mediaUrl("/a/pic.png"))).toBeNull();
    expect(pathFromMediaUrl(documentImageSrc("pic.png", "note.md", "/a"))).toBeNull();
  });
});
