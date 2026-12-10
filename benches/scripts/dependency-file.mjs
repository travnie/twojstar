import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function workspaceDirectory(importMetaUrl) {
  return dirname(dirname(fileURLToPath(importMetaUrl)));
}

export function dependencyFile(importMetaUrl, relativePath) {
  const workspace = workspaceDirectory(importMetaUrl);
  const workspaceRoot = dirname(workspace);
  const repoRoot = dirname(workspaceRoot);
  const candidates = [
    join(workspace, "node_modules", relativePath),
    join(workspaceRoot, "node_modules", relativePath),
    join(repoRoot, "node_modules", relativePath),
    join(repoRoot, "node_modules", ".bun", "node_modules", relativePath),
  ];

  const resolved = candidates.find((candidate) => existsSync(candidate));
  if (resolved) {
    return resolved;
  }

  try {
    const req = createRequire(importMetaUrl);
    return req.resolve(relativePath);
  } catch {
    throw new Error(`Unable to resolve workspace dependency file: ${relativePath}`);
  }
}
