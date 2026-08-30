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

/**
 * Build the `claude mcp add` argv for Claude Code (pure function = testable).
 *
 * ⚠ Flag order matters: if the server name comes directly after an `--env` pair, the
 * Claude CLI reads the name as another KEY=value pair and rejects it (official docs,
 * verified 2026-07-28). Always keep `--scope user` between the last `--env` and the name.
 */
export function claudeCodeMcpAddArgs(apiKey: string, locale = "en"): string[] {
  const args = ["mcp", "add", "--env", `ARGOSVIX_API_KEY=${apiKey}`];
  if (locale === "ja") args.push("--env", "ARGOSVIX_MCP_LANG=ja");
  args.push("--scope", "user", "argosvix", "--", "npx", "-y", "@argosvix/mcp-server");
  return args;
}

/** 外部コマンド 1 回の結果。⚠ exit code だけでは失敗の種類を区別できない。 */
export interface RunResult {
  code: number;
  /** stdout + stderr の連結(判定に使うのは "already exists" の有無だけ)。 */
  output: string;
  timedOut: boolean;
}

/**
 * Claude Code 登録の判断の流れ(純関数 = 偽の実行器でテストできる)。
 *
 * 実測(2026-07-28、Claude Code 2.1.211 実機)に基づく設計:
 *   - 新規: add 1 回で完了(remove は一度も走らない)
 *   - 既存名: add は **exit 1 + 出力 "already exists"** で、キーは更新されない。
 *     回転には remove → 再 add が必須
 *
 * 🔴 **remove してよいのは "already exists" と確認できたときだけ。** exit code だけ見て
 * remove すると、timeout・権限エラー・壊れた config など別の失敗でも、動いていた既存
 * 設定を消して前より悪くする(2026-07-28 Codex round 2 SHIP BLOCKER)。timeout は
 * 「まだ書き込み中かもしれない」でもあるので、なおさら触らない。
 * remove が失敗したら再 add もしない(状態が分からないまま重ねない)。
 */
export async function runClaudeCodeSetup(
  run: (args: string[]) => Promise<RunResult>,
  apiKey: string,
  locale = "en",
): Promise<"configured" | "failed" | "cli-missing"> {
  if ((await run(["--version"])).code !== 0) return "cli-missing";

  const first = await run(claudeCodeMcpAddArgs(apiKey, locale));
  if (first.code === 0) return "configured";
  if (first.timedOut || !/already exists/i.test(first.output)) return "failed";

  const removed = await run(claudeCodeMcpRemoveArgs());
  if (removed.code !== 0) return "failed";

  const second = await run(claudeCodeMcpAddArgs(apiKey, locale));
  return second.code === 0 ? "configured" : "failed";
}

/** argv for removing a previously-added server (ignore failures = first run has nothing to remove). */
export function claudeCodeMcpRemoveArgs(): string[] {
  return ["mcp", "remove", "--scope", "user", "argosvix"];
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

// Codex CLI keeps its MCP servers in ~/.codex/config.toml ([mcp_servers.<name>] tables).
// Appending a complete table is structurally safe in TOML (a new [header] always closes
// the previous table), so no TOML parser is needed (the CLI is deliberately zero-dep).
// An existing argosvix block is replaced in place (so a rotated API key is picked up,
// mirroring the JSON paths). Two TOML pitfalls handled without a parser (Codex review):
//   - the header match is line-anchored, so "# [mcp_servers.argosvix]" comment lines
//     never count as an existing block
//   - the replacement range swallows descendant tables ([mcp_servers.argosvix.env]
//     etc.) — leaving one behind would conflict with the inline `env = {...}` and
//     make the whole file unparseable for Codex
// Residual risk (accepted): a multi-line string whose content happens to contain a
// line exactly matching a table header would confuse the splice; a realistic Codex
// config does not contain such strings, and a parser dependency is not worth it here.
export function upsertCodexToml(existing: string, apiKey: string): string {
  const block = [
    "[mcp_servers.argosvix]",
    'command = "npx"',
    'args = ["-y", "@argosvix/mcp-server"]',
    `env = { ARGOSVIX_API_KEY = "${apiKey}" }`,
    "",
  ].join("\n");
  const headerMatch = /^[ \t]*\[mcp_servers\.argosvix\][ \t]*\r?$/m.exec(existing);
  if (!headerMatch) {
    const sep =
      existing.length === 0 || existing.endsWith("\n\n")
        ? ""
        : existing.endsWith("\n")
          ? "\n"
          : "\n\n";
    return `${existing}${sep}${block}`;
  }
  const start = headerMatch.index;
  // End = the next table header that is NOT the argosvix table or one of its
  // descendants ([mcp_servers.argosvix.*] / [[mcp_servers.argosvix.*]]).
  const afterHeader = start + headerMatch[0].length;
  const rest = existing.slice(afterHeader);
  const nextHeaderRe = /^[ \t]*\[\[?([^\]\r\n]+)/gm;
  let end = existing.length;
  let m: RegExpExecArray | null;
  while ((m = nextHeaderRe.exec(rest)) !== null) {
    const name = m[1].trim();
    if (name === "mcp_servers.argosvix" || name.startsWith("mcp_servers.argosvix.")) {
      continue; // descendant/duplicate table: part of the block being replaced
    }
    end = afterHeader + m.index;
    break;
  }
  return existing.slice(0, start) + block + existing.slice(end);
}
