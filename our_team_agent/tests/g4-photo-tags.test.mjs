import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePhoto, parseUserTags } from '../supabase/functions/itemtrace-agent/photo-tags.mjs';

test('user tags are normalized, bounded, and marked with their source', () => {
  assert.deepEqual(parseUserTags('Red, striped, red'),[
    {source:'user',kind:'user',value:'red'},{source:'user',kind:'user',value:'striped'}]);
  assert.deepEqual(parseUserTags(undefined),[]);
  assert.throws(()=>parseUserTags(Array(11).fill(0).map((_,i)=>`tag${i}`).join(',')),/up to 10/);
});

test('photo vision call sends only the image and stores structured AI sourced tags', async () => {
  let reserves=0; let payload;
  const usage={model:'none',input_tokens:0,output_tokens:0};
  const tags=await analyzePhoto({bytes:new Uint8Array([137,80,78,71]).buffer,mime:'image/png',apiKey:'test-key',usage,
    reserve:async()=>{reserves++;return true;},fetchImpl:async (_url,options)=>{
      payload=JSON.parse(options.body);
      return {ok:true,json:async()=>({usage:{input_tokens:15,output_tokens:12},output:[{content:[{type:'output_text',text:JSON.stringify({
        color:'Red',category:'Backpack',shape_style:'Canvas bag',brand_model:null,distinctive_features:['Blue zipper']
      })}]}]})};
    }});
  assert.equal(reserves,1);
  assert.equal(payload.model,'gpt-4.1-mini');
  assert.equal(payload.store,false);
  assert.match(payload.input[1].content[1].image_url,/^data:image\/png;base64,/);
  assert.deepEqual(tags,[
    {source:'ai',kind:'color',value:'red'},
    {source:'ai',kind:'category',value:'backpack'},
    {source:'ai',kind:'shape_style',value:'canvas bag'},
    {source:'ai',kind:'distinctive_feature',value:'blue zipper'},
  ]);
  assert.deepEqual(usage,{model:'gpt-4.1-mini',input_tokens:15,output_tokens:12});
});

test('photo vision call uses the selected test model in the request and usage', async () => {
  let payload;
  const usage={model:'none',input_tokens:0,output_tokens:0};
  await analyzePhoto({bytes:new Uint8Array([137,80,78,71]).buffer,mime:'image/png',apiKey:'test-key',usage,
    model:'gpt-6-sol',reserve:async()=>true,fetchImpl:async (_url,options)=>{
      payload=JSON.parse(options.body);
      return {ok:true,json:async()=>({usage:{input_tokens:5,output_tokens:3},output:[{content:[{
        type:'output_text',text:JSON.stringify({color:null,category:null,shape_style:null,brand_model:null,distinctive_features:[]})
      }]}]})};
    }});
  assert.equal(payload.model,'gpt-6-sol');
  assert.deepEqual(usage,{model:'gpt-6-sol',input_tokens:5,output_tokens:3});
});
