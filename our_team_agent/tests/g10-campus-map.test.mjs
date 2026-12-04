import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { BUILDINGS_LAYER_URL, CAMPUS_EXTENT, officialBuildingName, initializeCampusMap } from '../site/campus-map.mjs';

test('official campus building service query fills Location and empty clicks keep manual text', async () => {
  let layer, clickHandler, inputEvents = 0, queryResult, queryCount = 0, highlighted = 0;
  class FeatureLayer {
    constructor(options) { this.options = options; layer = this; }
    async load() { return this; }
    async queryFeatures(query) {
      queryCount++;
      assert.deepEqual(query.geometry, { x: -120.6636, y: 35.3019, spatialReference: { wkid: 4326 } });
      assert.equal(query.spatialRelationship, 'intersects');
      assert.equal(query.returnGeometry, false);
      return queryResult;
    }
  }
  const mapElement = {
    hidden: true,
    map: { add(value) { assert.equal(value, layer); } },
    async viewOnReady() {},
    async whenLayerView(value) { assert.equal(value, layer); return { highlight() { highlighted++; return { remove() {} }; } }; },
    addEventListener(type, handler) { assert.equal(type, 'arcgisViewClick'); clickHandler = handler; },
  };
  const locationInput = { value: '', dispatchEvent(event) { assert.equal(event.type, 'input'); inputEvents++; } };
  const statusElement = { textContent: '' }, readinessElement = { textContent: '' };
  await initializeCampusMap({ mapElement, locationInput, statusElement, readinessElement,
    loadSdk: async () => ({ import: async id => {
      assert.equal(id, '@arcgis/core/layers/FeatureLayer.js');
      return FeatureLayer;
    } }),
  });
  assert.equal(layer.options.url, BUILDINGS_LAYER_URL);
  assert.deepEqual(layer.options.outFields, ['Facility', 'RefName', 'Full_Name']);
  assert.equal(mapElement.hidden, false);
  assert.deepEqual(mapElement.extent, CAMPUS_EXTENT);
  assert.deepEqual(mapElement.constraints.geometry, CAMPUS_EXTENT);
  assert.equal(mapElement.constraints.minZoom, 16);
  assert.equal(readinessElement.textContent,'Building list ready');
  assert.equal(mapElement.inert,false);
  queryResult = { features: [{ attributes: {
    Full_Name: '  Robert E. Kennedy Library  ', RefName: 'Kennedy Library', Facility: '35',
  } }] };
  const point={ x: -120.6636, y: 35.3019, spatialReference: { wkid: 4326 } };
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Robert E. Kennedy Library');
  assert.equal(inputEvents, 1);
  assert.match(statusElement.textContent, /Selected: Robert E\. Kennedy Library \(Building 35\)/);
  assert.equal(highlighted,1);
  locationInput.value = 'Near the library entrance';
  assert.equal(locationInput.value, 'Near the library entrance');
  queryResult = { features: [] };
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(inputEvents, 1);
  assert.equal(statusElement.textContent, 'Off-campus? Type the location above.');
  assert.equal(queryCount,2);
  queryResult = null;
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(inputEvents, 1);
  assert.equal(readinessElement.textContent,'Building picker unavailable — type the location above.');
  assert.equal(mapElement.inert,true);
  assert.equal(officialBuildingName({ RefName: 'University Union' }), 'University Union');
  assert.equal(officialBuildingName({ RefName: '42P' }), '');
});

test('picker does not attach click handler before building layer load completes', async () => {
  let finishLoad, handler;
  class FeatureLayer {
    load() { return new Promise(resolve => { finishLoad=resolve; }); }
  }
  const mapElement={hidden:true,map:{add(){}},async viewOnReady(){},
    async whenLayerView(){return {highlight(){return {remove(){}};}};},
    addEventListener(_type,callback){handler=callback;}};
  const readinessElement={textContent:''},statusElement={textContent:''};
  const startup=initializeCampusMap({mapElement,locationInput:{},statusElement,readinessElement,
    loadSdk:async()=>({import:async()=>FeatureLayer})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof finishLoad,'function');
  assert.equal(handler,undefined);
  assert.equal(mapElement.inert,true);
  assert.match(readinessElement.textContent,/Loading/);
  finishLoad();
  await startup;
  assert.equal(typeof handler,'function');
  assert.equal(readinessElement.textContent,'Building list ready');
});

test('map load failure leaves the plain-text Location field usable', async () => {
  const source = readFileSync(new URL('../site/campus-map-ui.mjs', import.meta.url), 'utf8')
    .replace("import { initializeCampusMap } from './campus-map.mjs';", '');
  const locationInput = { value: 'Near the library entrance' };
  const form = { hidden: false, elements: { namedItem: name => name === 'location' ? locationInput : null } };
  const mapElement = { hidden: false };
  const statusElement = { textContent: '' };
  const readinessElement = { textContent: '' };
  runInNewContext(source, {
    document: { querySelector: selector => ({ '#report-form': form, '#campus-map': mapElement,
      '#campus-map-status': statusElement, '#campus-map-readiness': readinessElement })[selector] },
    MutationObserver: class { observe() {} },
    initializeCampusMap: async () => { throw new Error('ArcGIS unavailable'); },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(mapElement.hidden, true);
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(readinessElement.textContent,'Building picker unavailable — type the location above.');
  assert.match(statusElement.textContent, /Enter a location in the text field/);
});
