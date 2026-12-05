import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

export const releaseVersionPattern = /^\d+\.\d+\.\d+$/;

export async function readReleaseBuild(root) {
  const context = {};
  vm.runInNewContext(await readFile(path.join(root, "herdharbor-build.js"), "utf8"), context, { timeout: 1000 });
  const build = context.HerdHarborBuild;
  if (typeof build?.version !== "string" || !releaseVersionPattern.test(build.version) ||
      typeof build?.buildId !== "string" || !build.buildId.trim()) {
    throw new Error("Missing or invalid HerdHarbor build descriptor.");
  }
  return build;
}
