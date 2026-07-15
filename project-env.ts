import { readFile } from "node:fs/promises";
import path from "node:path";

function isMissingFileError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function loadProjectEnv(projectRoot = process.cwd()): Promise<Record<string, string>> {
  try {
    const raw = await readFile(path.join(projectRoot, ".env"), "utf8");
    return Object.fromEntries(
      raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
          const separatorIndex = line.indexOf("=");
          if (separatorIndex === -1) {
            return [line, ""];
          }

          const key = line.slice(0, separatorIndex).trim();
          const value = line.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");
          return [key, value];
        }),
    );
  } catch (error) {
    if (isMissingFileError(error)) {
      return {};
    }

    throw error;
  }
}
