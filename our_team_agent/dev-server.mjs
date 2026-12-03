import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createDemoService } from './shared/demo-service.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const demo = createDemoService();
const port = Number(process.env.ITEMTRACE_PORT || 4173);
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8' };
const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/api/report') {
    try {
      let text = '';
      for await (const chunk of req) { text += chunk; if (text.length > 16000) throw new Error('Request too large'); }
      const { report, client_request_id } = JSON.parse(text);
      return json(res, 200, demo.submit(report, client_request_id));
    } catch (error) { return json(res, 400, { error: error.message || 'Invalid report request' }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/review-queue') return json(res, 200, demo.reviewQueue());
  if (req.method === 'GET' && url.pathname === '/api/reports') return json(res, 200, demo.reportQueue());
  if (req.method === 'GET' && url.pathname === '/api/report-status') {
    const status = demo.reportStatus(url.searchParams.get('id'));
    return status ? json(res, 200, status) : json(res, 404, { error:'Report not found' });
  }
  if (req.method === 'GET' && url.pathname === '/api/score-preview') {
    try { return json(res, 200, await demo.scorePreview(url.searchParams.get('id'))); }
    catch (error) { return json(res, 400, { error:error.message || 'T4 preview unavailable' }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/settings') return json(res, 200, demo.settings());
  if (req.method === 'POST' && url.pathname === '/api/settings') {
    if (req.headers['x-itemtrace-demo-reviewer'] !== 'synthetic-reviewer') return json(res, 403, { error: 'Enter synthetic reviewer mode first' });
    try {
      let text = '';
      for await (const chunk of req) { text += chunk; if (text.length > 4000) throw new Error('Request too large'); }
      const { key, enabled, number_value, reason } = JSON.parse(text);
      return json(res, 200, demo.changeSetting(key, key === 'candidate_limit' ? number_value : enabled, reason));
    } catch (error) { return json(res, 400, { error: error.message || 'Invalid setting change' }); }
  }
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
  const requested = url.pathname === '/' ? '/site/index.html' : url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  const file = path.resolve(root, `.${requested}`);
  if (!file.startsWith(`${root}${path.sep}`) || !['.html', '.css', '.mjs'].includes(path.extname(file))) return json(res, 404, { error: 'Not found' });
  try { const body = await readFile(file); res.writeHead(200, { 'Content-Type': mime[path.extname(file)], 'Cache-Control': 'no-store' }); res.end(body); }
  catch { json(res, 404, { error: 'Not found' }); }
});

server.listen(port, '127.0.0.1', () => console.log(`ItemTrace G1 synthetic preview: http://127.0.0.1:${port}/site/`));
