import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {publicBoardItem} from '../supabase/functions/itemtrace-agent/public-board.mjs';
import {boardOptions,filterBoardItems} from '../site/browse-data.mjs';
import {displayLocation} from '../site/display.mjs';

test('public board projects only item fields and hides contact details', () => {
  const row={id:'4ce725e1-3b7e-4970-9def-7e364513f77a',report_type:'found',item_type:'backpack',
    location:'Library entrance',location_details:'2nd floor, Room 204',occurred_on:'2026-12-03',occurred_at:'12:30',status:'no_match_found',
    created_at:'2026-12-03T20:30:00Z',category:'bags',photo_url:'itemtrace-photos/private/image.png',
    contact_value:'student@example.edu',owner_id:'private-owner',description:'private description',
    tags:[{source:'user',kind:'feature',value:'red zipper'},{source:'ai',kind:'color',value:'red'},
      {source:'user',kind:'feature',value:'email student@example.edu'}]};
  const item=publicBoardItem(row,'https://example.test/signed-photo');
  assert.equal(item.category,'bags');
  assert.equal(displayLocation(item.location,item.location_details),'Library entrance — 2nd floor, Room 204');
  assert.equal(item.photo_url,'https://example.test/signed-photo');
  assert.equal(item.tags[0].value,'red zipper');
  assert.equal(item.tags[1].source,'ai');
  assert.doesNotMatch(JSON.stringify(item),/student@example.edu|private-owner|private description|itemtrace-photos/);
  assert.equal('contact_value' in item,false);
});

test('location details display on board, reviewer cases, and claim dialog without changing location filters', async () => {
  const board=await readFile(new URL('../site/browse.mjs',import.meta.url),'utf8');
  const reviewer=await readFile(new URL('../site/reviewer-live.mjs',import.meta.url),'utf8');
  const edge=await readFile(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.equal(displayLocation('Kennedy Library',''),'Kennedy Library');
  assert.match(board,/displayLocation\(item\.location,item\.location_details\)/);
  assert.match(reviewer,/displayLocation\(item\.report\?\.location,item\.report\?\.location_details\)/);
  assert.match(edge,/description,location,location_details,occurred_on,occurred_at,standardized,status,photo_url,tags/);
  const rows=[{location:'Kennedy Library',location_details:'Room 204'}];
  assert.deepEqual(boardOptions(rows,'location'),['Kennedy Library']);
});

test('public read action runs before authentication and selects no contact columns', async () => {
  const source=await readFile(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  const publicAction=source.indexOf("if (action === 'browse_public_reports')");
  const auth=source.indexOf('const user = await signedInUser(request,body,projectUrl)');
  assert.ok(publicAction>0 && auth>publicAction);
  const selection=source.slice(publicAction,auth);
  assert.doesNotMatch(selection,/contact_value|owner_id|description/);
  assert.match(selection,/eq\('validation_status','valid'\)/);
});

test('public board combines filters, tag search, and date ordering', () => {
  const rows=[
    {item_type:'Backpack',category:'bags',location:'Library',report_type:'lost',status:'no_match_found',occurred_on:'2026-12-01',occurred_at:'09:00',created_at:'2026-12-01T20:00:00Z',tags:[{value:'red zipper'}]},
    {item_type:'Backpack',category:'bags',location:'Library',report_type:'lost',status:'no_match_found',occurred_on:'2026-12-03',occurred_at:'10:00',created_at:'2026-12-03T20:00:00Z',tags:[{value:'red strap'}]},
    {item_type:'Laptop',category:'electronics',location:'Union',report_type:'found',status:'claimed',occurred_on:'2026-12-02',occurred_at:'12:00',created_at:'2026-12-02T20:00:00Z',tags:[{value:'silver'}]},
  ];
  const filters={category:'bags',location:'Library',reportType:'lost',status:'no_match_found',query:'red'};
  assert.deepEqual(filterBoardItems(rows,filters).map(row=>row.occurred_on),['2026-12-03','2026-12-01']);
  assert.deepEqual(filterBoardItems(rows,{...filters,sort:'oldest'}).map(row=>row.occurred_on),['2026-12-01','2026-12-03']);
  assert.deepEqual(boardOptions(rows,'location'),['Library','Union']);
  assert.equal(filterBoardItems(rows,{...filters,query:'silver'}).length,0);
});

test('home category tiles browse the complete filtered board while the form keeps its own category control', async () => {
  const home=await readFile(new URL('../site/index.html',import.meta.url),'utf8');
  const board=await readFile(new URL('../site/browse.html',import.meta.url),'utf8');
  const script=await readFile(new URL('../site/browse.mjs',import.meta.url),'utf8');
  const app=await readFile(new URL('../site/app.mjs',import.meta.url),'utf8');
  for (const category of ['bags','electronics','keys','cards','wallets','clothing','other'])
    assert.match(home,new RegExp(`class="category-tile" href="browse\\.html\\?category=${category}"`));
  assert.doesNotMatch(home,/<a class="category-tile" href="#report-heading"/);
  assert.doesNotMatch(app,/data-form-category/);
  assert.match(home,/<form id="report-form"[\s\S]*?<select class="field-control" name="category"[\s\S]*?<\/form>/);
  assert.match(home,/href="browse\.html">Browse all items/);
  assert.match(script,/new URLSearchParams\(location\.search\)\.get\('category'\)/);
  assert.match(script,/all\.push\(\.\.\.body\.items\)/);
  assert.match(script,/while \(offset!==null\)/);
  const pages=[[{item_type:'First bag',category:'bags'}],[{item_type:'Second bag',category:'bags'},{item_type:'Phone',category:'electronics'}]];
  assert.deepEqual(filterBoardItems(pages.flat(),{category:'bags'}).map(item=>item.item_type),['First bag','Second bag']);
  for (const id of ['filter-query','filter-category','filter-location','filter-type','filter-status','sort-order','clear-filters']) assert.match(board,new RegExp(`id="${id}"`));
  assert.match(script,/canRequestPublicClaim\(item\)/);
  assert.match(script,/claim\.addEventListener\('click'/);
  assert.match(board,/<details class="board-filter-panel">/);
  assert.match(board,/<option value="other">Other<\/option>/);
});

test('Other stays in the category filter without reports and filters real reports', () => {
  assert.deepEqual(boardOptions([],'category'),['bags','electronics','keys','cards','wallets','clothing','other']);
  const rows=[{item_type:'tote/cloth bag',category:'other',location:'Union',report_type:'lost',status:'no_match_found'},
    {item_type:'backpack',category:'bags',location:'Union',report_type:'found',status:'no_match_found'}];
  assert.deepEqual(boardOptions(rows,'category'),['bags','electronics','keys','cards','wallets','clothing','other']);
  assert.deepEqual(filterBoardItems(rows,{category:'other'}).map(row=>row.item_type),['tote/cloth bag']);
});
