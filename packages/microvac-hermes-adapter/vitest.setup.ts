import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

// Skill syncing writes agent skills directories under the Paperclip instance
// (ADR 0028). Point every test file at a throwaway instance so a test never
// touches the real ~/.paperclip.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "microvac-hermes-adapter-home-"));
process.env.PAPERCLIP_HOME = home;
process.env.PAPERCLIP_INSTANCE_ID = "test";

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
});
