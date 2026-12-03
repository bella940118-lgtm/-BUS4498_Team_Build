import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('Save Report click submits without crypto.randomUUID and reenables button', async () => {
  const source = await readFile(new URL('../site/app.mjs', import.meta.url), 'utf8');
  const button = { disabled:false };
  const result = { children:[], replaceChildren() { this.children = []; }, append(...nodes) { this.children.push(...nodes); } };
  const form = {
    elements:[],
    querySelectorAll() { return []; },
    querySelector() { return button; },
    addEventListener(name, handler) { assert.equal(name, 'submit'); this.submit = handler; },
  };
  let request;
  const context = {
    document:{ querySelector(selector) { return selector === '#report-form' ? form : result; }, createElement() { return { addEventListener() {}, append() {} }; } },
    FormData:class { *[Symbol.iterator]() { yield ['report_type','lost']; yield ['item_type','backpack']; } },
    fetch:async (url, options) => { request = { url, options }; return { ok:true, json:async () => ({ report_id:'DEMO-001', status:'waiting_matching' }) }; },
    Date, Math, globalThis:null,
  };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  await form.submit({ preventDefault() {} });
  assert.equal(request.url, '/api/report');
  assert.match(JSON.parse(request.options.body).client_request_id, /^preview-/);
  assert.equal(button.disabled, false);
  assert.ok(result.children.some(x => x.textContent === 'DEMO-001'));
});
