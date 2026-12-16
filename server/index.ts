import { createServer, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardStore } from './board.ts';
import { config } from './config.ts';
import { GitHubClient } from './github.ts';
import { JiraClient } from './jira.ts';

if (!config.githubToken) {
  console.error('GITHUB_TOKEN is not set. For local dev run:  GITHUB_TOKEN=$(gh auth token) npm run dev');
  process.exit(1);
}

const jira =
  config.jiraEmail && config.jiraApiToken
    ? new JiraClient(config.jiraBaseUrl, config.jiraEmail, config.jiraApiToken, config.jiraSprintField)
    : null;
if (!jira) console.warn('JIRA_EMAIL / JIRA_API_TOKEN not set - sprint details are disabled.');

// No background polling: GitHub/Jira are only called when a browser loads the page or
// someone clicks "Sync now" (both hit POST /api/sync).
const store = new BoardStore(new GitHubClient(config.githubToken), jira);

const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function serveStatic(pathname: string, res: ServerResponse) {
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const file = join(distDir, safe === '/' ? 'index.html' : safe);
  try {
    const body = await readFile(file.startsWith(distDir) ? file : join(distDir, 'index.html'));
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    // SPA fallback
    try {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(await readFile(join(distDir, 'index.html')));
    } catch {
      res.writeHead(404).end('Not built. Run `npm run build`, or use `npm run dev` for development.');
    }
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/api/board' && req.method === 'GET') return json(res, 200, store.snapshot());
    if (url.pathname === '/api/sync' && req.method === 'POST') {
      await store.sync();
      return json(res, 200, store.snapshot());
    }
    if (url.pathname === '/api/health') return json(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' });
    if (req.method === 'GET') return serveStatic(url.pathname, res);
    json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    json(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
}).listen(config.port, config.host, () => {
  console.log(`cmp-pr-board API on http://${config.host}:${config.port}  (repos: ${config.repos.join(', ')})`);
});
