import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {normalizeReviewerSettings} from '../site/reviewer-settings.mjs';
import {countReportStats} from '../site/display.mjs';

const core={paused:{enabled:false},matching_enabled:{enabled:true},candidate_limit:{number_value:10}};

test('missing and invalid numeric rows use review and auto-approval defaults',()=>{
  const missing=normalizeReviewerSettings({...core,review_threshold:{decimal_value:null}});
  assert.equal(missing.review_threshold.decimal_value,0.3);
  assert.equal(missing.auto_approve_threshold.decimal_value,0.85);
  const invalid=normalizeReviewerSettings({...core,review_threshold:{decimal_value:'not a number'},auto_approve_threshold:{decimal_value:2}});
  assert.equal(invalid.review_threshold.decimal_value,0.3);
  assert.equal(invalid.auto_approve_threshold.decimal_value,0.85);
  const precise=normalizeReviewerSettings({...core,review_threshold:{decimal_value:0.30000001192092896},auto_approve_threshold:{decimal_value:'0.850'}});
  assert.equal(precise.review_threshold.decimal_value,0.3);
  assert.equal(precise.review_threshold.decimal_value.toFixed(3),'0.300');
  assert.equal(precise.auto_approve_threshold.decimal_value.toFixed(3),'0.850');
});

test('reviewer sign-in loads all queues when auto-approve setting is missing',async()=>{
  const source=readFileSync(new URL('../site/reviewer-live.mjs',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
  const elements=new Map(),listeners=new Map(),actions=[];
  const element=selector=>{
    if (!elements.has(selector)) elements.set(selector,{
      textContent:'',value:'',checked:false,hidden:false,
      addEventListener(name,handler){listeners.set(selector + ':' + name,handler);},
      replaceChildren(){this.textContent='';},
    });
    return elements.get(selector);
  };
  const client={auth:{
    getSession:async()=>({data:{session:{access_token:'test-session'}}}),
    signInWithPassword:async()=>({error:null}),
    signOut:async()=>{},
  }};
  const payload={
    get_settings:{settings:{...core,review_threshold:{decimal_value:'0.30000001192092896'}}},
    get_auto_approved_cases:{cases:[]},get_review_queue:{cases:[]},get_clarification_queue:{cases:[]},
    get_claimable_cases:{cases:[]},get_email_queue:{messages:[]},
    get_report_queue:{items:[],total:0,next_offset:null},
  };
  runInNewContext(source,{
    document:{querySelector:element},window:{supabase:{createClient:()=>client}},
    ITEMTRACE_SUPABASE_URL:'https://example.supabase.co',ITEMTRACE_PUBLISHABLE_KEY:'test-key',
    normalizeReviewerSettings,countReportStats,
    FormData:class { *[Symbol.iterator](){yield ['email','reviewer@example.com'];yield ['password','test'];} },
    fetch:async (_url,options)=>{
      const action=JSON.parse(options.body).action;
      actions.push(action);
      return {ok:true,json:async()=>({ok:true,...payload[action]})};
    },
  });
  await listeners.get('#login-form:submit')({preventDefault(){},currentTarget:element('#login-form')});
  assert.equal(element('#login-status').textContent,'Signed in as an ItemTrace reviewer.');
  assert.equal(element('#review-threshold').value,'0.300');
  assert.equal(element('#auto-approve-threshold').value,'0.850');
  assert.equal(element('#controls').hidden,false);
  for (const action of ['get_auto_approved_cases','get_review_queue','get_claimable_cases','get_email_queue','get_report_queue'])
    assert.ok(actions.includes(action),action + ' was not loaded');
});
