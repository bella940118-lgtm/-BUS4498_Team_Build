import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

test('local Save Report flow crosses HTTP, pause, resume, standardization, and retrieval', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['dev-server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, ITEMTRACE_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.once('data', resolve);
      server.once('error', reject);
      server.once('exit', code => reject(new Error(`Preview server exited: ${code}`)));
    });
    const base = `http://127.0.0.1:${port}`;
    const page = await fetch(`${base}/site/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Save report/);
    const script = await fetch(`${base}/site/app.mjs`);
    assert.equal(script.status, 200);
    assert.match(await script.text(), /itemtrace-agent/);
    const stylesheet = await fetch(`${base}/site/tailwind-built.css`);
    assert.equal(stylesheet.status, 200);
    const report = { report_type:'lost', item_type:'backpack', description:'Black backpack with red zipper', location:'library entrance', occurred_on:'2026-12-01', occurred_at:'12:00', contact_method:'email', contact_value:'student@example.edu' };
    async function post(route, body, reviewer = false) {
      const response = await fetch(`${base}${route}`, { method:'POST', headers:{ 'Content-Type':'application/json', ...(reviewer ? { 'x-itemtrace-demo-reviewer':'synthetic-reviewer' } : {}) }, body:JSON.stringify(body) });
      assert.equal(response.status, 200);
      return response.json();
    }
    const first = await post('/api/report', { report, client_request_id:'flow-1' });
    assert.equal(first.status, 'waiting_matching');
    assert.equal(first.standardized.category, 'bags');
    assert.deepEqual(first.standardized.colours, ['black','red']);
    const held = await post('/api/report', { report:{ ...report, occurred_on:'' }, client_request_id:'flow-2' });
    assert.equal(held.status, 'needs_review');
    assert.equal(held.reasons.occurred_on, 'Required');
    const initialQueue = await fetch(`${base}/api/reports`).then(r => r.json());
    assert.deepEqual(initialQueue.map(x => x.status), ['waiting_matching','needs_review']);
    assert.equal(initialQueue[0].report.contact_value, undefined);
    await post('/api/settings', { key:'paused', enabled:true, reason:'G2 flow test' }, true);
    const paused = await post('/api/report', { report:{ ...report, report_type:'found' }, client_request_id:'flow-3' });
    assert.equal(paused.status, 'waiting_paused');
    assert.equal(paused.standardized, null);
    assert.equal(paused.retrieval, null);
    const pausedQueue = await fetch(`${base}/api/reports`).then(r => r.json());
    assert.equal(pausedQueue.find(x => x.report_id === paused.report_id).status_history.at(-1).status, 'waiting_paused');
    await post('/api/settings', { key:'paused', enabled:false, reason:'G2 flow test' }, true);
    let status = await fetch(`${base}/api/report-status?id=${paused.report_id}`).then(r => r.json());
    assert.equal(status.status, 'waiting_matching');
    const resumedQueue = await fetch(`${base}/api/reports`).then(r => r.json());
    assert.deepEqual(resumedQueue.find(x => x.report_id === paused.report_id).status_history.map(x => x.status), ['waiting_paused','waiting_matching']);
    await post('/api/settings', { key:'matching_enabled', enabled:true, reason:'G2 flow test' }, true);
    status = await fetch(`${base}/api/report-status?id=${paused.report_id}`).then(r => r.json());
    assert.equal(status.status, 'awaiting_analysis');
    assert.equal(status.candidate_count, 1);
    const matchingQueue = await fetch(`${base}/api/reports`).then(r => r.json());
    assert.equal(matchingQueue.find(x => x.report_id === paused.report_id).status, 'awaiting_analysis');
    assert.equal(matchingQueue.find(x => x.report_id === paused.report_id).status_history.at(-1).status, 'awaiting_analysis');
    const score = await fetch(`${base}/api/score-preview?id=${paused.report_id}`).then(r => r.json());
    assert.equal(score.status, 'awaiting_review');
    assert.equal(score.strongest_report_id, first.report_id);
    assert.equal(score.ranked[0].rule_version, 'g3-1');
    const noCandidate = await post('/api/report', { report:{ ...report, item_type:'keys' }, client_request_id:'flow-4' });
    assert.equal(noCandidate.status, 'no_match_found');
    const otherLost = await post('/api/report', { report:{ ...report,category:'other',item_type:'tote/cloth bag',description:'Blue cotton tote with sun patch' }, client_request_id:'flow-other-lost' });
    assert.equal(otherLost.standardized.category,'other');
    assert.equal(otherLost.standardized.original.item_type,'tote/cloth bag');
    assert.equal(otherLost.standardized.original.description,'Blue cotton tote with sun patch');
    const otherFound = await post('/api/report', { report:{ ...report,report_type:'found',category:'other',item_type:'cloth carryall',description:'Blue cotton tote with sun patch' }, client_request_id:'flow-other-found' });
    assert.equal(otherFound.status,'awaiting_analysis');
    assert.equal(otherFound.standardized.category,'other');
    assert.equal(otherFound.retrieval.result_count,1);
    const otherScore=await fetch(`${base}/api/score-preview?id=${otherFound.report_id}`).then(r=>r.json());
    assert.equal(otherScore.status,'awaiting_review');
    assert.equal(otherScore.strongest_report_id,otherLost.report_id);
  } finally {
    server.kill();
  }
});
