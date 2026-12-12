import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectModel} from '../supabase/functions/itemtrace-agent/model-selection.mjs';

test('dry-run accepts GPT-6 Sol and reports it as the selected model',()=>{
  assert.deepEqual(selectModel({dry_run:true,model:'gpt-6-sol'}),{ok:true,model:'gpt-6-sol'});
  assert.deepEqual(selectModel({dry_run:true,model:'gpt-4.1-mini'}),{ok:true,model:'gpt-4.1-mini'});
  assert.deepEqual(selectModel({dry_run:true}),{ok:true,model:'gpt-4.1-mini'});
  const edge=readFileSync(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.match(edge,/const selected = selectModel\(body\)/);
  assert.match(edge,/usage\.model = model;/);
  assert.match(edge,/dry_run: true, ms: Math\.round\(performance\.now\(\) - started\), usage/);
});

test('model override is refused outside dry-run and unknown models are refused',()=>{
  assert.deepEqual(selectModel({model:'gpt-6-sol'}),{ok:false,reason:'Model override requires test mode'});
  assert.deepEqual(selectModel({dry_run:false,model:'gpt-4.1-mini'}),{ok:false,reason:'Model override requires test mode'});
  assert.deepEqual(selectModel({dry_run:true,model:'gpt-4.1'}),{ok:false,reason:'Model not allowed'});
  assert.deepEqual(selectModel({dry_run:true,model:null}),{ok:false,reason:'Model not allowed'});
});
