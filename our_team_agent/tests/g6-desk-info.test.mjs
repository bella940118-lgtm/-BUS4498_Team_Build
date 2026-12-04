import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadDeskInfo,pickupEmailBody} from '../supabase/functions/itemtrace-agent/desk-info.mjs';

test('counter settings load by key and appear in the pickup email text', async () => {
  const rows=[
    {key:'desk_location',text_value:'Cal Poly Lost & Found, Building 70'},
    {key:'desk_phone',text_value:'805-756-5555'},
    {key:'desk_hours',text_value:'Monday–Friday, 7:30 AM – 4:30 PM'},
  ];
  const db={from(table){assert.equal(table,'itemtrace_settings');return {select(columns){assert.equal(columns,'key,text_value');return {async in(key,values){
    assert.equal(key,'key');assert.deepEqual(values,['desk_location','desk_phone','desk_hours']);return {data:rows,error:null};
  }}}}}};
  const desk=await loadDeskInfo(db);
  const email=pickupEmailBody(desk);
  assert.match(email,/Cal Poly Lost & Found, Building 70/);
  assert.match(email,/805-756-5555/);
  assert.match(email,/Monday–Friday, 7:30 AM – 4:30 PM/);
  assert.match(email,/student ID or government ID/);
});

test('Found confirmation uses returned counter settings without changing intake', async () => {
  const source=await readFile(new URL('../site/app.mjs',import.meta.url),'utf8');
  assert.match(source,/report\.report_type==='found' && data\.desk/);
  assert.match(source,/data\.desk\.location/);
  const migration=await readFile(new URL('../supabase/migrations/20261203000500_itemtrace_g6_desk.sql',import.meta.url),'utf8');
  for (const key of ['desk_location','desk_phone','desk_hours']) assert.match(migration,new RegExp(key));
});
