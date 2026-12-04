import test from 'node:test';
import assert from 'node:assert/strict';
import {ITEMTRACE_SUPABASE_URL} from '../site/itemtrace-config.mjs';

test('This is mine opens counter details, saves a queued claim, and removes the button', async () => {
  const before={document:globalThis.document,window:globalThis.window,location:globalThis.location,
    history:globalThis.history,fetch:globalThis.fetch};
  function element() {return {children:[],listeners:{},textContent:'',value:'',hidden:false,disabled:false,
    addEventListener(name,handler){this.listeners[name]=handler;},
    append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=[...nodes];},
    querySelector(){return {firstChild:{textContent:''}};},
    focus(){},reset(){},removeAttribute(name){delete this[name];},reportValidity(){return true;},showModal(){this.open=true;},close(){this.open=false;},
    get selectedOptions(){return [{textContent:this.value}]},
    set length(value){this.children.length=value;},get length(){return this.children.length},
  }}
  const selectors=['#item-grid','#result-count','#board-error','#active-filters','.board-filter-panel','#claim-dialog',
    '#claim-form','#claim-submit','#claim-status','#claim-item-name','#claim-item-id','#claim-item-location',
    '#claim-item-date','#claim-item-photo','#claim-item-no-photo','#claim-desk-location','#claim-desk-phone',
    '#claim-desk-hours','#claim-email','#filter-query','#filter-category','#filter-location','#filter-type',
    '#filter-status','#sort-order','#clear-filters','#refresh-board','#claim-close'];
  const nodes=Object.fromEntries(selectors.map(selector=>[selector,element()]));
  const report={report_id:'4ce725e1-3b7e-4970-9def-7e364513f77a',report_type:'found',item_type:'red backpack',
    category:'bags',tags:[],location:'Library',occurred_on:'2026-12-03',occurred_at:'12:00',
    status:'awaiting_review',created_at:'2026-12-03T20:00:00Z',photo_url:`${ITEMTRACE_SUPABASE_URL}/storage/v1/object/sign/itemtrace-photos/demo.jpg`};
  const actions=[];
  try {
    globalThis.document={querySelector:selector=>nodes[selector],createElement:()=>element()};
    globalThis.window={matchMedia:()=>({matches:false,addEventListener(){}})};
    globalThis.location={search:'',pathname:'/site/browse.html'};
    globalThis.history={replaceState(){}};
    globalThis.fetch=async (_url,options)=>{
      const body=JSON.parse(options.body);actions.push(body);
      const data=body.action==='browse_public_reports' ? {ok:true,items:[report],total:1,next_offset:null}
        : body.action==='get_desk_info' ? {ok:true,desk:{location:'Cal Poly Lost & Found, Building 70',phone:'805-756-5555',hours:'Monday–Friday, 7:30 AM – 4:30 PM'}}
        : {ok:true,status:'claim_pending_pickup',email_status:'pending'};
      return {ok:true,json:async()=>data};
    };
    await import(`../site/browse.mjs?claim-ui=${Date.now()}`);
    const find=(node,className)=>node.className===className ? node : node.children.map(child=>find(child,className)).find(Boolean);
    const button=find(nodes['#item-grid'],'board-claim');
    assert.ok(button);
    button.listeners.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(nodes['#claim-dialog'].open,true);
    assert.equal(nodes['#claim-item-name'].textContent,'red backpack');
    assert.equal(nodes['#claim-item-id'].textContent,'IT-4CE725E1');
    assert.equal(nodes['#claim-item-location'].textContent,'Library');
    assert.match(nodes['#claim-item-date'].textContent,/2026-12-03/);
    assert.equal(nodes['#claim-item-photo'].hidden,false);
    assert.equal(nodes['#claim-desk-location'].textContent,'Cal Poly Lost & Found, Building 70');
    assert.ok(!actions.some(action=>action.action==='request_public_claim'));
    nodes['#claim-close'].listeners.click();
    assert.equal(nodes['#claim-dialog'].open,false);
    assert.ok(!actions.some(action=>action.action==='request_public_claim'));
    button.listeners.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    nodes['#claim-email'].value='student@example.edu';
    await nodes['#claim-form'].listeners.submit({preventDefault(){}});
    assert.ok(actions.some(action=>action.action==='request_public_claim'&&action.report_id===report.report_id&&action.email==='student@example.edu'));
    assert.match(nodes['#claim-status'].textContent,/queued and has not been sent yet/);
    assert.equal(find(nodes['#item-grid'],'board-claim'),undefined);
    assert.equal(find(nodes['#item-grid'],'board-claim-state').textContent,'Claimed');
  } finally {Object.assign(globalThis,before)}
});
