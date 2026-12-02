import path from "node:path";

export function dataDir(): string {
  return process.env.PAPER_DATA_DIR ? path.resolve(process.env.PAPER_DATA_DIR) : path.join(process.cwd(), "data");
}

/** Paper ids are the first 24 hex characters of the PDF's SHA-256. Anything else is rejected before it touches a path. */
export const PAPER_ID_RE = /^[0-9a-f]{24}$/;

export function isPaperId(id: string): boolean {
  return PAPER_ID_RE.test(id);
}

export function paperDir(id: string): string {
  if (!isPaperId(id)) throw new Error("invalid paper id");
  return path.join(dataDir(), "papers", id);
}
