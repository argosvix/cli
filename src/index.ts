#!/usr/bin/env node
/**
 * @argosvix/cli — agent-driven onboarding CLI.
 *
 *   npx @argosvix/cli init    Browser approval → scoped key issuance → SDK install +
 *                             .env + MCP config + test event, all automatic
 *   npx @argosvix/cli login   Re-authenticate and rewrite the key in .env
 *   npx @argosvix/cli doctor  Setup diagnostics
 *
 * Zero-dep (Node built-ins only).
 */

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

/**
 * Write files containing the API key as owner read/write only (0o600). Previously
 * mcp.json / the Claude Desktop config / .env were written with default permissions
 * (world-readable), letting other users on the same machine read the key. Since
 * writeFileSync's mode never tightens permissions on an existing file, we also
 * chmod after writing (a no-op on Windows).
 */
function writeSecretFile(path: string, content: string): void {
  writeFileSync(path, content, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    /* chmod is unavailable on Windows / some filesystems — best-effort */
  }
}
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { translate, type MessageKey } from "./messages.js";
import { generatePkce, randomCallbackPath } from "./pkce.js";
import {
  buildAuthorizeUrl,
  buildGateQuery,
  detectRuntime,
  ensureGitignoreEnv,
  installCommand,
  mergeMcpConfig,
  parsePackageVersion,
  resolveProjectFlag,
  upsertEnv,
  wrapSnippet,
  type ProjectInfo,
  type Runtime,
} from "./project.js";

const API_BASE = process.env["ARGOSVIX_API_BASE"] ?? "https://ingest.argosvix.com";
const DASHBOARD_BASE =
  process.env["ARGOSVIX_DASHBOARD_BASE"] ?? "https://dashboard.argosvix.com";
// Language for the browser approval page, completion link, and CLI output (ja, otherwise en).
// Defaults to the OS locale (avoids sending Japanese environments to /en; override
// explicitly with ARGOSVIX_LOCALE).
const SYSTEM_LOCALE = Intl.DateTimeFormat().resolvedOptions().locale ?? "en";
const LOCALE =
  process.env["ARGOSVIX_LOCALE"] ?? (SYSTEM_LOCALE.startsWith("ja") ? "ja" : "en");
const AUTH_TIMEOUT_MS = 15 * 60 * 1000;

/** User-facing copy for LOCALE (ja, otherwise en). Missing keys fall back to English. */
function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(LOCALE, key, params);
}

function log(msg = ""): void {
  // eslint-disable-next-line no-console
  console.log(msg);
}
function die(msg: string): never {
  // eslint-disable-next-line no-console
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

function openBrowser(url: string): void {
  const p = platform();
  try {
    if (p === "win32") {
      // explorer.exe treats the URL as a single argument (avoids cmd's `&`
      // interpretation / injection). No shell involved. explorer may exit 1
      // even on success, but the browser still launches, so ignore it.
      spawn("explorer.exe", [url], { stdio: "ignore", detached: true }).unref();
    } else if (p === "darwin") {
      spawn("open", [url], { stdio: "ignore", detached: true }).unref();
    } else {
      spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
    }
  } catch {
    // If auto-launching the browser fails, the URL is already printed, so continue.
  }
}

/** fetch with a timeout (so the CLI never hangs indefinitely after the callback). */
async function fetchWithTimeout(
  url: string,
  opts: RequestInit,
  ms = 15000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface AuthResult {
  apiKey: string;
  scopes: string[];
  accountId: string;
}

/** Loopback PKCE flow: browser approval → receive a scoped key. */
async function authenticate(): Promise<AuthResult> {
  const { verifier, challenge, state } = generatePkce();
  const callbackPath = randomCallbackPath();

  const { code } = await new Promise<{ code: string }>((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        if (u.pathname !== callbackPath) {
          res.writeHead(404).end("not found");
          return;
        }
        const err = u.searchParams.get("error");
        const gotState = u.searchParams.get("state");
        const gotCode = u.searchParams.get("code");
        // CSRF: the state must match. On mismatch, **ignore without closing** and
        // keep waiting for the legitimate callback (a stray or hostile wrong-state
        // request must not kill the flow; the timeout is the ultimate backstop).
        if (gotState !== state) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(
            `<h3>${t("htmlStateMismatch")}</h3>`,
          );
          return;
        }
        if (err || !gotCode) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(
            `<h3>${t("htmlCancelled")}</h3>`,
          );
          server.close();
          reject(new Error(err ?? "no code returned"));
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
          `<h3>${t("htmlConnected")}</h3>`,
        );
        server.close();
        resolve({ code: gotCode });
      } catch (e) {
        res.writeHead(500).end("error");
        server.close();
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });

    server.on("error", (e) => reject(e));
    // 127.0.0.1 + port 0 = let the OS assign a free port.
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("failed to bind loopback server"));
        return;
      }
      const port = addr.port;
      const authUrl = buildAuthorizeUrl(DASHBOARD_BASE, LOCALE, {
        state,
        challenge,
        port,
        path: callbackPath,
      });
      log(t("browserApprove"));
      log(`  ${authUrl}\n`);
      log(`  ${t("noAccountHint")}\n`);
      openBrowser(authUrl);
    });

    setTimeout(() => {
      server.close();
      reject(new Error(t("authTimeout")));
    }, AUTH_TIMEOUT_MS).unref?.();
  });

  // Exchange the code + PKCE verifier at the token endpoint → mint a scoped key.
  const res = await fetchWithTimeout(`${API_BASE}/v1/cli/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(t("tokenExchangeFailed", { status: res.status, error: body.error ?? "" }));
  }
  const body = (await res.json().catch(() => null)) as AuthResult | null;
  // Validate the response (never write an empty key from a broken response).
  if (
    !body ||
    typeof body.apiKey !== "string" ||
    !body.apiKey.startsWith("argk_") ||
    typeof body.accountId !== "string"
  ) {
    throw new Error(t("tokenUnexpectedResponse"));
  }
  return { apiKey: body.apiKey, accountId: body.accountId, scopes: body.scopes ?? [] };
}

function readFileSafe(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

function ensureGitignore(cwd: string): void {
  const giPath = join(cwd, ".gitignore");
  const gi = readFileSafe(giPath);
  const nextGi = ensureGitignoreEnv(gi);
  if (nextGi !== gi) {
    writeFileSync(giPath, nextGi, "utf8");
    log(t("gitignoreUpdated"));
  }
}

function writeEnvAndGitignore(
  cwd: string,
  apiKey: string,
  projectId: string | null,
): void {
  const envPath = join(cwd, ".env");
  let next = upsertEnv(readFileSafe(envPath), "ARGOSVIX_API_KEY", apiKey);
  if (projectId) next = upsertEnv(next, "ARGOSVIX_PROJECT_ID", projectId);
  writeSecretFile(envPath, next);
  log(projectId ? t("envWrittenWithProject") : t("envWritten"));
  ensureGitignore(cwd);
}

function claudeDesktopConfigPath(): string | null {
  const p = platform();
  if (p === "win32") {
    const appData = process.env["APPDATA"];
    return appData ? join(appData, "Claude", "claude_desktop_config.json") : null;
  }
  if (p === "darwin") {
    return join(homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  return join(homedir(), ".config", "Claude", "claude_desktop_config.json");
}

function writeMcpConfig(path: string, apiKey: string, label: string): void {
  let existing: Record<string, unknown> | null = null;
  const raw = readFileSafe(path);
  if (raw) {
    try {
      existing = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      log(t("mcpInvalidJson", { label, path }));
      return;
    }
  }
  // When the display locale is ja, align the MCP server's description language to ja too (default is en).
  const merged = mergeMcpConfig(existing, apiKey, LOCALE);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeSecretFile(path, `${JSON.stringify(merged, null, 2)}\n`);
    log(t("mcpConfigured", { label }));
  } catch {
    log(t("mcpWriteFailed", { label, path }));
  }
}

function configureMcp(apiKey: string): void {
  // Cursor = ~/.cursor/mcp.json (created if missing; the primary agent-native path).
  writeMcpConfig(join(homedir(), ".cursor", "mcp.json"), apiKey, "Cursor");
  // Claude Desktop = only update when the config directory already exists (don't pollute machines without it installed).
  const claudePath = claudeDesktopConfigPath();
  if (claudePath && existsSync(dirname(claudePath))) {
    writeMcpConfig(claudePath, apiKey, "Claude Desktop");
  }
}

async function installSdk(runtime: Runtime, cwd: string): Promise<void> {
  const cmd = installCommand(runtime);
  if (!cmd) {
    log(t("sdkDetectFailed"));
    return;
  }
  const cmdLine = `${cmd.cmd} ${cmd.args.join(" ")}`;
  log(t("sdkInstalling", { cmd: cmdLine }));
  const r = await spawnInherit(cmd.cmd, cmd.args, cwd);
  if (r === 0) log(t("sdkInstalled"));
  else log(t("sdkInstallFailed", { cmd: cmdLine }));
}

function spawnInherit(cmd: string, args: string[], cwd: string): Promise<number> {
  // npm/pip can be .cmd files on Windows, so launch through the shell there.
  const useShell = platform() === "win32";
  return new Promise<number>((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", shell: useShell });
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", () => resolve(1));
  });
}

/** Fetch the account's project list and decide where to record. null = no explicit choice (account default). */
async function chooseProject(
  apiKey: string,
  flag: string | null,
): Promise<ProjectInfo | null> {
  let projects: ProjectInfo[] = [];
  try {
    const res = await fetchWithTimeout(`${API_BASE}/v1/projects`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return null; // no project feature / fetch failed = fall back to default
    const body = (await res.json()) as { projects?: ProjectInfo[] };
    projects = body.projects ?? [];
  } catch {
    return null;
  }
  if (projects.length === 0) return null;

  // The --project flag takes top priority. A non-match is a hard error (prevents mix-ups).
  const { choice, error } = resolveProjectFlag(projects, flag);
  if (error) die(error);
  if (choice) return choice;

  // Prompt only on an interactive terminal with multiple projects (non-TTY, e.g. agent runs, gets the default).
  if (process.stdin.isTTY && process.stdout.isTTY && projects.length > 1) {
    return await promptProject(projects);
  }
  return null; // non-interactive / single project = fall back to account default
}

async function promptProject(projects: ProjectInfo[]): Promise<ProjectInfo | null> {
  log(t("projectPrompt"));
  projects.forEach((p, i) =>
    log(`  [${i + 1}] ${p.name}${p.isDefault ? " (default)" : ""}`),
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ans = await new Promise<string>((resolve) =>
    rl.question(t("projectPromptInput"), resolve),
  );
  rl.close();
  const idx = Number.parseInt(ans.trim(), 10);
  if (Number.isInteger(idx) && idx >= 1 && idx <= projects.length) {
    return projects[idx - 1] ?? null;
  }
  return projects.find((p) => p.isDefault) ?? null;
}

async function sendTestEvent(apiKey: string, projectId: string | null): Promise<boolean> {
  const now = new Date().toISOString();
  const record = {
    id: `cli_setup_${Date.now()}`,
    provider: "openai",
    model: "gpt-4o-mini",
    timestamp: now,
    promptTokens: 8,
    completionTokens: 4,
    totalTokens: 12,
    costUsd: 0.0001,
    latencyMs: 120,
    tags: { service: "argosvix-cli-setup" },
  };
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  if (projectId) headers["X-Project-Id"] = projectId;
  try {
    const res = await fetchWithTimeout(`${API_BASE}/v1/ingest`, {
      method: "POST",
      headers,
      body: JSON.stringify({ records: [record] }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function verifyKey(apiKey: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/v1/query/calls`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ limit: 1 }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function existingKey(cwd: string): string | null {
  const env = readFileSafe(join(cwd, ".env"));
  // With quoted values like `ARGOSVIX_API_KEY="argk_..."` or a trailing comment, the
  // old \S+ pattern captured the quotes too, producing an invalid Bearer "argk_..." token.
  // Strip quotes and accept only the argk_ format (anything else = null = re-auth).
  const m = /^ARGOSVIX_API_KEY=\s*["']?(argk_[A-Za-z0-9_-]+)["']?/m.exec(env);
  return m?.[1] ?? null;
}

function existingProjectId(cwd: string): string | null {
  const env = readFileSafe(join(cwd, ".env"));
  const m = /^ARGOSVIX_PROJECT_ID=(\S+)$/m.exec(env);
  return m?.[1] ?? null;
}

async function cmdInit(opts: { forceLogin: boolean; project: string | null }): Promise<void> {
  const cwd = process.cwd();
  log(t("welcome"));

  let apiKey = existingKey(cwd);
  let projectId: string | null = null;
  if (apiKey && !opts.forceLogin) {
    // Reuse the existing key (don't mint new keys on transient verification failures).
    log(t("reuseExistingKey"));
    projectId = existingProjectId(cwd);
    if (opts.project) {
      // An explicit --project switches the project even when reusing the key.
      const p = await chooseProject(apiKey, opts.project);
      projectId = p?.id ?? projectId;
    }
    writeEnvAndGitignore(cwd, apiKey, projectId);
  } else {
    const auth = await authenticate();
    apiKey = auth.apiKey;
    log(t("authComplete", { account: auth.accountId, scopes: auth.scopes.join(", ") }));
    const p = await chooseProject(apiKey, opts.project);
    projectId = p?.id ?? null;
    if (p) log(t("projectSelected", { name: p.name }));
    writeEnvAndGitignore(cwd, apiKey, projectId);
  }

  const runtime = detectRuntime({
    packageJson: existsSync(join(cwd, "package.json")),
    pyproject: existsSync(join(cwd, "pyproject.toml")),
    requirements: existsSync(join(cwd, "requirements.txt")),
  });
  await installSdk(runtime, cwd);
  configureMcp(apiKey);
  // The MCP server launches via npx, so Node/npm is required. In Python projects,
  // recording (via the SDK) works, but tell the user that the "ask your data in
  // Cursor" MCP won't start without Node.
  if (runtime === "python") {
    log(t("pythonMcpNote"));
  }

  log(t("wrapIntro"));
  log(wrapSnippet(runtime, projectId != null, LOCALE).split("\n").map((l) => `  ${l}`).join("\n"));

  log(t("sendingTestEvent"));
  const ok = await sendTestEvent(apiKey, projectId);
  log(ok ? t("testEventOk") : t("testEventFailed"));

  log(t("done"));
  log(`  ${DASHBOARD_BASE}/${LOCALE}/overview`);
}

async function cmdLogin(): Promise<void> {
  const auth = await authenticate();
  log(t("authCompleteShort", { account: auth.accountId }));
  // login preserves any existing ARGOSVIX_PROJECT_ID line (projectId null = upsert the API key only).
  writeEnvAndGitignore(process.cwd(), auth.apiKey, null);
}

async function cmdDoctor(): Promise<void> {
  const cwd = process.cwd();
  log(t("doctorHeader"));
  const key = existingKey(cwd);
  log(key ? t("doctorKeyPresent") : t("doctorKeyMissing"));
  if (key) {
    log((await verifyKey(key)) ? t("doctorKeyValid") : t("doctorKeyInvalid"));
  }
  const cursor = join(homedir(), ".cursor", "mcp.json");
  log(
    existsSync(cursor) && /argosvix/.test(readFileSafe(cursor))
      ? t("doctorMcpConfigured")
      : t("doctorMcpMissing"),
  );
  const runtime = detectRuntime({
    packageJson: existsSync(join(cwd, "package.json")),
    pyproject: existsSync(join(cwd, "pyproject.toml")),
    requirements: existsSync(join(cwd, "requirements.txt")),
  });
  log(t("doctorRuntime", { runtime }));
}

/** Extract `--project <value>` or `--project=<value>`. */
function parseProjectFlag(argv: string[]): string | null {
  const eq = argv.find((a) => a.startsWith("--project="));
  if (eq) return eq.slice("--project=".length) || null;
  const i = argv.indexOf("--project");
  if (i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith("--")) {
    return argv[i + 1]!;
  }
  return null;
}

// argosvix eval-gate = CI regression gate. Compares a candidate run against a baseline
// and fails the build with exit 1 on regression. A thin wrapper over the backend's
// GET /v1/eval-runs/gate.
async function cmdEvalGate(argv: string[]): Promise<void> {
  const cwd = process.cwd();
  const key = process.env["ARGOSVIX_API_KEY"] ?? existingKey(cwd);
  if (!key) die("ARGOSVIX_API_KEY not found in env or .env (run: argosvix login)");
  const built = buildGateQuery(argv);
  if (!built.ok) die(built.error);
  const res = await fetchWithTimeout(`${API_BASE}/v1/eval-runs/gate?${built.query}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    pass?: boolean;
    verdict?: string;
    violations?: string[];
    baselineResolved?: boolean;
    error?: string;
  };
  if (!res.ok) {
    die(`eval gate request failed (HTTP ${res.status})${body.error ? `: ${body.error}` : ""}`);
  }
  if (body.pass === true) {
    log(`✓ eval gate PASS (verdict: ${body.verdict ?? "unknown"})`);
    if (body.baselineResolved === false) {
      log("  (no prior baseline — passing as first run)");
    }
    return;
  }
  log(`✖ eval gate FAIL (verdict: ${body.verdict ?? "unknown"})`);
  for (const v of body.violations ?? []) log(`  - ${v}`);
  process.exit(1);
}

/** This package's version (../package.json works from both dist/index.js and src). */
function cliVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    return parsePackageVersion(raw);
  } catch {
    return "unknown";
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0] ?? "init";
  const forceLogin = argv.includes("--force-login");
  const project = parseProjectFlag(argv);
  try {
    if (command === "--version" || command === "-V" || command === "version") {
      log(cliVersion());
    } else if (command === "init") await cmdInit({ forceLogin, project });
    else if (command === "login") await cmdLogin();
    else if (command === "doctor") await cmdDoctor();
    else if (command === "eval-gate") await cmdEvalGate(argv.slice(1));
    else if (command === "--help" || command === "-h" || command === "help") {
      log("Usage: argosvix <init|login|doctor|eval-gate> [--project <name|id>] [--force-login] [--version]");
      log("  eval-gate --candidate <runId> (--baseline <id> | --baseline-name <name>)");
      log("            [--max-mean-drop N] [--max-new-failures N] [--max-criterion-drop N]");
      log("            [--allow-missing-baseline]");
    } else {
      die(`unknown command: ${command} (init|login|doctor|eval-gate)`);
    }
  } catch (e) {
    die(e instanceof Error ? e.message : String(e));
  }
}

void main();
