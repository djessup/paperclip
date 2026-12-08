export const type = "lmstudio_local";
export const label = "LM Studio";

export const DEFAULT_LMSTUDIO_BASE_URL = "http://localhost:1234";
export const DEFAULT_LMSTUDIO_TIMEOUT_SEC = 600;

export const models: Array<{ id: string; label: string }> = [];

export const agentConfigurationDoc = `# lmstudio_local agent configuration

Adapter: lmstudio_local

Use when:
- You want to run a locally hosted model through the LM Studio REST API
- You want LM Studio's stateful chat sessions and request-scoped MCP integrations
- You can make the LM Studio server reachable from the Paperclip server

Don't use when:
- The agent needs built-in shell or filesystem execution; use a coding-agent adapter, or configure an MCP server that provides those tools
- LM Studio is not running or the selected model is not installed
- The Paperclip server cannot reach the configured LM Studio URL

Core fields:
- baseUrl (string, optional): LM Studio server URL, default \`http://localhost:1234\`. Requests are made from the Paperclip server.
- model (string, required): installed LM Studio model key, such as one returned by \`GET /api/v1/models\`.
- promptTemplate (string, optional): template for the run prompt; defaults to Paperclip's standard agent prompt.
- env.LM_API_TOKEN (string, optional): bearer token for an LM Studio server with API authentication enabled. Bind it as an environment secret; it is never added to prompts or logs.

Operational fields:
- timeoutSec (number, optional): request timeout in seconds, default 600; use 0 to disable the timeout.

Sessions use LM Studio's \`response_id\` and resume with \`previous_response_id\`. Paperclip passes its run-scoped tools and connected MCP servers to LM Studio as ephemeral MCP integrations. The adapter does not execute local commands or read files from \`cwd\`.
`;

export { createServerAdapter } from "./server/index.js";
