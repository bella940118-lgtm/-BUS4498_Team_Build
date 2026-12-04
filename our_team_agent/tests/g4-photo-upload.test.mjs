import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPhoto, uploadPhoto, PHOTO_MAX_BYTES } from '../site/photo-upload.mjs';

test('optional photo leaves the existing report path untouched', async () => {
  assert.equal(checkPhoto(null),null);
  assert.equal(await uploadPhoto({},'owner','request',null),null);
});

test('photo validation accepts JPG/PNG up to 5 MB and rejects other files', () => {
  assert.equal(checkPhoto({type:'image/jpeg',size:PHOTO_MAX_BYTES}),'jpg');
  assert.equal(checkPhoto({type:'image/png',size:1}),'png');
  assert.throws(() => checkPhoto({type:'image/gif',size:50}),/JPG or PNG/);
  assert.throws(() => checkPhoto({type:'image/png',size:PHOTO_MAX_BYTES+1}),/5 MB/);
  assert.throws(() => checkPhoto({type:'image/png',size:0}),/nonempty/);
});

test('photo uploads to an owner and request scoped private bucket path', async () => {
  const calls=[];
  const client={storage:{from(name){assert.equal(name,'itemtrace-photos');return {
    async upload(path,file,options){calls.push({path,file,options});return {error:null};}
  };}}};
  const file={type:'image/png',size:1200};
  const path=await uploadPhoto(client,'owner-id','request-id',file);
  assert.equal(path,'itemtrace-photos/owner-id/request-id.png');
  assert.deepEqual(calls,[{path:'owner-id/request-id.png',file,options:{contentType:'image/png',upsert:false}}]);
});
