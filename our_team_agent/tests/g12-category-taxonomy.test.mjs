import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyCategory, CATEGORIES } from '../supabase/functions/itemtrace-agent/category.mjs';
import { publicBoardItem } from '../supabase/functions/itemtrace-agent/public-board.mjs';
import { categoryCounts, filterBoardItems, boardOptions } from '../site/browse-data.mjs';

test('T2 assigns one fixed category per example and Other only when nothing fits', () => {
  const cases = [
    ['backpack','bags'],['tote bag','bags'],['AirPods','electronics'],['calculator','electronics'],
    ['iPad','electronics'],['charger','electronics'],['key fob','keys'],['car keys','keys'],
    ['student ID','cards'],['credit card','cards'],['gift card','cards'],
    ['wallet','wallets'],['hoodie','clothing'],['jacket','clothing'],['umbrella','other'],
  ];
  for (const [item_type, expected] of cases) assert.equal(classifyCategory({item_type,category:'other'}),expected,item_type);
  assert.equal(classifyCategory({item_type:'small case',tags:[{kind:'category',value:'backpack'}]}),'bags');
  assert.deepEqual(CATEGORIES,boardOptions([],'category'));
});

test('public board projection, exact filters, and counts agree for every category', () => {
  const types=['backpack','AirPods','key fob','gift card','wallet','hoodie','umbrella'];
  const rows=types.map((item_type,index)=>publicBoardItem({id:`report-${index}`,item_type,
    category:'other',report_type:'lost',tags:[],location:'Library',status:'no_match_found'}));
  const counts=categoryCounts(rows);
  for (const category of CATEGORIES) {
    const filtered=filterBoardItems(rows,{category});
    assert.equal(filtered.length,counts[category]);
    assert.equal(filtered.length,1);
    assert.ok(filtered.every(item=>item.category===category));
  }
});

test('the intake and board use classification instead of free item-type categories', () => {
  const edge=readFileSync(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.match(edge,/standardized\.category=classifyCategory\(report\)/);
  assert.doesNotMatch(edge,/category:report\.category \|\| aliases\[type\] \|\| type/);
  const board=readFileSync(new URL('../site/browse.mjs',import.meta.url),'utf8');
  assert.match(board,/categoryCounts\(reports\)/);
});
