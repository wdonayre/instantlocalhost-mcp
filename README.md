# instantlocalhost-mcp

Let your AI tool (Claude Code, Codex, Cursor, Windsurf, any MCP client) put an app running on your computer on a public HTTPS URL through [instantlocalhost](https://instantlocalhost.com). It runs plain `ssh -R` with your own SSH key: nothing else to install, no token. If that key is linked to an instantlocalhost account, the AI can also see the account: fixed addresses, custom domains, limits and billing status.

```bash
claude mcp add instantlocalhost-local -- npx -y instantlocalhost-mcp
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.instantlocalhost-local]
command = "npx"
args = ["-y", "instantlocalhost-mcp"]
```

Cursor and others (`mcp.json`):

```json
{ "mcpServers": { "instantlocalhost-local": { "command": "npx", "args": ["-y", "instantlocalhost-mcp"] } } }
```

Then ask: *"Share my dev server on port 5173 so I can open it on my phone"*, *"Give me a public URL for the Stripe webhook on port 8000, password protected except /webhooks/\*"* or *"Which instantlocalhost account am I on, and is my custom domain live?"*.

## Tools

| Tool | What it does |
|---|---|
| `account` | Who this computer tunnels as (`ssh login@ssh.instantlocalhost.com account`, read-only): whether the key is registered, the person and space (personal or team), the fixed addresses it may use with each custom domain's DNS and payment status, limits, billing status and open tunnels. Unregistered keys get the one-time sign-in step. |
| `open_tunnel` | Opens a tunnel for a local port and returns the URL, any custom domains on that address, and a private inspector link. Options: `host_header`, `https_app`, `cors`, `password`/`username`, `allow_ips`, `open_paths`, `add_headers`/`set_headers`/`remove_headers`, `address` (reserved name), `local_host`, `inspect`. |
| `list_tunnels` | Tunnels opened by this helper. |
| `tunnel_requests` | Recent requests (method, path, status, ms). |
| `close_tunnel` | Stops sharing. |

Tunnels close when the AI tool stops the helper. Without a registered key the address is random and closes after 60 minutes; register your key once with `ssh login@ssh.instantlocalhost.com` for a fixed address and no time limit.

Plans, payments and new custom domains stay in the console; the helper only reads them.

## Console tools (optional)

For headers, bodies and replay of captured requests, and for tunnels opened elsewhere, give the helper an API token from the console (Settings → API tokens, or a team's Integrations). Its tools then show up next to the local ones with a `console_` prefix (`console_list_captures`, `console_replay_request`, `console_reserve_address`, …), limited to the token's scopes:

```bash
claude mcp add instantlocalhost-local -e INSTANTLOCALHOST_TOKEN=ilh_… -- npx -y instantlocalhost-mcp
```

Or add the hosted server on its own:

```bash
claude mcp add --transport http instantlocalhost https://app.instantlocalhost.com/mcp --header "Authorization: Bearer ilh_…"
```

## Settings

| Env | Default |
|---|---|
| `INSTANTLOCALHOST_SSH_HOST` | `ssh.instantlocalhost.com` |
| `INSTANTLOCALHOST_SSH_PORT` | `22` |
| `INSTANTLOCALHOST_SSH_USER` | `tunnel` |
| `INSTANTLOCALHOST_LOGIN_USER` | `login` (used by `account`) |
| `INSTANTLOCALHOST_TOKEN` | none (set it to add the `console_` tools) |
| `INSTANTLOCALHOST_API` | `https://app.instantlocalhost.com/mcp` |
| `INSTANTLOCALHOST_SSH_KEY` | your ssh default key |
| `INSTANTLOCALHOST_SSH` | `ssh` |

Needs Node 18+ and OpenSSH (built into macOS, Linux and Windows 10+). No dependencies.

## About this repo

This is the open-source (MIT) MCP helper. The instantlocalhost service it talks to is run at [instantlocalhost.com](https://instantlocalhost.com) and is not part of this repo.

- Docs: [instantlocalhost.com/docs/mcp](https://instantlocalhost.com/docs/mcp)
- npm: [instantlocalhost-mcp](https://www.npmjs.com/package/instantlocalhost-mcp)
- Official MCP Registry: `com.instantlocalhost/instantlocalhost`
- Glama: [instantlocalhost-mcp on Glama](https://glama.ai/mcp/servers/wdonayre/instantlocalhost-mcp), where you can browse its tools and quality score

[![wdonayre/instantlocalhost-mcp MCP server](https://glama.ai/mcp/servers/wdonayre/instantlocalhost-mcp/badges/score.svg)](https://glama.ai/mcp/servers/wdonayre/instantlocalhost-mcp)
- Bugs and ideas: [open an issue](https://github.com/wdonayre/instantlocalhost-mcp/issues)
