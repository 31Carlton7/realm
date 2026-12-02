import { SourceMap } from "node:module";
import { DesignSourceSchema } from "@realm/contracts";
import type { CdpSend } from "./browser-agent";

const MAX_MAP = 4 * 1024 * 1024;

export function reactCreationFrame(stack: string) {
  const [message, runtime, caller] = stack.split("\n", 3);
  if (message !== "Error: react-stack-top-frame" || !runtime || !/\b(?:jsxDEV|jsx|jsxs|createElement)\b/.test(runtime)) return null;
  const frame = caller?.trim().match(/^at (?:.*? \()?([^\s]+):(\d+):(\d+)\)?$/);
  if (!frame) return null;
  return { url: frame[1]!, line: Number(frame[2]), column: Number(frame[3]) };
}

export async function mapDesignSource(send: CdpSend, frame: NonNullable<ReturnType<typeof reactCreationFrame>>, mapping: string) {
  let raw: string | undefined;
  let base = frame.url;
  if (mapping.startsWith("data:")) {
    if (mapping.length > MAX_MAP) return null;
    const response = await fetch(mapping);
    raw = await response.text();
  } else {
    const url = new URL(mapping, frame.url);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    base = url.href;
    const expression = `(async (url) => {
      if (new URL(url).origin !== location.origin) return null;
      const response = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(1000) });
      if (!response.ok || !response.body) return null;
      let bytes = 0, text = "";
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > ${MAX_MAP}) return null;
        text += decoder.decode(chunk, { stream: true });
      }
      return text + decoder.decode();
    })(${JSON.stringify(url.href)})`;
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }) as { result?: { value?: string } };
    raw = result.result?.value;
  }
  if (!raw || raw.length > MAX_MAP) return null;
  const map = JSON.parse(raw);
  const pos = new SourceMap(map).findEntry(frame.line - 1, frame.column - 1);
  if (!("originalSource" in pos) || pos.generatedLine !== frame.line - 1) return null;
  const file = map.sourceRoot ? new URL(pos.originalSource, new URL(map.sourceRoot.endsWith("/") ? map.sourceRoot : `${map.sourceRoot}/`, base)).href : pos.originalSource;
  const parsed = DesignSourceSchema.safeParse({ file, line: pos.originalLine + 1, column: pos.originalColumn + 1 });
  return parsed.success ? parsed.data : null;
}
