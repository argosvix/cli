/**
 * ja / en dictionaries for user-facing copy. Locale detection (ARGOSVIX_LOCALE /
 * OS locale) uses LOCALE from index.ts as-is; this module is just the pure
 * dictionaries plus the interpolation helper.
 * Keys missing from ja fall back to English.
 */

/** English dictionary (the default language; also the source of truth for keys). */
const EN = {
  // init flow
  welcome: "Welcome to Argosvix. Setting things up.\n",
  reuseExistingKey:
    "✓ Reusing existing ARGOSVIX_API_KEY (use --force-login to re-authenticate)",
  authComplete: "✓ Authenticated (account {account}, scopes: {scopes})",
  authCompleteShort: "✓ Authenticated (account {account})",
  projectSelected: "✓ Recording to project: {name}",
  wrapIntro: "\nAdd this one-line wrap to your code (or let your agent apply it):\n",
  sendingTestEvent: "\nSending a test event…",
  testEventOk: "✓ Test event recorded",
  testEventFailed: "  ⚠ Failed to send test event (check your key/network)",
  done: "\nDone. View it on your dashboard:",

  // browser approval
  browserApprove: "Approve in your browser (if it doesn't open, paste this URL):",
  noAccountHint:
    "No Argosvix account yet? Create one in the browser and click the link in the\n  confirmation email, then run this command again.",
  htmlStateMismatch: "State mismatch. Please retry from the CLI.",
  htmlCancelled: "Authorization cancelled. You can close this tab.",
  htmlConnected: "✓ Argosvix CLI connected. You can close this tab.",
  authTimeout: "authentication timed out (15 min)",
  tokenExchangeFailed: "token exchange failed ({status}): {error}",
  tokenUnexpectedResponse: "token endpoint returned an unexpected response",

  // .env / .gitignore
  envWritten: "✓ Wrote ARGOSVIX_API_KEY to .env",
  envWrittenWithProject: "✓ Wrote ARGOSVIX_API_KEY + ARGOSVIX_PROJECT_ID to .env",
  gitignoreUpdated: "✓ Added .env to .gitignore",

  // SDK install
  sdkDetectFailed:
    "  ⚠ No Node/Python project detected — skipped automatic SDK install",
  sdkInstalling: "\nRunning {cmd}…",
  sdkInstalled: "✓ SDK installed",
  sdkInstallFailed: "  ⚠ SDK install failed. Run `{cmd}` manually",

  // MCP config
  mcpConfigured: "✓ Added the argosvix MCP server to {label}",
  pythonMcpNote:
    '  Note: the MCP server runs via npx, so it needs Node.js. Recording via the\n  Python SDK works without Node; only "ask your data in Cursor" needs it.',
  mcpInvalidJson: "  ⚠ Skipped {label}: existing config is not valid JSON ({path})",
  mcpWriteFailed: "  ⚠ Failed to write {label} config ({path})",
  mcpClaudeCodeCliMissing:
    "  ⚠ Skipped Claude Code: the `claude` CLI was not found on PATH",

  // project selection
  projectPrompt: "\nWhich project should calls be recorded to?",
  projectPromptInput: "Enter a number (Enter for default): ",

  // comment inside the wrap snippet (the caller prepends # / //)
  wrapComment: "Use the client as usual — calls are recorded automatically.",

  // doctor
  doctorHeader: "Argosvix setup check:\n",
  doctorKeyPresent: "✓ ARGOSVIX_API_KEY found in .env",
  doctorKeyMissing: "✖ ARGOSVIX_API_KEY not found in .env (run: argosvix login)",
  doctorKeyValid: "✓ Key is valid (API reachable)",
  doctorKeyInvalid: "✖ Key is invalid / API unreachable",
  doctorMcpConfigured: "✓ argosvix MCP configured in Cursor",
  doctorMcpMissing: "・ Cursor MCP not configured (run: argosvix init)",
  doctorRuntime: "・ Detected runtime: {runtime}",
} as const;

export type MessageKey = keyof typeof EN;

/** Japanese dictionary (keeps the current wording). Partial = missing keys fall back to English. */
const JA: Partial<Record<MessageKey, string>> = {
  // init flow
  welcome: "Argosvix へようこそ。 セットアップを始めます。\n",
  reuseExistingKey: "✓ 既存の ARGOSVIX_API_KEY を再利用します (再認証は --force-login)",
  authComplete: "✓ 認証完了 (account {account}、 scope: {scopes})",
  authCompleteShort: "✓ 認証完了 (account {account})",
  projectSelected: "✓ 記録先プロジェクト: {name}",
  wrapIntro: "\nコードに次の 1 行ラップを追加してください (エージェントに任せても OK):\n",
  sendingTestEvent: "\nテストイベントを送信します…",
  testEventOk: "✓ テストイベントを記録しました",
  testEventFailed: "  ⚠ テストイベントの送信に失敗 (キー/ネットワークを確認)",
  done: "\n完了。 ダッシュボードで確認:",

  // browser approval
  browserApprove: "ブラウザで許可してください (開かない場合は以下の URL を貼り付け):",
  noAccountHint:
    "Argosvix アカウントが無い場合はブラウザで新規登録し、確認メールのリンクを\n  押してから、このコマンドをもう一度実行してください。",
  htmlStateMismatch: "state が一致しません。 CLI からやり直してください。",
  htmlCancelled: "承認がキャンセルされました。 このタブは閉じて構いません。",
  htmlConnected: "✓ Argosvix CLI を接続しました。 このタブは閉じて構いません。",
  authTimeout: "認証がタイムアウトしました (15 分)",
  tokenExchangeFailed: "トークン交換に失敗しました ({status}): {error}",
  tokenUnexpectedResponse: "token endpoint の応答が不正です",

  // .env / .gitignore
  envWritten: "✓ .env に ARGOSVIX_API_KEY を書き込みました",
  envWrittenWithProject: "✓ .env に ARGOSVIX_API_KEY + ARGOSVIX_PROJECT_ID を書き込みました",
  gitignoreUpdated: "✓ .gitignore に .env を追記しました",

  // SDK install
  sdkDetectFailed:
    "  ⚠ Node/Python プロジェクトを検出できず SDK の自動 install はスキップしました",
  sdkInstalling: "\n{cmd} を実行します…",
  sdkInstalled: "✓ SDK を install しました",
  sdkInstallFailed: "  ⚠ SDK install が失敗しました。 手動で `{cmd}` を実行してください",

  // MCP config
  mcpConfigured: "✓ {label} に argosvix MCP サーバーを設定しました",
  pythonMcpNote:
    "  補足: MCP サーバーは npx 起動のため Node.js が必要です。記録(Python SDK)は\n  Node 無しで動きます。「Cursor で自分のデータに聞く」機能だけ Node が要ります。",
  mcpInvalidJson: "  ⚠ {label} の既存設定が不正な JSON のためスキップしました ({path})",
  mcpWriteFailed: "  ⚠ {label} の設定書き込みに失敗しました ({path})",
  mcpClaudeCodeCliMissing:
    "  ⚠ Claude Code をスキップしました: `claude` コマンドが PATH に見つかりません",

  // project selection
  projectPrompt: "\nどのプロジェクトに記録しますか?",
  projectPromptInput: "番号を入力 (Enter で default): ",

  // comment inside the wrap snippet
  wrapComment: "あとは普段どおり client を使うだけ。 呼び出しが自動で記録されます。",

  // doctor
  doctorHeader: "Argosvix セットアップ診断:\n",
  doctorKeyPresent: "✓ .env に ARGOSVIX_API_KEY あり",
  doctorKeyMissing: "✖ .env に ARGOSVIX_API_KEY なし (argosvix login)",
  doctorKeyValid: "✓ キーは有効 (API 疎通 OK)",
  doctorKeyInvalid: "✖ キーが無効 / 疎通不可",
  doctorMcpConfigured: "✓ Cursor MCP に argosvix 設定あり",
  doctorMcpMissing: "・ Cursor MCP 未設定 (argosvix init で設定)",
  doctorRuntime: "・ 検出 runtime: {runtime}",
};

export const MESSAGES = { en: EN as Record<MessageKey, string>, ja: JA };

/**
 * locale + key → message. Expands `{name}` placeholders from params.
 * Non-ja locales (en / unknown) and keys missing from ja fall back to English.
 */
export function translate(
  locale: string,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const template =
    (locale.startsWith("ja") ? MESSAGES.ja[key] : undefined) ?? MESSAGES.en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
