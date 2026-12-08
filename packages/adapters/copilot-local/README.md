# GitHub Copilot CLI adapter

`copilot_local` runs GitHub Copilot CLI as a Paperclip agent. It uses Copilot
CLI's documented non-interactive prompt mode and JSONL output; it does not call
an undocumented Copilot model endpoint.

## Set up the execution host

Install GitHub Copilot CLI on the machine that runs the agent, then authenticate
that CLI account:

```sh
npm install -g @github/copilot
copilot login
```

The CLI also supports `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, and `GITHUB_TOKEN`
for automation. To avoid accidentally overriding the CLI's stored login with an
unrelated server credential, Paperclip does not pass inherited token variables
to the process. Add a supported token through the agent's environment settings
if you want token-based authentication. The CLI must have Copilot access; its
available models and permissions depend on the signed-in account and
organization policy.

## Configure an agent

The model picker offers `auto`; enter another Copilot CLI model ID manually if
your account can use it. Available model IDs can change with Copilot plans and
organization policy.

By default, the adapter allows the CLI `read`, `write`, and `shell` tools so it
can inspect and change a workspace. `shell` can run arbitrary commands. Narrow
the comma-separated **Allowed tools** setting when the task needs less access.
The adapter disables Copilot session syncing and resumes the local CLI session
for later runs.

Paperclip runtime skills are linked under the host's Copilot skills directory
(`$COPILOT_HOME/skills`, or `~/.copilot/skills` by default). Existing skills at
those paths are left untouched. Do not put credentials in the prompt template.

## Limitations

- The adapter runs the CLI on the Paperclip host and does not support remote
  execution targets.
- The environment check verifies the executable and workspace, but does not
  make a model request. It cannot confirm stored CLI login, Copilot entitlement,
  or a selected model without using the service.
- Copilot CLI does not provide a USD cost receipt through this adapter. Token
  counts are recorded when the CLI emits them; cost is reported as unpriced.

See [GitHub's Copilot CLI setup](https://docs.github.com/en/copilot/how-tos/copilot-cli)
and [authentication guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli)
for current installation and authentication options.
