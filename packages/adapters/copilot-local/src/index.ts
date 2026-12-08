export const type = "copilot_local";
export const label = "GitHub Copilot CLI";

export const models = [{ id: "auto", label: "Auto" }];

export const DEFAULT_ALLOWED_TOOLS = ["read", "write", "shell"];

export const agentConfigurationDoc = `# copilot_local agent configuration

Adapter: copilot_local

Use when:
- The agent should run GitHub Copilot CLI with Copilot account models
- The Paperclip host already has Copilot CLI installed and authenticated
- You want Copilot CLI's local session to resume across task wakes

Don't use when:
- You need a managed, per-agent GitHub OAuth connection; this adapter uses the host CLI login or an explicitly configured token
- You need a direct model API or a guaranteed model catalog; model access depends on the CLI account and organization policy
- You need remote execution; copilot_local runs on the Paperclip host
- You need exact USD cost accounting; Copilot CLI does not provide a USD receipt here

Core fields:
- model (string, optional): Copilot CLI model ID. Defaults to "auto"; enter another available ID manually.
- command (string, optional): Copilot CLI executable; defaults to "copilot".
- allowedTools (string[], optional): Copilot CLI tools to approve without a prompt. Defaults to read, write, and shell. Shell permission allows arbitrary commands; restrict this list when possible.
- cwd (string, optional): local working directory; the active Paperclip workspace takes precedence.
- env (object, optional): process environment overrides. Use this for COPILOT_GITHUB_TOKEN or other supported auth variables. Credentials are redacted from invocation metadata.
- promptTemplate (string, optional): prompt template for each run. Never place credentials here.

Operational fields:
- timeoutSec (number, optional): maximum run duration; 0 disables the timeout.
- graceSec (number, optional): seconds before a timed-out process is force-killed.

Authentication:
- Run \`copilot login\` as the operating-system user that runs Paperclip, or configure a supported token in the agent environment.
- Inherited COPILOT_GITHUB_TOKEN, GH_TOKEN, and GITHUB_TOKEN values are removed to prevent unrelated server credentials from overriding the Copilot CLI login.
- Copilot session syncing is disabled; session state stays on the execution host.
- Paperclip skills are linked into COPILOT_HOME/skills (or ~/.copilot/skills by default) without overwriting existing skills.
`;
