import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReport } from '../shared/validation.mjs';
import { createDemoService } from '../shared/demo-service.mjs';

const complete = { report_type: 'lost', item_type: 'Backpack', description: 'Blue canvas bag', location: 'Library entrance', occurred_on: '2026-12-01', occurred_at: '14:30', contact_method: 'email', contact_value: 'student@example.edu' };

test('complete report is valid and submitted details stay intact', () => {
  const result = validateReport(complete);
  assert.equal(result.status, 'valid');
  assert.deepEqual(result.errors, {});
  assert.equal(result.report.description, complete.description);
});

test('missing date and email are held with separate reasons', () => {
  const result = validateReport({ ...complete, occurred_on: '', contact_value: '' });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.errors.occurred_on, 'Required');
  assert.equal(result.errors.contact_value, 'Required');
});

test('impossible date, time, and contact method cannot pass', () => {
  const result = validateReport({ ...complete, occurred_on: '2026-02-30', occurred_at: '25:90', contact_method: 'phone' });
  assert.equal(result.status, 'needs_review');
  assert.match(result.errors.occurred_on, /real date/);
  assert.match(result.errors.occurred_at, /24-hour/);
  assert.match(result.errors.contact_method, /Email/);
});

test('synthetic intake is idempotent and sends incomplete cases to the reviewer queue', () => {
  const demo = createDemoService();
  const valid = demo.submit(complete, 'one');
  assert.equal(valid.status, 'waiting_matching');
  assert.equal(demo.submit(complete, 'one').report_id, valid.report_id);
  const held = demo.submit({ ...complete, occurred_on: '' }, 'two');
  assert.equal(held.status, 'needs_review');
  assert.equal(demo.reviewQueue().length, 1);
  assert.equal(demo.reviewQueue()[0].report_id, held.report_id);
});
