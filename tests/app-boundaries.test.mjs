import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

// The Next.js app is training-only. Alternating care (with its platform shell: lobby, friends,
// wall, settings) moved to its own repository (Azure DevOps grzegorzmarcinek/alternatingcare);
// Next.js only redirects to it (next.config.ts).
const root = resolve(import.meta.dirname, "..");

test("the Next.js app holds no alternating care or platform code", () => {
  const removed = [
    "care",
    "components/alternating-care",
    "components/platform",
    "app/(care)",
    "app/alternating-care",
    "app/api/care",
    "app/api/alternating-care",
    "app/api/platform",
  ].filter((path) => existsSync(join(root, path)));
  assert.deepEqual(removed, []);
});