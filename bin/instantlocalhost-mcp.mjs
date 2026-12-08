#!/usr/bin/env node
// instantlocalhost MCP helper (stdio). Lets an AI tool (Claude, Codex, Cursor…) open public
// HTTPS URLs for apps on this computer. Each tunnel is a plain `ssh -R` process using your
// own SSH key, so nothing else is installed and no token is needed. The same key tells the
// `account` tool who you are (`ssh login@host account`).
//
//   claude mcp add instantlocalhost-local -- npx -y instantlocalhost-mcp
//
// Env (optional): INSTANTLOCALHOST_SSH_HOST (ssh.instantlocalhost.com), INSTANTLOCALHOST_SSH_PORT (22),
// INSTANTLOCALHOST_SSH_USER (tunnel), INSTANTLOCALHOST_LOGIN_USER (login),
// INSTANTLOCALHOST_SSH_KEY (path to a private key), INSTANTLOCALHOST_SSH (ssh binary),
// INSTANTLOCALHOST_TOKEN (console API token: adds the hosted tools as console_*),
// INSTANTLOCALHOST_API (hosted MCP URL, default https://app.instantlocalhost.com/mcp).
// No dependencies: JSON-RPC 2.0 over newline-delimited stdio, per the MCP spec.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const VERSION = '1.1.1';
const HOST = process.env.INSTANTLOCALHOST_SSH_HOST || 'ssh.instantlocalhost.com';
const PORT = Number(process.env.INSTANTLOCALHOST_SSH_PORT || 22);
const USER = process.env.INSTANTLOCALHOST_SSH_USER || 'tunnel';
const LOGIN_USER = process.env.INSTANTLOCALHOST_LOGIN_USER || 'login';
const TOKEN = (process.env.INSTANTLOCALHOST_TOKEN || '').trim();
const API = process.env.INSTANTLOCALHOST_API || 'https://app.instantlocalhost.com/mcp';
const KEY = process.env.INSTANTLOCALHOST_SSH_KEY || '';
const SSH = process.env.INSTANTLOCALHOST_SSH || 'ssh';
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** @type {Map<number, any>} */
const tunnels = new Map();
let nextId = 1;

// ---------- option string sent after the host (see the server's TunnelOptions) ----------

const word = (v) => String(v).replace(/%/g, '%25').replace(/\+/g, '%2B').replace(/\s/g, '+');
const plain = (v, what) => {
  const s = String(v);
  if (!s || /\s/.test(s)) throw new Error(`${what} can't be empty or contain spaces.`);
  return s;
};

function optionWords(a) {
  const w = ['json', 'log'];
  if (a.address) w.unshift(plain(a.address, 'address').toLowerCase());
  if (a.inspect !== false) w.push('inspect');
  if (a.https_app) w.push('tls');
  if (a.cors) w.push('cors');
  if (a.host_header) w.push('host:' + plain(a.host_header, 'host_header'));
  if (a.password) {
    const user = a.username || 'user';
    w.push(`auth:${plain(user, 'username')}:${plain(a.password, 'password')}`);
  }
  if (a.allow_ips?.length) w.push('allow:' + a.allow_ips.map((x) => plain(x, 'allow_ips')).join(','));
  if (a.open_paths?.length) w.push('open:' + a.open_paths.map((x) => plain(x, 'open_paths')).join(','));
  for (const [k, v] of Object.entries(a.add_headers || {})) w.push(`h+${plain(k, 'header name')}:${word(v)}`);
  for (const [k, v] of Object.entries(a.set_headers || {})) w.push(`h=${plain(k, 'header name')}:${word(v)}`);
  for (const k of a.remove_headers || []) w.push(`h-${plain(k, 'header name')}`);
  return w.join(' ');
}

// ---------- ssh ----------

function sshBase() {
  return [
    '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new',
    ...(KEY ? ['-i', KEY] : []), ...(PORT !== 22 ? ['-p', String(PORT)] : []),
  ];
}

const NO_KEY_HINT = 'No SSH key found. Create one with: ssh-keygen -t ed25519 (press Enter at every question).';

// ---------- account (who this key is, over SSH; no token) ----------

function account() {
  return new Promise((resolve, reject) => {
    const child = spawn(SSH, [...sshBase(), '-o', 'ConnectTimeout=15', `${LOGIN_USER}@${HOST}`, 'account'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('The account server didn\'t answer in 30 seconds.')); }, 30000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? `Couldn't run "${SSH}". Install OpenSSH (it ships with macOS, Linux and Windows 10+).` : e.message));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const start = out.indexOf('{');
      if (start !== -1) {
        try { return resolve(JSON.parse(out.slice(start))); } catch { /* fall through */ }
      }
      const text = (err + '\n' + out).trim().split('\n').slice(-10).join('\n');
      reject(new Error(`Couldn't read the account (ssh exited ${code ?? 'by signal'}):\n${text}${/Permission denied \(publickey\)/.test(text) ? '\n' + NO_KEY_HINT : ''}`));
    });
  });
}

// ---------- hosted console tools (only with INSTANTLOCALHOST_TOKEN) ----------

const HOSTED_PREFIX = 'console_';
let hostedTools = null;   // cached tools/list from the hosted server

async function hosted(method, params) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${TOKEN}`, 'User-Agent': `instantlocalhost-mcp/${VERSION}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 401 || res.status === 403) throw new Error('INSTANTLOCALHOST_TOKEN was refused. Create a new token in the console (Settings → API tokens).');
  if (!res.ok) throw new Error(`The console answered ${res.status}.`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || 'The console returned an error.');
  return body.result;
}

async function listHostedTools() {
  if (!TOKEN) return [];
  if (hostedTools) return hostedTools;
  try {
    const r = await hosted('tools/list', {});
    hostedTools = (r.tools || []).map((t) => ({
      ...t,
      name: HOSTED_PREFIX + t.name,
      title: t.title ? `${t.title} (console)` : undefined,
      description: `[console, uses INSTANTLOCALHOST_TOKEN] ${t.description || ''}`,
    }));
  } catch (e) {
    process.stderr.write(`instantlocalhost-mcp: console tools unavailable: ${e.message}\n`);
    return [];   // retried on the next tools/list
  }
  return hostedTools;
}

// ---------- tunnels ----------

function openTunnel(a) {
  const port = Number(a.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port must be a number from 1 to 65535.');
  const local = a.local_host ? plain(a.local_host, 'local_host') : 'localhost';
  const opts = optionWords(a);
  const args = [
    ...sshBase(), '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
    '-R', `0:${local}:${port}`, `${USER}@${HOST}`, opts,
  ];

  return new Promise((resolve, reject) => {
    const id = nextId++;
    const child = spawn(SSH, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const t = { id, port, local, child, state: 'starting', url: null, inspect_url: null, started_at: new Date().toISOString(), requests: [], output: [], reason: null, info: null };
    tunnels.set(id, t);
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
    const timer = setTimeout(() => {
      child.kill();
      done(reject, new Error('The tunnel server didn\'t answer in 30 seconds. Output:\n' + t.output.slice(-15).join('\n')));
    }, 30000);

    const onLine = (line) => {
      const s = line.trim();
      if (!s) return;
      let ev = null;
      if (s.startsWith('{')) { try { ev = JSON.parse(s); } catch { ev = null; } }
      if (!ev) { t.output.push(s); if (t.output.length > 80) t.output.shift(); return; }
      if (ev.event === 'ready') {
        Object.assign(t, { state: 'open', url: ev.url, inspect_url: ev.inspect_url, info: ev });
        done(resolve, describe(t));
      } else if (ev.event === 'request') {
        t.requests.push(ev);
        if (t.requests.length > 300) t.requests.shift();
      } else if (ev.event === 'closed') {
        t.reason = ev.reason;
      }
    };
    createInterface({ input: child.stdout }).on('line', onLine);
    createInterface({ input: child.stderr }).on('line', onLine);
    child.on('error', (e) => {
      t.state = 'failed';
      done(reject, new Error(e.code === 'ENOENT' ? `Couldn't run "${SSH}". Install OpenSSH (it ships with macOS, Linux and Windows 10+).` : e.message));
    });
    child.on('exit', (code) => {
      t.state = t.state === 'open' || t.state === 'closing' ? 'closed' : 'failed';
      t.ended_at = new Date().toISOString();
      const text = t.output.join('\n');
      let hint = '';
      if (/Permission denied \(publickey\)/.test(text)) hint = '\n' + NO_KEY_HINT;
      if (/remote port forwarding failed|forwarding failed/i.test(text)) hint = '\nThe server refused the forward.';
      done(reject, new Error(`ssh exited (${code ?? 'signal'}) before the tunnel opened:\n${text.split('\n').slice(-15).join('\n')}${hint}`));
    });
  });
}

function describe(t) {
  return {
    id: t.id, state: t.state, url: t.url, inspect_url: t.inspect_url, local: `${t.local}:${t.port}`,
    address: t.info?.address ?? null,
    custom_domains: t.info?.domains ?? [],   // live: true = this URL serves the tunnel too
    started_at: t.started_at, ended_at: t.ended_at ?? null, end_reason: t.reason,
    signed_in: t.info?.signed_in ?? null, closes_after_minutes: t.info?.max_minutes ?? null,
    options: t.info?.options ?? [], warnings: t.info?.warnings ?? [], requests_seen: t.requests.length,
  };
}

function find(a) {
  const t = a.id != null ? tunnels.get(Number(a.id)) : [...tunnels.values()].find((x) => x.url && x.url === a.url);
  if (!t) throw new Error('No tunnel with that id or url was opened by this helper. Use list_tunnels.');
  return t;
}

function closeTunnel(t) {
  if (t.state === 'open' || t.state === 'starting') {
    t.state = 'closing';
    t.reason = 'closed';
    t.child.kill('SIGTERM');   // the server sees the hang-up and closes the address
  }
  return { id: t.id, url: t.url, closed: true };
}

// ---------- MCP ----------

const tools = [
  {
    name: 'account', title: 'Account for this computer\'s SSH key',
    description: 'Who this computer tunnels as: whether its SSH key is linked to an instantlocalhost account, the person and space (personal or team), '
      + 'the fixed addresses it may use with their custom domains and DNS/payment status, limits (time limit, tunnels at once), billing status and open tunnels. '
      + 'Read-only; uses the same SSH key as open_tunnel, no token. Plans, payments and new domains are managed in the console.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
    run: account,
  },
  {
    name: 'open_tunnel', title: 'Open a tunnel',
    description: 'Give an app running on this computer a public HTTPS URL (e.g. to test webhooks, show a client, or open it on a phone). '
      + 'Returns the URL, any custom domains attached to the address, and a private request-inspector link. Without an SSH key registered at instantlocalhost the address is random and closes after 60 minutes. '
      + 'Call account first to see which fixed addresses this computer\'s key may use. '
      + 'The tunnel stays open until close_tunnel or until this helper stops.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['port'],
      properties: {
        port: { type: 'integer', description: 'Port the local app listens on, e.g. 3000, 5173, 8000' },
        local_host: { type: 'string', description: 'Local host to forward to (default localhost; use 127.0.0.1 if the app only listens on IPv4)' },
        address: { type: 'string', description: 'A reserved address name from account (needs a registered key). Custom domains attached to it serve the tunnel too.' },
        host_header: { type: 'string', description: 'Host header the app sees, e.g. "localhost" for Vite/Django/Rails host checks' },
        https_app: { type: 'boolean', description: 'The local app itself speaks HTTPS (self-signed is fine)' },
        cors: { type: 'boolean', description: 'Answer CORS preflight requests for the app' },
        password: { type: 'string', description: 'Ask visitors to sign in with this password (HTTP Basic, no spaces)' },
        username: { type: 'string', description: 'Username for password (default "user")' },
        allow_ips: { type: 'array', items: { type: 'string' }, description: 'Only these IPs/CIDR ranges may open it' },
        open_paths: { type: 'array', items: { type: 'string' }, description: 'Paths that skip password/IP rules, e.g. ["/webhooks/*"]' },
        add_headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Request headers to add' },
        set_headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Request headers to replace' },
        remove_headers: { type: 'array', items: { type: 'string' }, description: 'Request headers to remove' },
        inspect: { type: 'boolean', default: true, description: 'Private inspector link that shows full requests (default on)' },
      },
    },
    annotations: { openWorldHint: true },
    run: openTunnel,
  },
  {
    name: 'list_tunnels', title: 'List tunnels',
    description: 'Tunnels opened by this helper, with their URLs and state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    run: () => ({ tunnels: [...tunnels.values()].map(describe) }),
  },
  {
    name: 'tunnel_requests', title: 'Recent requests',
    description: 'Requests that reached a tunnel: time, method, path, status and duration. Use the inspect_url (or the hosted instantlocalhost MCP) for headers and bodies.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { id: { type: 'integer' }, url: { type: 'string' }, limit: { type: 'integer', default: 30, maximum: 300 } } },
    annotations: { readOnlyHint: true },
    run: (a) => {
      const t = find(a);
      const n = Math.max(1, Math.min(300, Number(a.limit || 30)));
      return { id: t.id, url: t.url, requests: t.requests.slice(-n) };
    },
  },
  {
    name: 'close_tunnel', title: 'Close a tunnel',
    description: 'Stop sharing: ends the ssh process and the public URL stops working.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { id: { type: 'integer' }, url: { type: 'string' } } },
    annotations: { destructiveHint: true },
    run: (a) => closeTunnel(find(a)),
  },
];

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const result = (id, r) => send({ jsonrpc: '2.0', id, result: r });
const error = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(m) {
  if (!m || typeof m !== 'object') return;
  const { id, method, params = {} } = m;
  if (id === undefined || id === null) return;   // notification
  switch (method) {
    case 'initialize':
      return result(id, {
        protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'instantlocalhost-local', title: 'instantlocalhost (this computer)', version: VERSION },
        instructions: 'Open public HTTPS URLs for local apps with open_tunnel (needs only OpenSSH). Close them with close_tunnel when done. '
          + 'Use account to see who this computer tunnels as, its fixed addresses and custom domains, limits and billing.'
          + (TOKEN ? ' Tools starting with console_ act on the console account of INSTANTLOCALHOST_TOKEN (captured requests, replay, addresses).' : ''),
      });
    case 'ping':
      return result(id, {});
    case 'tools/list':
      return result(id, { tools: [...tools.map(({ run, ...t }) => t), ...(await listHostedTools())] });
    case 'tools/call': {
      if (TOKEN && String(params.name || '').startsWith(HOSTED_PREFIX)) {
        try {
          return result(id, await hosted('tools/call', { name: params.name.slice(HOSTED_PREFIX.length), arguments: params.arguments || {} }));
        } catch (e) {
          return result(id, { content: [{ type: 'text', text: String(e.message || e) }], isError: true });
        }
      }
      const tool = tools.find((t) => t.name === params.name);
      if (!tool) return error(id, -32602, `Unknown tool: ${params.name}`);
      try {
        const data = await tool.run(params.arguments || {});
        return result(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data });
      } catch (e) {
        return result(id, { content: [{ type: 'text', text: String(e.message || e) }], isError: true });
      }
    }
    case 'resources/list': return result(id, { resources: [] });
    case 'prompts/list': return result(id, { prompts: [] });
    default:
      return error(id, -32601, `Method not found: ${method}`);
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return error(null, -32700, 'Parse error'); }
  for (const m of Array.isArray(msg) ? msg : [msg]) handle(m);
}).on('close', shutdown);

function shutdown() {
  for (const t of tunnels.values()) if (t.state === 'open' || t.state === 'starting') t.child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
