import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { BUILDINGS_LAYER_URL, CAMPUS_EXTENT, officialBuildingName, initializeCampusMap } from '../site/campus-map.mjs';

test('map picker targets only the building field beside optional interior details', () => {
  const home=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
  const ui=readFileSync(new URL('../site/campus-map-ui.mjs',import.meta.url),'utf8');
  assert.match(home,/name="location_details"[^>]*placeholder="e\.g\. 2nd floor, Room 204, near the restrooms"/);
  assert.match(ui,/namedItem\('location'\)/);
  assert.doesNotMatch(ui,/namedItem\('location_details'\)/);
});

test('official campus building service query fills Location and empty clicks keep manual text', async () => {
  let layer, overlay, clickHandler, inputHandler, inputEvents = 0, queryResult, queryCount = 0;
  class FeatureLayer {
    constructor(options) { this.options = options; layer = this; }
    async load() { return this; }
    async queryFeatures(query) {
      queryCount++;
      assert.deepEqual(query.geometry, { x: -120.6636, y: 35.3019, spatialReference: { wkid: 4326 } });
      assert.equal(query.spatialRelationship, 'intersects');
      assert.equal(query.returnGeometry, true);
      return queryResult;
    }
  }
  class GraphicsLayer {
    constructor() { overlay = this; this.graphics = []; }
    removeAll() { this.graphics = []; }
    add(graphic) { this.graphics.push(graphic); }
  }
  class Graphic { constructor(options) { Object.assign(this, options); } }
  const mapElement = {
    hidden: true,
    map: { add(value) { assert.ok(value === layer || value === overlay); } },
    async viewOnReady() {},
    whenLayerView() { return new Promise(() => {}); },
    addEventListener(type, handler) { assert.equal(type, 'arcgisViewClick'); clickHandler = handler; },
  };
  const locationInput = { value: '', addEventListener(type, handler) { assert.equal(type, 'input'); inputHandler = handler; },
    dispatchEvent(event) { assert.equal(event.type, 'input'); inputEvents++; inputHandler(event); } };
  const statusElement = { textContent: '' }, readinessElement = { textContent: '' };
  await initializeCampusMap({ mapElement, locationInput, statusElement, readinessElement,
    loadSdk: async () => ({ import: async id => ({
      '@arcgis/core/layers/FeatureLayer.js': FeatureLayer,
      '@arcgis/core/layers/GraphicsLayer.js': GraphicsLayer,
      '@arcgis/core/Graphic.js': Graphic,
    })[id] }),
  });
  assert.equal(layer.options.url, BUILDINGS_LAYER_URL);
  assert.deepEqual(layer.options.outFields, ['Facility', 'RefName', 'Full_Name']);
  assert.equal(mapElement.hidden, false);
  assert.deepEqual(mapElement.extent, CAMPUS_EXTENT);
  assert.deepEqual(mapElement.constraints.geometry, CAMPUS_EXTENT);
  assert.equal(mapElement.constraints.minZoom, 16);
  assert.equal(readinessElement.textContent,'Building list ready');
  assert.equal(mapElement.inert,false);
  queryResult = { features: [{ geometry: { rings: [[1]] }, attributes: {
    Full_Name: '  Robert E. Kennedy Library  ', RefName: 'Kennedy Library', Facility: '35',
  } }] };
  const point={ x: -120.6636, y: 35.3019, spatialReference: { wkid: 4326 } };
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Robert E. Kennedy Library');
  assert.equal(inputEvents, 1);
  assert.equal(statusElement.textContent, 'Selected: Robert E. Kennedy Library (Building 35)');
  assert.equal(overlay.graphics.length,1);
  assert.deepEqual(overlay.graphics[0].symbol.color,[248,224,142,0.72]);
  queryResult = { features: [{ geometry: { rings: [[2]] }, attributes: { Full_Name: 'Julian A. McPhee University Union', Facility: '65' } }] };
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Julian A. McPhee University Union');
  assert.equal(statusElement.textContent, 'Selected: Julian A. McPhee University Union (Building 65)');
  locationInput.value = 'Near the library entrance';
  inputHandler({ type: 'input' });
  assert.equal(overlay.graphics.length,0);
  assert.equal(locationInput.value, 'Near the library entrance');
  queryResult = { features: [] };
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(inputEvents, 2);
  assert.equal(statusElement.textContent, 'Off-campus? Type the location above.');
  assert.equal(queryCount,4);
  queryResult = null;
  await clickHandler({ detail: { mapPoint: point } });
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(inputEvents, 2);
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
  class GraphicsLayer { removeAll() {} add() {} }
  class Graphic {}
  const mapElement={hidden:true,map:{add(){}},async viewOnReady(){},
    addEventListener(_type,callback){handler=callback;}};
  const readinessElement={textContent:''},statusElement={textContent:''};
  const startup=initializeCampusMap({mapElement,locationInput:{addEventListener(){}},statusElement,readinessElement,
    loadSdk:async()=>({import:async id=>({
      '@arcgis/core/layers/FeatureLayer.js':FeatureLayer,
      '@arcgis/core/layers/GraphicsLayer.js':GraphicsLayer,
      '@arcgis/core/Graphic.js':Graphic,
    })[id]})});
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

test('point-query tolerance selects Engineering East when the exact polygon query misses', async () => {
  let handler, queries = [];
  class FeatureLayer {
    async load() {}
    async queryFeatures(query) {
      queries.push(query);
      return { features: query.distance === 5 ? [{
        attributes: { Full_Name: 'Engineering East', Facility: '20' },
        geometry: { rings: [[1, 2, 3]] },
      }] : [] };
    }
  }
  class GraphicsLayer { removeAll() {} add(graphic) { assert.deepEqual(graphic.symbol.color, [248, 224, 142, 0.72]); } }
  class Graphic { constructor(options) { Object.assign(this, options); } }
  const locationInput = { value: '', addEventListener() {}, dispatchEvent() {} };
  const statusElement = { textContent: '' }, readinessElement = { textContent: '' };
  await initializeCampusMap({
    mapElement: { hidden: true, map: { add() {} }, async viewOnReady() {},
      addEventListener(_type, callback) { handler = callback; } },
    locationInput, statusElement, readinessElement,
    loadSdk: async () => ({ import: async id => ({
      '@arcgis/core/layers/FeatureLayer.js': FeatureLayer,
      '@arcgis/core/layers/GraphicsLayer.js': GraphicsLayer,
      '@arcgis/core/Graphic.js': Graphic,
    })[id] }),
  });
  await handler({ detail: { mapPoint: { x: -120.66151663, y: 35.30032759, spatialReference: { wkid: 4326 } } } });
  assert.equal(queries.length, 2);
  assert.equal(queries[1].distance, 5);
  assert.equal(queries[1].units, 'meters');
  assert.equal(locationInput.value, 'Engineering East');
  assert.equal(statusElement.textContent, 'Selected: Engineering East (Building 20)');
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
