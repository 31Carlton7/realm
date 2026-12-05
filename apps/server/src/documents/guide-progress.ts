import { emptyGuideProgress, GuideProgressSchema, type GuideProgress } from "@realm/contracts";
import { readIfExists } from "./files";

export async function readGuideProgress(sidecar: string): Promise<GuideProgress> {
  const file = await readIfExists(sidecar);
  if (!file) return emptyGuideProgress();
  try {
    const parsed = GuideProgressSchema.safeParse(JSON.parse(file.text));
    return parsed.success ? parsed.data : emptyGuideProgress();
  } catch { return emptyGuideProgress(); }
}

export function guideScore(progress: GuideProgress): number | null {
  let correct = 0, total = 0;
  for (const topic of Object.values(progress.topics)) {
    const attempt = topic.attempts.at(-1);
    if (!attempt) continue;
    correct += Math.min(attempt.correct, attempt.total);
    total += attempt.total;
  }
  return total > 0 ? correct / total : null;
}
