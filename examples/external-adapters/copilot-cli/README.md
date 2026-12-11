# External GitHub Copilot CLI adapter

This standalone package registers `copilot_cli_external`. It contains its own
Copilot CLI execution, environment checks, session handling, skill syncing,
and run-log parser. It does not import the built-in `copilot_local` adapter.

The Paperclip Desktop agent form uses the adapter's declarative config schema.
The run viewer loads the self-contained `ui-parser` export. The package does
not add React code to Paperclip.

## Build, test, and publish locally

Run these commands from this package directory:

```sh
pnpm test
npm pack
pnpm dlx yalc publish
```

The test script builds the package before running the contract tests.
The adapter runtime depends only on the public `@paperclipai/adapter-utils`
package. The repository test also loads it through Paperclip's local external
adapter loader.

## Install in Paperclip Desktop

Build and pack the package, extract the tarball to a local directory, then run
`npm install --omit=dev` in that directory. In Paperclip, open **Settings →
Adapters → Local path** and select that extracted directory. The local-path
installer loads the package without installing its dependencies, so keep its
`node_modules` directory beside the extracted package.

```text
/path/to/extracted/copilot-cli-package
```

The Paperclip host must be able to run the GitHub Copilot CLI. Authenticate the
operating-system account that runs Paperclip with `copilot login`, or configure
a supported token in the agent's environment. The environment check verifies
the command and working directory; it does not make a model request.

The agent form exposes the Copilot command, allowed tools, timeout, and
termination grace period. Set the model in the common model field. The default
allowed tools include `shell`, which can run arbitrary commands. Restrict this
list when possible. The adapter runs on the Paperclip host and does not support
remote execution.

To try a yalc-published build, run `pnpm dlx yalc add
@paperclipai/adapter-copilot-cli-external` in a temporary package project and
run `npm install --omit=dev` there. In Paperclip, choose **Settings → Adapters
→ Local path** and enter the installed package directory, such as
`/path/to/project/node_modules/@paperclipai/adapter-copilot-cli-external`.
Paperclip's local-path installer does not install dependencies. Do not select
the `.tgz` file itself; extract it and install dependencies first.

The generic adapter form uses Copilot CLI's existing host login by default.
The package supports explicit `env` values in adapter config, but the current
generic form may not preserve common environment bindings for external
adapters.
