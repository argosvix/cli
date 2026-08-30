import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MESSAGES, translate } from "./messages.js";
import { base64UrlEncode, generatePkce, s256Challenge } from "./pkce.js";
import {
  buildAuthorizeUrl,
  buildGateQuery,
  detectRuntime,
  ensureGitignoreEnv,
  flagValue,
  installCommand,
  mergeMcpConfig,
  parsePackageVersion,
  resolveProjectFlag,
  upsertCodexToml,
  upsertEnv,
  wrapSnippet,
  claudeCodeMcpAddArgs,
  claudeCodeMcpRemoveArgs,
  runClaudeCodeSetup,
} from "./project.js";

describe("pkce", () => {
  it("base64url は +/= を含まない", () => {
    const s = base64UrlEncode(Buffer.from([251, 255, 254, 0, 1, 2]));
    expect(s).not.toMatch(/[+/=]/);
  });

  it("generatePkce: challenge === s256Challenge(verifier)、 state は別物", () => {
    const p = generatePkce();
    expect(p.challenge).toBe(s256Challenge(p.verifier));
    expect(p.verifier).not.toBe(p.state);
    expect(p.challenge.length).toBeGreaterThanOrEqual(43);
  });

  it("s256Challenge は既知ベクトルと一致 (RFC 7636 例)", () => {
    // RFC 7636 Appendix B: example verifier → challenge
    expect(s256Challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});

describe("messages / translate", () => {
  it("locale ja は日本語、 en / 未知 locale は英語 (init 冒頭の welcome)", () => {
    expect(translate("ja", "welcome")).toContain("ようこそ");
    expect(translate("en", "welcome")).toContain("Welcome to Argosvix");
    expect(translate("fr", "welcome")).toContain("Welcome to Argosvix"); // anything but ja = en
  });

  it("params 展開 + ja のキー漏れは英語フォールバック", () => {
    expect(translate("en", "authComplete", { account: "acc_1", scopes: "ingest" })).toBe(
      "✓ Authenticated (account acc_1, scopes: ingest)",
    );
    expect(translate("ja", "projectSelected", { name: "本番" })).toBe(
      "✓ 記録先プロジェクト: 本番",
    );
    // Temporarily delete a key from the ja dictionary → falls back to English
    const saved = MESSAGES.ja.welcome;
    delete MESSAGES.ja.welcome;
    try {
      expect(translate("ja", "welcome")).toContain("Welcome to Argosvix");
    } finally {
      MESSAGES.ja.welcome = saved;
    }
  });
});

describe("detectRuntime / installCommand", () => {
  it("package.json → node", () => {
    expect(
      detectRuntime({ packageJson: true, pyproject: false, requirements: false }),
    ).toBe("node");
  });
  it("pyproject / requirements → python", () => {
    expect(
      detectRuntime({ packageJson: false, pyproject: true, requirements: false }),
    ).toBe("python");
    expect(
      detectRuntime({ packageJson: false, pyproject: false, requirements: true }),
    ).toBe("python");
  });
  it("何もなし → unknown、 install コマンドなし", () => {
    const rt = detectRuntime({ packageJson: false, pyproject: false, requirements: false });
    expect(rt).toBe("unknown");
    expect(installCommand(rt)).toBeNull();
  });
  it("node=npm @argosvix/sdk、 python=pip argosvix", () => {
    expect(installCommand("node")).toEqual({ cmd: "npm", args: ["install", "@argosvix/sdk"] });
    expect(installCommand("python")).toEqual({ cmd: "pip", args: ["install", "argosvix"] });
  });
});

describe("wrapSnippet", () => {
  it("node は @argosvix/sdk の wrap", () => {
    expect(wrapSnippet("node")).toContain('from "@argosvix/sdk"');
    expect(wrapSnippet("node")).toContain("wrap(new OpenAI()");
  });
  it("python は argosvix wrap", () => {
    expect(wrapSnippet("python")).toContain("from argosvix import wrap");
  });
  it("withProject=true で projectId を含む", () => {
    expect(wrapSnippet("node", true)).toContain("projectId: process.env.ARGOSVIX_PROJECT_ID");
    expect(wrapSnippet("python", true)).toContain("project_id=os.environ.get(\"ARGOSVIX_PROJECT_ID\")");
  });
  it("withProject=false(既定)では projectId を含まない", () => {
    expect(wrapSnippet("node")).not.toContain("projectId");
  });
});

describe("resolveProjectFlag", () => {
  const projects = [
    { id: "p_def", name: "default", isDefault: true },
    { id: "p_aaa", name: "あああ" },
  ];
  it("flag なし → choice null(=対話 or default)", () => {
    expect(resolveProjectFlag(projects, null)).toEqual({ choice: null });
  });
  it("name 一致", () => {
    expect(resolveProjectFlag(projects, "あああ").choice?.id).toBe("p_aaa");
  });
  it("id 一致", () => {
    expect(resolveProjectFlag(projects, "p_def").choice?.id).toBe("p_def");
  });
  it("不一致 → error(候補列挙)", () => {
    const r = resolveProjectFlag(projects, "nope");
    expect(r.choice).toBeNull();
    expect(r.error).toContain("default");
    expect(r.error).toContain("あああ");
  });
});

describe("upsertEnv", () => {
  it("空に追記", () => {
    expect(upsertEnv("", "ARGOSVIX_API_KEY", "argk_x")).toBe("ARGOSVIX_API_KEY=argk_x\n");
  });
  it("既存キーを置換、 他行は保持", () => {
    const before = "FOO=1\nARGOSVIX_API_KEY=old\nBAR=2\n";
    const after = upsertEnv(before, "ARGOSVIX_API_KEY", "argk_new");
    expect(after).toContain("ARGOSVIX_API_KEY=argk_new");
    expect(after).not.toContain("argk_old");
    expect(after).toContain("FOO=1");
    expect(after).toContain("BAR=2");
  });
  it("無ければ末尾に追記 (他行保持)", () => {
    const after = upsertEnv("FOO=1\n", "ARGOSVIX_API_KEY", "argk_y");
    expect(after).toContain("FOO=1");
    expect(after).toContain("ARGOSVIX_API_KEY=argk_y");
  });
});

describe("ensureGitignoreEnv", () => {
  it(".env が無ければ追記", () => {
    expect(ensureGitignoreEnv("node_modules\n")).toContain(".env");
  });
  it(".env が既にあれば変更なし", () => {
    const gi = "node_modules\n.env\n";
    expect(ensureGitignoreEnv(gi)).toBe(gi);
  });
});

describe("buildAuthorizeUrl", () => {
  it("dashboard 同意ページの URL contract を満たす", () => {
    const url = buildAuthorizeUrl("https://dashboard.argosvix.com/", "en", {
      state: "st-a/b+c",
      challenge: "ch_-x",
      port: 1234,
      path: "/cb-xyz",
    });
    const u = new URL(url);
    expect(u.pathname).toBe("/en/cli/authorize");
    expect(u.searchParams.get("state")).toBe("st-a/b+c"); // encode/decode round-trip
    expect(u.searchParams.get("code_challenge")).toBe("ch_-x");
    expect(u.searchParams.get("port")).toBe("1234");
    expect(u.searchParams.get("path")).toBe("/cb-xyz");
  });
  it("末尾スラッシュを二重にしない", () => {
    expect(
      buildAuthorizeUrl("https://d.example.com", "ja", {
        state: "s", challenge: "c", port: 80, path: "/cb",
      }),
    ).toContain("https://d.example.com/ja/cli/authorize");
  });
});

describe("mergeMcpConfig", () => {
  it("既存サーバーを保持して argosvix を追加 (npx -y)", () => {
    const existing = { mcpServers: { other: { command: "x" } } };
    const merged = mergeMcpConfig(existing, "argk_k");
    expect((merged.mcpServers as Record<string, unknown>)["other"]).toEqual({ command: "x" });
    const argo = (merged.mcpServers as Record<string, Record<string, unknown>>)["argosvix"];
    expect(argo["command"]).toBe("npx");
    expect(argo["args"]).toEqual(["-y", "@argosvix/mcp-server"]);
    expect((argo["env"] as Record<string, string>)["ARGOSVIX_API_KEY"]).toBe("argk_k");
  });
  it("null から新規作成", () => {
    const merged = mergeMcpConfig(null, "argk_z");
    expect(merged.mcpServers).toBeDefined();
    expect((merged.mcpServers as Record<string, unknown>)["argosvix"]).toBeDefined();
  });
  it("locale=ja は env に ARGOSVIX_MCP_LANG=ja を含める", () => {
    const merged = mergeMcpConfig(null, "argk_k", "ja");
    const argo = (merged.mcpServers as Record<string, Record<string, unknown>>)["argosvix"]!;
    expect((argo["env"] as Record<string, string>)["ARGOSVIX_MCP_LANG"]).toBe("ja");
    expect((argo["env"] as Record<string, string>)["ARGOSVIX_API_KEY"]).toBe("argk_k");
  });
  it("locale=en / 省略は ARGOSVIX_MCP_LANG を書かない (= server 既定の en に従う)", () => {
    for (const merged of [mergeMcpConfig(null, "argk_k", "en"), mergeMcpConfig(null, "argk_k")]) {
      const argo = (merged.mcpServers as Record<string, Record<string, unknown>>)["argosvix"]!;
      expect("ARGOSVIX_MCP_LANG" in (argo["env"] as Record<string, string>)).toBe(false);
    }
  });
});

describe("parsePackageVersion (--version / -V)", () => {
  it("version 文字列を取り出す", () => {
    expect(parsePackageVersion('{"name":"@argosvix/cli","version":"0.1.0-alpha.9"}')).toBe(
      "0.1.0-alpha.9",
    );
  });
  it("壊れた JSON / version 欠落・非文字列は unknown(CLI を落とさない)", () => {
    expect(parsePackageVersion("not json")).toBe("unknown");
    expect(parsePackageVersion('{"name":"x"}')).toBe("unknown");
    expect(parsePackageVersion('{"version":42}')).toBe("unknown");
    expect(parsePackageVersion('{"version":""}')).toBe("unknown");
  });
  it("実 package.json の version が semver 形式で取れる", () => {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    expect(parsePackageVersion(raw)).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("flagValue", () => {
  it("--name value / --name=value 両対応、 無ければ null", () => {
    expect(flagValue(["--candidate", "12"], "candidate")).toBe("12");
    expect(flagValue(["--candidate=12"], "candidate")).toBe("12");
    expect(flagValue(["--other", "x"], "candidate")).toBeNull();
    // If the next token is another flag, it is not treated as a value
    expect(flagValue(["--candidate", "--baseline"], "candidate")).toBeNull();
  });
});

describe("buildGateQuery", () => {
  it("candidate + baseline でクエリ生成", () => {
    const r = buildGateQuery(["--candidate", "12", "--baseline", "5"]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const p = new URLSearchParams(r.query);
      expect(p.get("candidate")).toBe("12");
      expect(p.get("baseline")).toBe("5");
    }
  });
  it("baseline-name + 閾値 + allow-missing-baseline", () => {
    const r = buildGateQuery([
      "--candidate", "20",
      "--baseline-name", "ci-main",
      "--max-mean-drop", "0.2",
      "--allow-missing-baseline",
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const p = new URLSearchParams(r.query);
      expect(p.get("baselineName")).toBe("ci-main");
      expect(p.get("maxMeanDrop")).toBe("0.2");
      expect(p.get("allowMissingBaseline")).toBe("true");
    }
  });
  it("candidate 欠落 / 非整数 = error", () => {
    expect(buildGateQuery(["--baseline", "5"]).ok).toBe(false);
    expect(buildGateQuery(["--candidate", "abc", "--baseline", "5"]).ok).toBe(false);
  });
  it("baseline も baseline-name も無い = error", () => {
    expect(buildGateQuery(["--candidate", "12"]).ok).toBe(false);
  });
});
describe("upsertCodexToml", () => {
  it("appends a new block to an empty config", () => {
    const out = upsertCodexToml("", "argk_abc");
    expect(out).toContain("[mcp_servers.argosvix]");
    expect(out).toContain('env = { ARGOSVIX_API_KEY = "argk_abc" }');
  });

  it("appends after existing content with a separating blank line", () => {
    const existing = '[model]\nname = "gpt-5.5"\n';
    const out = upsertCodexToml(existing, "argk_abc");
    expect(out.startsWith(existing)).toBe(true);
    expect(out).toContain("\n\n[mcp_servers.argosvix]");
  });

  it("replaces an existing argosvix block in place (key rotation)", () => {
    const existing = [
      "[mcp_servers.argosvix]",
      'command = "npx"',
      'args = ["-y", "@argosvix/mcp-server"]',
      'env = { ARGOSVIX_API_KEY = "argk_old" }',
      "",
      "[mcp_servers.other]",
      'command = "foo"',
      "",
    ].join("\n");
    const out = upsertCodexToml(existing, "argk_new");
    expect(out).toContain('ARGOSVIX_API_KEY = "argk_new"');
    expect(out).not.toContain("argk_old");
    expect(out).toContain("[mcp_servers.other]");
    expect(out.indexOf("[mcp_servers.argosvix]")).toBe(out.lastIndexOf("[mcp_servers.argosvix]"));
  });

  it("replaces when the argosvix block is the last table", () => {
    const existing =
      '[model]\nname = "x"\n\n[mcp_servers.argosvix]\ncommand = "npx"\nenv = { ARGOSVIX_API_KEY = "argk_old" }\n';
    const out = upsertCodexToml(existing, "argk_new");
    expect(out).toContain("argk_new");
    expect(out).not.toContain("argk_old");
    expect(out).toContain("[model]");
  });
  it("swallows descendant tables when replacing (Codex review blocker)", () => {
    const existing = [
      "[mcp_servers.argosvix]",
      'command = "npx"',
      'args = ["-y", "@argosvix/mcp-server"]',
      "",
      "[mcp_servers.argosvix.env]",
      'ARGOSVIX_API_KEY = "argk_old"',
      "",
      "[mcp_servers.other]",
      'command = "foo"',
      "",
    ].join("\n");
    const out = upsertCodexToml(existing, "argk_new");
    expect(out).not.toContain("[mcp_servers.argosvix.env]");
    expect(out).not.toContain("argk_old");
    expect(out).toContain('env = { ARGOSVIX_API_KEY = "argk_new" }');
    expect(out).toContain("[mcp_servers.other]");
  });

  it("ignores commented-out headers (appends a real block instead)", () => {
    const existing = "# [mcp_servers.argosvix]\n# command = \"npx\"\n";
    const out = upsertCodexToml(existing, "argk_abc");
    expect(out.startsWith(existing)).toBe(true);
    expect(out).toContain('\n[mcp_servers.argosvix]\ncommand = "npx"');
  });
});

describe("claudeCodeMcpAddArgs", () => {
  it("builds the documented claude mcp add argv", () => {
    expect(claudeCodeMcpAddArgs("argk_abc")).toEqual([
      "mcp", "add",
      "--env", "ARGOSVIX_API_KEY=argk_abc",
      "--scope", "user",
      "argosvix",
      "--", "npx", "-y", "@argosvix/mcp-server",
    ]);
  });

  it("ja locale: full argv is pinned (order matters for the claude CLI)", () => {
    // ⚠ toContain だけだと「ARGOSVIX_MCP_LANG=ja がサーバー名の後ろに漏れる」壊し方でも
    //    通る(2026-07-28 Codex 指摘)。完全な並びで固定する。
    expect(claudeCodeMcpAddArgs("argk_abc", "ja")).toEqual([
      "mcp", "add",
      "--env", "ARGOSVIX_API_KEY=argk_abc",
      "--env", "ARGOSVIX_MCP_LANG=ja",
      "--scope", "user",
      "argosvix",
      "--", "npx", "-y", "@argosvix/mcp-server",
    ]);
  });

  it("🔴 the server name never directly follows an --env pair (CLI would reject it)", () => {
    // 公式 docs の罠(2026-07-28 確認): --env KEY=V の直後にサーバー名が来ると、名前が
    // もう 1 組の KEY=V として読まれて拒否される。en / ja どちらの並びでも、名前の直前は
    // --scope user でなければならない。
    for (const locale of ["en", "ja"]) {
      const args = claudeCodeMcpAddArgs("argk_abc", locale);
      const nameIdx = args.indexOf("argosvix");
      expect(args[nameIdx - 2], `${locale}: 名前の 2 つ前`).toBe("--scope");
      expect(args[nameIdx - 1], `${locale}: 名前の直前`).toBe("user");
      expect(args[nameIdx - 1]).not.toContain("=");
    }
  });

  it("the -- separator precedes the launch command", () => {
    const args = claudeCodeMcpAddArgs("argk_abc");
    expect(args.indexOf("--")).toBeGreaterThan(args.indexOf("argosvix"));
    expect(args[args.indexOf("--") + 1]).toBe("npx");
  });
});

describe("claudeCodeMcpRemoveArgs", () => {
  it("removes by the same name and scope it was added with", () => {
    expect(claudeCodeMcpRemoveArgs()).toEqual(["mcp", "remove", "--scope", "user", "argosvix"]);
  });
});

describe("runClaudeCodeSetup(結線の順序と破壊防止)", () => {
  const KEY = "argk_rotation_test";
  const ADD = claudeCodeMcpAddArgs(KEY, "ja");
  const REMOVE = claudeCodeMcpRemoveArgs();
  const VERSION = ["--version"];
  const ok = { code: 0, output: "", timedOut: false };
  const alreadyExists = {
    code: 1,
    output: "MCP server argosvix already exists in user config",
    timedOut: false,
  };

  /** 偽の実行器。⚠ kind 分類でなく **完全な argv** を記録して照合する
   *  (kind だけだと "mcp delete" への破壊も locale の落丟も素通りする。Codex round 2)。 */
  function fakeRunner(script: (args: string[]) => { code: number; output: string; timedOut: boolean }) {
    const calls: string[][] = [];
    return { calls, run: async (args: string[]) => { calls.push(args); return script(args); } };
  }
  const isAdd = (a: string[]) => a[1] === "add";

  it("CLI が無ければ cli-missing。add も remove も呼ばない", async () => {
    const r = fakeRunner(() => ({ code: 1, output: "", timedOut: false }));
    expect(await runClaudeCodeSetup(r.run, KEY, "ja")).toBe("cli-missing");
    expect(r.calls).toEqual([VERSION]);
  });

  it("初回マシン: add 1 回で完了。remove は一度も走らない(完全 argv で照合)", async () => {
    const r = fakeRunner(() => ok);
    expect(await runClaudeCodeSetup(r.run, KEY, "ja")).toBe("configured");
    expect(r.calls).toEqual([VERSION, ADD]);
  });

  it("既存名(実測: exit 1 + already exists): remove → 再 add で回転する", async () => {
    let adds = 0;
    const r = fakeRunner((a) => (isAdd(a) ? (++adds === 1 ? alreadyExists : ok) : ok));
    expect(await runClaudeCodeSetup(r.run, KEY, "ja")).toBe("configured");
    expect(r.calls).toEqual([VERSION, ADD, REMOVE, ADD]);
  });

  it("🔴 already exists 以外の失敗では remove しない(動いていた設定を消さない)", async () => {
    // exit code だけ見て remove すると、権限エラーや壊れた config でも既存設定を
    // 破壊する(Codex round 2 SHIP BLOCKER)。
    const r = fakeRunner((a) =>
      isAdd(a) ? { code: 1, output: "permission denied", timedOut: false } : ok,
    );
    expect(await runClaudeCodeSetup(r.run, KEY, "ja")).toBe("failed");
    expect(r.calls).toEqual([VERSION, ADD]);
  });

  it("🔴 timeout では remove しない(まだ書き込み中かもしれない)", async () => {
    const r = fakeRunner((a) =>
      isAdd(a)
        ? { code: 1, output: "already exists", timedOut: true }
        : ok,
    );
    expect(await runClaudeCodeSetup(r.run, KEY, "ja")).toBe("failed");
    expect(r.calls).toEqual([VERSION, ADD]);
  });

  it("🔴 remove が失敗したら再 add しない(状態不明のまま重ねない)", async () => {
    const r = fakeRunner((a) =>
      isAdd(a) ? alreadyExists : a[1] === "remove" ? { code: 1, output: "", timedOut: false } : ok,
    );
    expect(await runClaudeCodeSetup(r.run, KEY, "ja")).toBe("failed");
    expect(r.calls).toEqual([VERSION, ADD, REMOVE]);
  });
});
