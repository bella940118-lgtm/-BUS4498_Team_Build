import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { BUILDINGS_LAYER_URL, CAMPUS_EXTENT, officialBuildingName, initializeCampusMap } from '../site/campus-map.mjs';

test('official campus building click fills editable Location with the canonical name', async () => {
  let layer, clickHandler, inputEvents = 0, hitResults;
  class FeatureLayer {
    constructor(options) { this.options = options; layer = this; }
    async load() { return this; }
  }
  const mapElement = {
    hidden: true,
    map: { add(value) { assert.equal(value, layer); } },
    async viewOnReady() {},
    addEventListener(type, handler) { assert.equal(type, 'arcgisViewClick'); clickHandler = handler; },
    async hitTest(_point, options) {
      assert.equal(options.include, layer);
      return { results: hitResults };
    },
  };
  const locationInput = { value: '', dispatchEvent(event) { assert.equal(event.type, 'input'); inputEvents++; } };
  const statusElement = { textContent: '' };
  await initializeCampusMap({ mapElement, locationInput, statusElement,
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
  hitResults = [{ graphic: { layer, attributes: {
    Full_Name: '  Robert E. Kennedy Library  ', RefName: 'Kennedy Library', Facility: '35',
  } } }];
  await clickHandler({ detail: { x: 10, y: 20 } });
  assert.equal(locationInput.value, 'Robert E. Kennedy Library');
  assert.equal(inputEvents, 1);
  assert.match(statusElement.textContent, /Building 35/);
  locationInput.value = 'Near the library entrance';
  assert.equal(locationInput.value, 'Near the library entrance');
  hitResults = [];
  await clickHandler({ detail: { x: 30, y: 40 } });
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(inputEvents, 1);
  assert.equal(statusElement.textContent, 'Off-campus? Type the location above.');
  hitResults = [{ graphic: { layer: { id: 'basemap' }, attributes: { Full_Name: 'Off-campus place' } } }];
  await clickHandler({ detail: { x: 50, y: 60 } });
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.equal(inputEvents, 1);
  assert.equal(statusElement.textContent, 'Off-campus? Type the location above.');
  assert.equal(officialBuildingName({ RefName: 'University Union' }), 'University Union');
  assert.equal(officialBuildingName({ RefName: '42P' }), '');
});

test('map load failure leaves the plain-text Location field usable', async () => {
  const source = readFileSync(new URL('../site/campus-map-ui.mjs', import.meta.url), 'utf8')
    .replace("import { initializeCampusMap } from './campus-map.mjs';", '');
  const locationInput = { value: 'Near the library entrance' };
  const form = { hidden: false, elements: { namedItem: name => name === 'location' ? locationInput : null } };
  const mapElement = { hidden: false };
  const statusElement = { textContent: '' };
  runInNewContext(source, {
    document: { querySelector: selector => ({ '#report-form': form, '#campus-map': mapElement,
      '#campus-map-status': statusElement })[selector] },
    MutationObserver: class { observe() {} },
    initializeCampusMap: async () => { throw new Error('ArcGIS unavailable'); },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(mapElement.hidden, true);
  assert.equal(locationInput.value, 'Near the library entrance');
  assert.match(statusElement.textContent, /Enter a location in the text field/);
});
