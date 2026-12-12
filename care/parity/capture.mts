/* Runs a parity sequence against the Next.js route handlers and writes the responses to .golden/.
 * Usage (repo root): $env:POSTGRES_DB="care_parity_x"; npx --yes tsx care/parity/capture.mts care/parity/sequences/x.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
}
if (!process.env.POSTGRES_DB?.startsWith("care_parity")) {
  throw new Error("Set POSTGRES_DB to a care_parity* database (see care/parity/README.md).");
}
delete process.env.AUTH_SECRET;
process.env.CLIMBERBOOK_ENV = "test";

type Step = {
  name: string;
  method: string;
  path: string;
  body?: unknown;
  multipart?: { fields?: Record<string, string | string[]>; files?: { field: string; path: string; type: string }[] };
  nextOnly?: boolean;
  fastapiOnly?: boolean;
};

const parityDir = resolve("care/parity");
const sequencePath = resolve(process.argv[2] ?? "");
const steps = JSON.parse(readFileSync(sequencePath, "utf8")) as Step[];
const results: Record<string, unknown> = {};

function lookup(reference: string) {
  const [stepName, ...segments] = reference.split(".");
  let value: unknown = results[stepName];
  for (const segment of segments) {
    value = (value as Record<string, unknown> | undefined)?.[segment];
  }
  if (value === undefined) throw new Error(`Unresolved reference {{${reference}}}`);
  return value;
}

function substitute<T>(value: T): T {
  if (typeof value === "string") {
    const whole = /^\{\{([^}]+)\}\}$/.exec(value);
    if (whole) return lookup(whole[1]) as T;
    return value.replace(/\{\{([^}]+)\}\}/g, (_, reference) => String(lookup(reference))) as T;
  }
  if (Array.isArray(value)) return value.map(substitute) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item)])) as T;
  }
  return value;
}

// /api/care/expenses/123 -> app/api/care/expenses/[id]/route.ts with params {id: "123"}
function resolveRoute(pathname: string) {
  const segments = pathname.replace(/^\//, "").split("/");
  let directory = resolve("app");
  const params: Record<string, string> = {};
  for (const segment of segments) {
    const exact = join(directory, segment);
    if (existsSync(exact)) {
      directory = exact;
      continue;
    }
    const dynamic = ["id", "commentId"]
      .map((name) => [name, join(directory, `[${name}]`)] as const)
      .find(([, path]) => existsSync(path));
    if (!dynamic) throw new Error(`No Next route for ${pathname}`);
    params[dynamic[0]] = decodeURIComponent(segment);
    directory = dynamic[1];
  }
  return { file: join(directory, "route.ts"), params };
}

const { queryPostgres, getPostgresPool } = await import(pathToFileURL(resolve("lib/server/postgres.ts")).href);
const userId = (await queryPostgres("select id from care.users order by created_at, id limit 1")).rows[0].id as string;
const headers = { "X-Climberbook-User-Id": userId };

for (const rawStep of steps) {
  if (rawStep.fastapiOnly) continue;
  const step = substitute(rawStep);
  const url = new URL(step.path, "http://localhost");
  const { file, params } = resolveRoute(url.pathname);
  const module = await import(pathToFileURL(file).href);
  const handler = module[step.method];
  if (!handler) throw new Error(`${step.method} not exported by ${file}`);

  let init: RequestInit = { method: step.method, headers };
  if (step.multipart) {
    const form = new FormData();
    for (const [field, value] of Object.entries(step.multipart.fields ?? {})) {
      for (const item of Array.isArray(value) ? value : [value]) form.append(field, item);
    }
    for (const file of step.multipart.files ?? []) {
      const bytes = readFileSync(join(parityDir, file.path));
      form.append(file.field, new File([bytes], basename(file.path), { type: file.type }));
    }
    init = { ...init, body: form };
  } else if (step.body !== undefined) {
    init = { ...init, headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(step.body) };
  }

  const response: Response = await handler(new Request(url, init), { params: Promise.resolve(params) });
  const type = response.headers.get("content-type") ?? "";
  let json: unknown = null;
  if (type.includes("json")) json = await response.json();
  else results[`${step.name}:bytes`] = (await response.arrayBuffer()).byteLength;
  results[step.name] = json;
  results[`${step.name}:status`] = response.status;
  console.log(`${response.status} ${step.method} ${step.path} (${step.name})`);
}

await getPostgresPool().end();
const goldenDir = join(parityDir, ".golden");
mkdirSync(goldenDir, { recursive: true });
writeFileSync(join(goldenDir, basename(sequencePath)), JSON.stringify(results, null, 2));
console.log(`golden written: ${join(goldenDir, basename(sequencePath))}`);
process.exit(0);
