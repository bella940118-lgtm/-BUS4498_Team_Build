import test from 'node:test';
import assert from 'node:assert/strict';
import { countReportStats, displayReportId, displayStatus, statusBadgeClass } from '../site/display.mjs';

test('display layer keeps full IDs and status codes out of labels', () => {
  const id='4ce725e1-3b7e-4970-9def-7e364513f77a';
  assert.equal(displayReportId(id),'IT-4CE725E1');
  assert.equal(displayReportId('DEMO-001'),'DEMO-001');
  assert.equal(displayStatus('no_match_found'),'No Match Found');
  assert.equal(displayStatus('awaiting_review'),'Waiting for match review');
  assert.match(statusBadgeClass('claimed'),/status-claimed/);
  for (const status of ['validated','needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','claimed']) {
    assert.doesNotMatch(displayStatus(status),/_/);
    assert.match(statusBadgeClass(status),new RegExp(`status-${status.replaceAll('_','-')}`));
  }
});

test('reviewer summary counts all reports using the viewer’s day', () => {
  const reports=[
    {status:'needs_review',created_at:'2026-12-03T12:00:00Z'},
    {status:'awaiting_review',created_at:'2026-12-02T12:00:00Z'},
    {status:'awaiting_notification',created_at:'2026-12-03T13:00:00Z'},
    {status:'claimed',created_at:'2026-12-01T12:00:00Z'},
    {status:'no_match_found',created_at:'2026-12-03T14:00:00Z'},
  ];
  const now=new Date('2026-12-03T18:00:00Z');
  const today=now.toDateString();
  assert.deepEqual(countReportStats(reports,now),{
    pending:2,
    today:reports.filter(report=>new Date(report.created_at).toDateString()===today).length,
    matched:3,
  });
});
