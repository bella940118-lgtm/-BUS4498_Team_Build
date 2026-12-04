import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReport } from '../shared/validation.mjs';
import { createDemoService } from '../shared/demo-service.mjs';
import { readFileSync } from 'node:fs';

const complete = { report_type: 'lost', item_type: 'Backpack', description: 'Blue canvas bag', location: 'Library entrance', occurred_on: '2026-12-01', occurred_at: '14:30', contact_method: 'email', contact_value: 'student@example.edu' };

test('complete report is valid and submitted details stay intact', () => {
  const result = validateReport(complete);
  assert.equal(result.status, 'valid');
  assert.deepEqual(result.errors, {});
  assert.equal(result.report.description, complete.description);
  assert.equal(result.report.location_details, '');
});

test('interior location details are optional and remain separate from the building', () => {
  const input={...complete,location:'Robert E. Kennedy Library',location_details:'2nd floor, Room 204'};
  const result=validateReport(input);
  assert.equal(result.status,'valid');
  assert.equal(result.report.location,'Robert E. Kennedy Library');
  assert.equal(result.report.location_details,'2nd floor, Room 204');
  assert.equal(validateReport({...complete,location_details:'x'.repeat(241)}).errors.location_details,'Use 240 characters or fewer');
  const migration=readFileSync(new URL('../supabase/migrations/20261204185517_location_details.sql',import.meta.url),'utf8');
  assert.match(migration,/add column location_details text not null default ''/);
  assert.match(migration,/coalesce\(p_report->>'location_details',''\)/);
});

test('Other is a valid explicit category and keeps the reporter’s own words', () => {
  const input={...complete,category:'other',item_type:'tote/cloth bag',description:'Blue cotton tote with sun patch'};
  const result=validateReport(input);
  assert.equal(result.status,'valid');
  assert.equal(result.report.category,'other');
  assert.equal(result.report.item_type,input.item_type);
  assert.equal(result.report.description,input.description);
  assert.equal(validateReport({...input,category:'unlisted'}).status,'needs_review');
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
