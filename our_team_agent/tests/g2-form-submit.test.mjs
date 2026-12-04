import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('signed-in Save report submits plain-text Location with no campus map loaded', async () => {
  const displaySource=(await readFile(new URL('../site/display.mjs',import.meta.url),'utf8')).replaceAll('export ','');
  const source = (await readFile(new URL('../site/app.mjs',import.meta.url),'utf8'))
    .replace("import { ITEMTRACE_SUPABASE_URL, ITEMTRACE_PUBLISHABLE_KEY } from './itemtrace-config.mjs';",
      "const ITEMTRACE_SUPABASE_URL='https://example.supabase.co', ITEMTRACE_PUBLISHABLE_KEY='sb_publishable_test';")
    .replace("import { uploadPhoto } from './photo-upload.mjs';",'const uploadPhoto=async()=>{throw new Error("Unexpected photo upload")};')
    .replace("import { displayReportId, displayStatus, statusBadgeClass } from './display.mjs';",displaySource);
  const old = {document:globalThis.document,window:globalThis.window,fetch:globalThis.fetch,
    FormData:globalThis.FormData};
  const oldCrypto = Object.getOwnPropertyDescriptor(globalThis,'crypto');
  function element() { return {hidden:false,disabled:false,value:'',textContent:'',children:[],listeners:{},reset(){this.resetCount=(this.resetCount||0)+1;},
    addEventListener(name,fn){this.listeners[name]=fn;},replaceChildren(){this.children=[];},append(...nodes){this.children.push(...nodes);},
    querySelectorAll(){return [];},removeAttribute(){},setAttribute(){},insertAdjacentElement(){}}; }
  const nodes = Object.fromEntries(['#report-form','#result','#student-login','#student-auth-status','#my-reports',
    '#refresh-my-reports','#student-sign-out','#student-sign-up','#lost-option','#found-option'].map(id => [id,element()]));
  const contact = element();
  const category = element();
  const itemType = element();
  const shortcuts = {
    report:[Object.assign(element(),{dataset:{reportType:'lost'}}),Object.assign(element(),{dataset:{reportType:'found'}})],
    category:[Object.assign(element(),{dataset:{formCategory:'bags'}}),Object.assign(element(),{dataset:{formCategory:'other'}})],
  };
  const submitButton = element();
  nodes['#report-form'].elements = {namedItem(name){return name==='contact_value' ? contact : name==='category' ? category : name==='item_type' ? itemType : null},[Symbol.iterator]:function*(){yield contact}};
  nodes['#report-form'].querySelector = () => submitButton;
  const session = {access_token:'test-session',user:{email:'student@example.edu'}};
  const calls=[];
  try {
    globalThis.document = {querySelector:id=>nodes[id],querySelectorAll:selector=>selector==='[data-report-type]' ? shortcuts.report : selector==='[data-form-category]' ? shortcuts.category : [],createElement:()=>element()};
    globalThis.window = {supabase:{createClient:()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange:()=>{}}})}};
    globalThis.FormData = class { constructor(form){this.form=form} *[Symbol.iterator](){
      if (this.form===nodes['#report-form']) {yield ['report_type','lost'];yield ['category','other'];yield ['item_type','tote/cloth bag'];
        yield ['description','Blue cotton tote with sun patch'];yield ['location','Library entrance'];
        yield ['location_details','2nd floor, Room 204, near the restrooms'];
        yield ['contact_method','email'];yield ['contact_value',contact.value];}
    }};
    Object.defineProperty(globalThis,'crypto',{configurable:true,value:{getRandomValues(bytes){bytes.fill(7);return bytes}}});
    globalThis.fetch = async (_url,options) => {
      const body = JSON.parse(options.body); calls.push({url:_url,headers:options.headers,body});
      return {ok:true,json:async()=>body.action==='get_my_reports' ? {ok:true,reports:[]} :
        {ok:true,report_id:'00000000-0000-4000-8000-000000000001',status:'waiting_matching',reasons:[]}};
    };
    await import(`data:text/javascript,${encodeURIComponent(source)}#${Date.now()}`);
    assert.equal(contact.value,'student@example.edu');
    await nodes['#report-form'].listeners.submit({preventDefault(){}});
    const sent = calls.find(x=>x.body.action==='submit_report');
    assert.equal(sent.url,'https://example.supabase.co/functions/v1/itemtrace-agent');
    assert.equal(sent.headers.apikey,'sb_publishable_test');
    assert.equal(sent.body.session_token,'test-session');
    assert.equal(sent.body.report.category,'other');
    assert.equal(sent.body.report.item_type,'tote/cloth bag');
    assert.equal(sent.body.report.description,'Blue cotton tote with sun patch');
    assert.equal(sent.body.report.location,'Library entrance');
    assert.equal(sent.body.report.location_details,'2nd floor, Room 204, near the restrooms');
    assert.match(sent.body.client_request_id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(sent.body.report.contact_value,'student@example.edu');
    assert.ok(nodes['#report-form'].resetCount > 0);
    assert.equal(submitButton.disabled,false);
    assert.ok(nodes['#result'].children.some(x=>x.textContent==='Status: Waiting for matching'));
    assert.ok(nodes['#result'].children.some(x=>x.textContent==='Report IT-00000000'));
    itemType.value='my own words';
    shortcuts.report[1].listeners.click();
    assert.equal(nodes['#found-option'].checked,true);
    assert.equal(nodes['#lost-option'].checked,false);
    shortcuts.report[0].listeners.click();
    assert.equal(nodes['#lost-option'].checked,true);
    assert.equal(nodes['#found-option'].checked,false);
    shortcuts.category[0].listeners.click();
    assert.equal(category.value,'bags');
    assert.equal(itemType.value,'my own words');
    shortcuts.category[1].listeners.click();
    assert.equal(category.value,'other');
  } finally { Object.assign(globalThis,old); if (oldCrypto) Object.defineProperty(globalThis,'crypto',oldCrypto); }
});
