# LM Studio local adapter

Start LM Studio's local API server from its Developer page or with `lms server
start`. The default address is `http://localhost:1234`. The adapter uses
`POST /api/v1/chat` for streaming, stateful conversations and `GET
/api/v1/models` to populate the model picker.

Set `baseUrl` to an address reachable from the Paperclip server and select an
installed LM Studio model. If the LM Studio server requires authentication,
bind `LM_API_TOKEN` in the agent's environment; Paperclip sends it as a bearer
token and does not include it in prompts or invocation logs.

Paperclip runtime tools and the agent's connected MCP servers are sent as
request-scoped MCP integrations. The adapter does not provide shell or
filesystem tools itself; configure an appropriate MCP server if the agent needs
those capabilities.
