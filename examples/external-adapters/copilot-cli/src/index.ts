export const type = "copilot_cli_external";
export const label = "GitHub Copilot CLI (external)";
export const models = [{ id: "auto", label: "Auto" }];
export { DEFAULT_ALLOWED_TOOLS } from "./server/config.js";

export const agentConfigurationDoc = `# copilot_cli_external agent configuration

Adapter: copilot_cli_external

Use when:
- You want to install GitHub Copilot CLI as an external Paperclip adapter package
- The Paperclip host already has Copilot CLI installed and authenticated
- You want Copilot CLI sessions to resume across task wakes

Don't use when:
- You need a managed, per-agent GitHub OAuth connection
- You need remote execution; Copilot CLI runs on the Paperclip host
- You need exact USD cost accounting; Copilot CLI does not provide a USD receipt here

Core fields:
- model (string, optional): Copilot CLI model ID. Defaults to "auto".
- command (string, optional): Copilot CLI executable; defaults to "copilot".
- allowedTools (string[], optional): Copilot CLI tools to approve without a prompt. Defaults to read, write, and shell. Shell permission allows arbitrary commands.
- cwd (string, optional): local working directory; the active Paperclip workspace takes precedence.
- env (object, optional): process environment overrides. Use this for COPILOT_GITHUB_TOKEN or other supported auth variables. Credentials are redacted from invocation metadata.
- promptTemplate (string, optional): prompt template for each run. Never place credentials here.
- timeoutSec (number, optional): maximum run duration; 0 disables the timeout.
- graceSec (number, optional): seconds before a timed-out process is force-killed.

Authentication:
- Run \`copilot login\` as the operating-system user that runs Paperclip, or configure a supported token in the agent environment.
- Inherited COPILOT_GITHUB_TOKEN, GH_TOKEN, and GITHUB_TOKEN values are blocked. Configure a token explicitly in the agent environment when needed.
- Session syncing is disabled; session state stays on the execution host.
- Paperclip skills are linked into COPILOT_HOME/skills (or ~/.copilot/skills by default) without overwriting existing skills.
`;

export { createServerAdapter } from "./server/index.js";
