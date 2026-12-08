# External LM Studio adapter

This package implements the Paperclip external adapter contract for LM Studio.
It uses the `lmstudio_local` adapter type so an installed copy can override the
built-in adapter without changing its source. Pausing or removing the external
adapter restores the built-in implementation when one is present.

## Paperclip Desktop

Install the package's dependencies and build it before adding it from
**Settings → Adapters → Install from local directory**:

```sh
cd packages/adapters/examples/lmstudio-external
npm install
npm run build
```

Select this package directory. Local-directory installs use the package's
existing files and dependencies; they do not install dependencies for you.
The adapter-utils dependency uses a published semver range, so npm package
installs resolve it without Paperclip workspace aliases.

The package exports its server adapter from the package root and its self-
contained transcript parser from `@paperclipai/adapter-lmstudio-local-external/ui-parser`.
The parser has no runtime imports and runs in Paperclip's sandboxed UI worker.

## Configuration

Start LM Studio's local server, then set the server URL to an address reachable
from the Paperclip server. The default is `http://localhost:1234`. Select an
installed model from the model picker; model discovery reads
`GET /api/v1/models`.

The adapter sends stateful streaming requests to `POST /api/v1/chat`. It
forwards Paperclip's runtime tools and connected MCP servers as request-scoped
LM Studio integrations. It does not execute local commands or read files from
the configured working directory.

For an authenticated LM Studio server, bind `LM_API_TOKEN` as an agent
environment secret. The adapter sends it as a bearer token and does not add it
to prompts or logs. Environment testing makes a read-only model-list request.

## Development checks

```sh
npm run typecheck
npm test
npm run build
```

Tests stub network requests; they do not connect to a running LM Studio server.
