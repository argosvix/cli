/**
 * Pure helpers for project detection / .env / MCP config / wrap snippets.
 * The caller (index.ts) does all actual fs IO; everything here stays pure and testable.
 */

import { translate } from "./messages.js";

export type Runtime = "node" | "python" | "unknown";

export function detectRuntime(files: {
  packageJson: boolean;
  pyproject: boolean;
  requirements: boolean;
}): Runtime {
  if (files.packageJson) return "node";
  if (files.pyproject || files.requirements) return "python";
  return "unknown";
}

/** SDK install command per detected runtime. null for unknown. */
export function installCommand(runtime: Runtime): { cmd: string; args: string[] } | null {
  if (runtime === "node") return { cmd: "npm", args: ["install", "@argosvix/sdk"] };
  if (runtime === "python") return { cmd: "pip", args: ["install", "argosvix"] };
  return null;
}

/**
 * Wrap snippet for an agent (Claude/Cursor) to apply.
 * By design the CLI never rewrites source files blindly; it presents an exact
 * snippet and leaves applying the code wrap to the agent.
 */
export function wrapSnippet(runtime: Runtime, withProject = false, locale = "en"): string {
  if (runtime === "python") {
    const cfg = withProject
      ? 'ArgosvixConfig(api_key=os.environ["ARGOSVIX_API_KEY"], project_id=os.environ.get("ARGOSVIX_PROJECT_ID"))'
      : 'ArgosvixConfig(api_key=os.environ["ARGOSVIX_API_KEY"])';
    return [
      "import os",
      "from openai import OpenAI",
      "from argosvix import wrap, ArgosvixConfig",
      "",
      `client = wrap(OpenAI(), ${cfg})`,
      `# ${translate(locale, "wrapComment")}`,
    ].join("\n");
  }
  // node / unknown get the TS/JS example.
  const cfg = withProject
    ? "{ apiKey: process.env.ARGOSVIX_API_KEY, projectId: process.env.ARGOSVIX_PROJECT_ID }"
    : "{ apiKey: process.env.ARGOSVIX_API_KEY }";
  return [
    'import OpenAI from "openai";',
    'import { wrap } from "@argosvix/sdk";',
    "",
    `const client = wrap(new OpenAI(), ${cfg});`,
    `// ${translate(locale, "wrapComment")}`,
  ].join("\n");
}

export interface ProjectInfo {
  id: string;
  name: string;
  isDefault?: boolean;
}

/**
 * Resolve a project from the `--project <name|id>` flag (pure).
 * Returns: { choice } on match / { error } when the flag matches nothing /
 * { choice: null } when no flag was given (caller prompts or falls back to default).
 */
export function resolveProjectFlag(
  projects: ProjectInfo[],
  flag: string | null,
): { choice: ProjectInfo | null; error?: string } {
  if (!flag) return { choice: null };
  const m = projects.find((p) => p.id === flag || p.name === flag);
  if (!m) {
    const names = projects.map((p) => p.name).join(", ") || "(none)";
    return { choice: null, error: `project not found: "${flag}" (available: ${names})` };
  }
  return { choice: m };
}

/**
 * Upsert ARGOSVIX_API_KEY into .env text (replace an existing line, append otherwise).
 * Never clobbers existing content (all other lines are preserved).
 */
export function upsertEnv(existing: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, "m");
  if (re.test(existing)) {
    return existing.replace(re, line);
  }
  const trimmed = existing.replace(/\s*$/, "");
  return trimmed.length > 0 ? `${trimmed}\n${line}\n` : `${line}\n`;
}

/** Append .env to .gitignore if missing (prevents accidentally committing secrets). */
export function ensureGitignoreEnv(existing: string): string {
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(".env")) return existing;
  const trimmed = existing.replace(/\s*$/, "");
  const prefix = trimmed.length > 0 ? `${trimmed}\n` : "";
  return `${prefix}.env\n`;
}

/** Build the dashboard consent page URL (pure, so the contract is testable). */
export function buildAuthorizeUrl(
  dashboardBase: string,
  locale: string,
  p: { state: string; challenge: string; port: number; path: string },
): string {
  const base = dashboardBase.replace(/\/+$/, "");
  return (
    `${base}/${locale}/cli/authorize` +
    `?state=${encodeURIComponent(p.state)}` +
    `&code_challenge=${encodeURIComponent(p.challenge)}` +
    `&port=${p.port}` +
    `&path=${encodeURIComponent(p.path)}`
  );
}

interface McpConfig {
  mcpServers?: Record<string, unknown>;
  [k: string]: unknown;
}

/**
 * Idempotently merge the argosvix server into an MCP config (Cursor / Claude Desktop).
 * Preserves any other existing server entries and overwrites only the argosvix key.
 * Launches via `npx -y @argosvix/mcp-server` (no global install required).
 * ARGOSVIX_MCP_LANG=ja is included in env only when the locale is ja
 * (the MCP server's description language defaults to en, so it's omitted for en).
 */
export function mergeMcpConfig(
  existing: McpConfig | null,
  apiKey: string,
  locale = "en",
): McpConfig {
  const base: McpConfig = existing && typeof existing === "object" ? { ...existing } : {};
  const servers: Record<string, unknown> = {
    ...(base.mcpServers && typeof base.mcpServers === "object" ? base.mcpServers : {}),
  };
  const env: Record<string, string> = { ARGOSVIX_API_KEY: apiKey };
  if (locale === "ja") env["ARGOSVIX_MCP_LANG"] = "ja";
  servers.argosvix = {
    command: "npx",
    args: ["-y", "@argosvix/mcp-server"],
    env,
  };
  return { ...base, mcpServers: servers };
}

/** Extract a flag value from argv (supports both --name value and --name=value). */
export function flagValue(argv: string[], name: string): string | null {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith("--")) return argv[i + 1]!;
  return null;
}

/**
 * Build the query string for `argosvix eval-gate` (pure function = testable).
 * candidate is required, plus either baseline or baseline-name. Thresholds are optional.
 */
export function buildGateQuery(
  argv: string[],
): { ok: true; query: string } | { ok: false; error: string } {
  const candidate = flagValue(argv, "candidate");
  if (!candidate || !/^\d+$/.test(candidate)) {
    return { ok: false, error: "--candidate <runId> (positive integer) required" };
  }
  const baseline = flagValue(argv, "baseline");
  const baselineName = flagValue(argv, "baseline-name");
  if (!baseline && !baselineName) {
    return { ok: false, error: "--baseline <id> or --baseline-name <name> required" };
  }
  if (baseline && !/^\d+$/.test(baseline)) {
    return { ok: false, error: "--baseline must be a positive integer" };
  }
  const params = new URLSearchParams();
  params.set("candidate", candidate);
  if (baseline) params.set("baseline", baseline);
  if (baselineName) params.set("baselineName", baselineName);
  for (const [flag, qp] of [
    ["max-mean-drop", "maxMeanDrop"],
    ["max-new-failures", "maxNewFailures"],
    ["max-criterion-drop", "maxCriterionDrop"],
  ] as const) {
    const v = flagValue(argv, flag);
    if (v !== null) params.set(qp, v);
  }
  if (argv.includes("--allow-missing-baseline")) {
    params.set("allowMissingBaseline", "true");
  }
  return { ok: true, query: params.toString() };
}

/**
 * Extract the version string from package.json text (for argosvix --version).
 * Broken JSON / missing version yields "unknown" (degraded output beats a CLI that won't start).
 */
export function parsePackageVersion(packageJsonText: string): string {
  try {
    const pkg = JSON.parse(packageJsonText) as { version?: unknown };
    return typeof pkg.version === "string" && pkg.version.length > 0
      ? pkg.version
      : "unknown";
  } catch {
    return "unknown";
  }
}
