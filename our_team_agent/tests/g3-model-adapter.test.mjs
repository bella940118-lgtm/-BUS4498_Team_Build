import test from 'node:test';
import assert from 'node:assert/strict';
import { assessAmbiguousDescriptions } from '../supabase/functions/itemtrace-agent/ambiguity.mjs';

const candidate = {report_id:'C1',description:'crimson fastener',contact_value:'must-not-send@example.edu'};
const output = {assessments:[{report_id:'C1',supported:true,new_phrase:'red clasp',candidate_phrase:'crimson fastener',explanation:'possible wording match'}]};
const response = {ok:true,json:async () => ({output:[{content:[{type:'output_text',text:JSON.stringify(output)}]}],usage:{input_tokens:42,output_tokens:15}})};

test('ambiguity adapter sends descriptions only and records model usage', async () => {
  let request;
  let reserved = 0;
  const usage = {model:'none',input_tokens:0,output_tokens:0};
  const result = await assessAmbiguousDescriptions({apiKey:'synthetic-test-key',description:'red clasp',candidates:[candidate],usage,
    reserve:async () => {reserved++;return true;},fetchImpl:async (url,options) => {request={url,options};return response;}});
  assert.equal(reserved,1);
  assert.equal(request.url,'https://api.openai.com/v1/responses');
  const body = JSON.parse(request.options.body);
  assert.equal(body.model,'gpt-4.1-mini');
  assert.equal(body.store,false);
  assert.equal(body.text.format.type,'json_schema');
  assert.ok(!request.options.body.includes(candidate.contact_value));
  assert.equal(result.C1.supported,true);
  assert.deepEqual(usage,{model:'gpt-4.1-mini',input_tokens:42,output_tokens:15});
});

test('ambiguity adapter uses the selected test model in the request and usage', async () => {
  let payload;
  const usage = {model:'none',input_tokens:0,output_tokens:0};
  await assessAmbiguousDescriptions({apiKey:'synthetic-test-key',description:'red clasp',candidates:[candidate],usage,
    model:'gpt-6-sol',reserve:async()=>true,fetchImpl:async (_url,options)=>{
      payload=JSON.parse(options.body);return response;
    }});
  assert.equal(payload.model,'gpt-6-sol');
  assert.deepEqual(usage,{model:'gpt-6-sol',input_tokens:42,output_tokens:15});
});

test('ambiguity adapter retries temporary failure once within the call budget', async () => {
  let calls=0, reservations=0;
  await assessAmbiguousDescriptions({apiKey:'synthetic-test-key',description:'red clasp',candidates:[candidate],usage:{model:'none',input_tokens:0,output_tokens:0},
    reserve:async () => {reservations++;return true;},fetchImpl:async () => {calls++;return calls===1 ? {ok:false,status:503} : response;}});
  assert.equal(calls,2);
  assert.equal(reservations,2);
  await assert.rejects(assessAmbiguousDescriptions({apiKey:'synthetic-test-key',description:'red clasp',candidates:[candidate],usage:{model:'none',input_tokens:0,output_tokens:0},reserve:async () => false,fetchImpl:async () => response}),/daily model-call limit/);
});

test('auto-approval keyword judgment asks GPT-4.1 mini about item identity, not shared color',async()=>{
  let payload;
  const candidate={report_id:'C1',description:'Item type: rucksack; Description: all black rucksack',contact_value:'private@example.edu'};
  await assessAmbiguousDescriptions({apiKey:'synthetic-test-key',purpose:'item_keyword',
    description:'Item type: backpack; Description: black backpack',candidates:[candidate],
    usage:{model:'none',input_tokens:0,output_tokens:0},reserve:async()=>true,
    fetchImpl:async (_url,options)=>{payload=JSON.parse(options.body);return response;}});
  assert.equal(payload.model,'gpt-4.1-mini');
  assert.match(payload.input[0].content,/same kind of object/);
  assert.match(payload.input[0].content,/shared color alone never supports/);
  assert.doesNotMatch(JSON.stringify(payload),/private@example.edu/);
});
