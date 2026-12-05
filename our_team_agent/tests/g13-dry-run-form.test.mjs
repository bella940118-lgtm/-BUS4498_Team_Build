import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeDryRunReport} from '../supabase/functions/itemtrace-agent/dry-run.mjs';
import {validateReport} from '../shared/validation.mjs';
import {implausibleItemReason} from '../supabase/functions/itemtrace-agent/implausible-items.mjs';

const form={type:'lost',title:'blue backpack',datetime:'2026-12-04T12:30',
  contact:'student@example.edu',description:'Blue backpack with a zipper',location:'Kennedy Library',
  category:'bags',colour:'blue',location_details:'2nd floor'};

test('dry-run form aliases become report fields before validation',()=>{
  const report=normalizeDryRunReport(form);
  assert.equal(report.report_type,'lost');
  assert.equal(report.item_type,'blue backpack');
  assert.equal(report.occurred_on,'2026-12-04');
  assert.equal(report.occurred_at,'12:30');
  assert.equal(report.contact_method,'email');
  assert.equal(report.contact_value,'student@example.edu');
  assert.equal(report.description,form.description);
  assert.equal(report.location,form.location);
  assert.equal(report.category,'bags');
  assert.equal(report.location_details,'2nd floor');
  assert.equal(validateReport(report).status,'valid');
  const edge=readFileSync(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.match(edge,/body\.dry_run === true\s*\? normalizeDryRunReport\(body\.report \?\? body\) : body\.report/);
});

test('dry-run yacht form is suspended by the seeded intake list',()=>{
  const validation=validateReport(normalizeDryRunReport({...form,title:'yacht'}));
  assert.equal(validation.status,'valid');
  assert.equal(implausibleItemReason(validation.report.item_type),'Implausible item type: yacht');
  const edge=readFileSync(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.match(edge,/status: suspension \? 'suspended' : validation!\.status/);
});

test('present empty dates remain empty and go to reviewer follow-up',()=>{
  const report=normalizeDryRunReport({...form,datetime:''});
  assert.equal(report.occurred_on,'');
  assert.equal(report.occurred_at,'');
  const validation=validateReport(report);
  assert.equal(validation.status,'needs_review');
  assert.equal(validation.errors.occurred_on,'Required');
  assert.equal(validation.errors.occurred_at,'Required');
  const explicit=normalizeDryRunReport({...form,occurred_on:'',occurred_at:''});
  assert.equal(explicit.occurred_on,'');
  assert.equal(explicit.occurred_at,'');
  const native=normalizeDryRunReport({...form,report_type:'found',item_type:'wallet',
    contact_method:'email',contact_value:'other@example.edu'});
  assert.equal(native.report_type,'found');
  assert.equal(native.item_type,'wallet');
  assert.equal(native.contact_value,'other@example.edu');
});
