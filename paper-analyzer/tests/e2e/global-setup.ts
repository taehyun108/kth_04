import { rmSync } from "node:fs";
import path from "node:path";

export default function globalSetup() {
  rmSync(path.join(__dirname, "..", "..", ".e2e-data"), { recursive: true, force: true });
}
