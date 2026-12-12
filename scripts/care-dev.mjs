// `npm run dev` (repo root or care/web): care API (FastAPI, :8000) + care web (Vite, :5173) with local dev settings.
// Needs the docker compose `db` with migrations applied (`npm run db:migrate`).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = join(root, "care", "api");
const webDir = join(root, "care", "web");
const isWindows = process.platform === "win32";

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const values = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

// .env.local points Postgres at localhost (the docker compose port), like `npm run dev:next`.
const fileEnv = {
  ...readEnvFile(join(root, ".env")),
  ...readEnvFile(join(root, ".env.local")),
};
const pick = (name, fallback) => process.env[name] ?? fileEnv[name] ?? fallback;

const apiEnv = {
  ...process.env,
  CARE_ENV: "local",
  CARE_AUTH_MODE: process.env.CARE_AUTH_MODE ?? "dev",
  POSTGRES_HOST: process.env.POSTGRES_HOST ?? "localhost",
  POSTGRES_PORT: pick("POSTGRES_PORT", "5432"),
  POSTGRES_DB: pick("POSTGRES_DB", "climberbook"),
  POSTGRES_USER: pick("POSTGRES_USER", "climberbook_admin"),
  POSTGRES_PASSWORD: pick("POSTGRES_PASSWORD", ""),
};
if (apiEnv.CARE_AUTH_MODE === "oidc") {
  apiEnv.CARE_PUBLIC_URL ??= "http://localhost:5173";
}
const webEnv = {
  ...process.env,
  CARE_API_URL: process.env.CARE_API_URL ?? "http://localhost:8000",
};

if (!existsSync(join(webDir, "node_modules"))) {
  console.log("[web] installing dependencies (npm ci)...");
  const install = spawnSync("npm", ["ci", "--no-audit", "--no-fund"], {
    cwd: webDir,
    stdio: "inherit",
    shell: isWindows,
  });
  if (install.status !== 0) process.exit(install.status ?? 1);
}

const children = [];
let stopping = false;

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // shell: true wraps the process on Windows, so kill the whole tree.
    if (isWindows) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  }
  process.exit(code);
}

function run(name, command, args, options) {
  const child = spawn(command, args, { ...options, shell: isWindows });
  const prefix = (chunk) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => `[${name}] ${line}\n`)
      .join("");
  child.stdout.on("data", (chunk) => process.stdout.write(prefix(chunk)));
  child.stderr.on("data", (chunk) => process.stderr.write(prefix(chunk)));
  child.on("exit", (code) => {
    console.log(`[${name}] exited with code ${code}`);
    shutdown(code ?? 0);
  });
  children.push(child);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

run(
  "api",
  "python",
  ["-m", "uv", "run", "uvicorn", "app.main:app", "--reload", "--port", "8000"],
  { cwd: apiDir, env: apiEnv },
);
run("web", "npm", ["run", "dev:web"], { cwd: webDir, env: webEnv });

console.log(
  "Opieka: http://localhost:5173/alternating-care  (API: http://localhost:8000)",
);
