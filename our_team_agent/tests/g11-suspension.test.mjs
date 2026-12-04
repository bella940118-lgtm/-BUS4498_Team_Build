import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { implausibleItemReason, parseImplausibleItems, DEFAULT_IMPLAUSIBLE_ITEMS } from '../supabase/functions/itemtrace-agent/implausible-items.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

test('whole item concepts are held while keys and toys remain legitimate', () => {
  for (const item of DEFAULT_IMPLAUSIBLE_ITEMS) assert.equal(implausibleItemReason(item), `Implausible item type: ${item}`);
  assert.equal(implausibleItemReason('large red yacht'), 'Implausible item type: yacht');
  for (const item of ['car keys', 'toy car', 'house key', 'model boat', 'car keychain'])
    assert.equal(implausibleItemReason(item), null, item);
  assert.deepEqual(parseImplausibleItems('Yacht, boat, yacht'), ['yacht','boat']);
  assert.equal(implausibleItemReason('tote bag', parseImplausibleItems('tote bag')), 'Implausible item type: tote bag');
});

test('suspended intake skips processing, public browse, and notification paths', () => {
  const edge = read('supabase/functions/itemtrace-agent/index.ts');
  assert.match(edge, /validation!\.report\.suspension_reason=implausibleItemReason/);
  assert.match(edge, /\['validated','waiting_paused','waiting_matching'\]\.includes\(data\.status\)/);
  assert.match(edge, /report\.status==='suspended'\) throw/);
  assert.match(edge, /\.neq\('status','suspended'\)/);
  const sql = read('supabase/migrations/20261204190132_suspended_reports.sql');
  assert.match(sql, /when flag<>'' then 'suspended'/);
  assert.match(sql, /elsif r\.status='needs_review'/);
});

test('reviewer can edit list, restore, and delete only a decision-free suspended report', () => {
  const edge = read('supabase/functions/itemtrace-agent/index.ts');
  const reviewer = read('site/reviewer-live.mjs');
  const sql = read('supabase/migrations/20261204190132_suspended_reports.sql');
  assert.match(edge, /action === 'change_implausible_items'/);
  assert.match(edge, /action === 'restore_suspended_report' \|\| action === 'delete_suspended_report'/);
  assert.match(reviewer, /refreshSuspendedQueue\(\)/);
  assert.match(reviewer, /window\.confirm\(`Permanently delete/);
  assert.match(sql, /create function public\.itemtrace_restore_suspended/);
  assert.match(sql, /create function public\.itemtrace_delete_suspended/);
  assert.match(sql, /r\.status<>'suspended'/);
  assert.match(sql, /itemtrace_review_cases where report_id=r\.id or candidate_id=r\.id/);
  assert.match(sql, /delete from public\.itemtrace_report_status_history where report_id=r\.id;/);
});
