import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";

// The Next.js app is training-only; alternating care (with its platform shell) lives in care/
// (FastAPI + Vite). Neither may import the other.
const root = resolve(import.meta.dirname, "..");

const zones = {
  training: [
    "components/climberbook",
    "components/training-calendar",
    "components/training-session",
    "app/(climberbook)",
    "app/api/v1",
    "app/api/mcp",
    "lib/server/climberbook-repository",
    /^lib\/[^/]+\.ts$/,
    "lib/i18n",
  ],
  care: [/^care\//],
};

const forbidden = {
  training: ["care"],
  care: ["training"],
};

function toPosix(path) {
  return path.split(sep).join("/");
}

function zoneOf(path) {
  for (const [zone, matchers] of Object.entries(zones)) {
    for (const matcher of matchers) {
      if (
        typeof matcher === "string"
          ? path === matcher || path.startsWith(`${matcher}/`) || path.startsWith(`${matcher}.`)
          : matcher.test(path)
      )
        return zone;
    }
  }
  return null;
}

function listSourceFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : [];
  });
}

function resolveSpecifier(file, specifier) {
  if (specifier.startsWith("@/")) return specifier.slice(2);
  if (specifier.startsWith(".")) {
    return toPosix(relative(root, resolve(dirname(file), specifier)));
  }
  return null;
}

test("training code does not import care code", () => {
  const importPattern = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  const violations = [];

  for (const directory of ["app", "components", "lib"]) {
    for (const file of listSourceFiles(join(root, directory))) {
      const source = toPosix(relative(root, file));
      const sourceZone = zoneOf(source);
      if (!sourceZone) continue;
      for (const [, specifier] of readFileSync(file, "utf8").matchAll(importPattern)) {
        const target = resolveSpecifier(file, specifier);
        const targetZone = target && zoneOf(target);
        if (targetZone && forbidden[sourceZone].includes(targetZone)) {
          violations.push(`${source} (${sourceZone}) -> ${specifier} (${targetZone})`);
        }
      }
    }
  }

  assert.deepEqual(violations, []);
});

test("the Next.js app holds no alternating care or platform code", () => {
  const removed = [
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

test("the standalone care web app only imports from its own src", () => {
  const importPattern = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  const careSrc = join(root, "care", "web", "src");
  const violations = [];
  for (const file of listSourceFiles(careSrc)) {
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(importPattern)) {
      const escapes =
        specifier.startsWith("@/") ||
        (specifier.startsWith(".") && relative(careSrc, resolve(dirname(file), specifier)).startsWith(".."));
      if (escapes) violations.push(`${toPosix(relative(root, file))} -> ${specifier}`);
    }
  }
  assert.deepEqual(violations, []);
});