export const BUILDINGS_LAYER_URL = 'https://services6.arcgis.com/2p89s65aBU4qN9v4/arcgis/rest/services/Building_Footprints/FeatureServer/44';
// Initial extent from the Cal Poly Interactive Map WebMap (Web Mercator).
export const CAMPUS_EXTENT = {
  type: 'extent', xmin: -13432751.375470314, ymin: 4203973.025551711,
  xmax: -13430233.730851106, ymax: 4205697.636002441,
  spatialReference: { wkid: 102100 },
};

export function officialBuildingName(attributes) {
  const fullName = typeof attributes?.Full_Name === 'string' ? attributes.Full_Name.trim() : '';
  const value = fullName || attributes?.RefName;
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 240) : '';
  return /^\d+[a-z]?$/i.test(name) ? '' : name;
}

export function pickBuilding(attributes, locationInput, statusElement) {
  const name = officialBuildingName(attributes);
  if (!name) return false;
  locationInput.value = name;
  locationInput.dispatchEvent(new Event('input', { bubbles: true }));
  const number = String(attributes?.Facility || '').trim();
  statusElement.textContent = number ? `Selected: ${name} (Building ${number})`
    : `Selected: ${name}`;
  return true;
}

export function loadArcGIS() {
  if (globalThis.$arcgis?.import) return Promise.resolve(globalThis.$arcgis);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = 'https://js.arcgis.com/5.1/';
    const timer = setTimeout(() => reject(new Error('Campus map timed out')), 15000);
    script.onload = () => {
      clearTimeout(timer);
      globalThis.$arcgis?.import ? resolve(globalThis.$arcgis) : reject(new Error('Campus map SDK unavailable'));
    };
    script.onerror = () => { clearTimeout(timer); reject(new Error('Campus map SDK unavailable')); };
    document.head.append(script);
  });
}

export async function initializeCampusMap({mapElement, locationInput, statusElement, readinessElement, loadSdk = loadArcGIS}) {
  readinessElement.textContent = 'Loading campus building list…';
  statusElement.textContent = 'You can always type a location above.';
  const sdk = await loadSdk();
  const FeatureLayer = await sdk.import('@arcgis/core/layers/FeatureLayer.js');
  const GraphicsLayer = await sdk.import('@arcgis/core/layers/GraphicsLayer.js');
  const Graphic = await sdk.import('@arcgis/core/Graphic.js');
  const buildings = new FeatureLayer({
    url: BUILDINGS_LAYER_URL,
    outFields: ['Facility', 'RefName', 'Full_Name'],
    popupEnabled: false,
    renderer: { type: 'simple', symbol: { type: 'simple-fill', color: [21, 71, 52, 0.25],
      outline: { color: [21, 71, 52, 0.9], width: 1 } } },
  });
  const selectionLayer = new GraphicsLayer({ popupEnabled: false, listMode: 'hide' });
  mapElement.inert = true;
  mapElement.hidden = false;
  await mapElement.viewOnReady();
  mapElement.constraints = {
    geometry: { ...CAMPUS_EXTENT }, minZoom: 16, maxZoom: 20, rotationEnabled: false,
  };
  mapElement.extent = { ...CAMPUS_EXTENT };
  await buildings.load();
  mapElement.map.add(buildings);
  mapElement.map.add(selectionLayer);
  let clickSequence = 0, settingLocation = false;
  locationInput.addEventListener('input', () => {
    if (settingLocation) return;
    selectionLayer.removeAll();
    statusElement.textContent = 'Click a building to fill Location, or type a location above.';
  });
  mapElement.addEventListener('arcgisViewClick', async event => {
    const sequence = ++clickSequence;
    try {
      const point = event.detail?.mapPoint || mapElement.toMap(event.detail);
      if (!point) throw new Error('Map click has no location');
      const query = {
        geometry: point, spatialRelationship: 'intersects',
        outFields: ['Facility', 'RefName', 'Full_Name'], returnGeometry: true,
      };
      const exact = await buildings.queryFeatures(query);
      let features = exact.features || [];
      if (!features.some(graphic => officialBuildingName(graphic.attributes))) {
        const nearby = await buildings.queryFeatures({ ...query, distance: 5, units: 'meters' });
        features = nearby.features || [];
      }
      if (sequence !== clickSequence) return;
      const feature = features.find(graphic => officialBuildingName(graphic.attributes));
      if (feature) {
        settingLocation = true;
        try { pickBuilding(feature.attributes, locationInput, statusElement); }
        finally { settingLocation = false; }
        selectionLayer.removeAll();
        if (feature.geometry) selectionLayer.add(new Graphic({
          geometry: feature.geometry,
          symbol: { type: 'simple-fill', color: [248, 224, 142, 0.72],
            outline: { color: [21, 71, 52, 1], width: 2.5 } },
        }));
      } else if (features.length) {
        selectionLayer.removeAll();
        statusElement.textContent = 'That building has no name on the campus map. Type the location above.';
      } else {
        selectionLayer.removeAll();
        statusElement.textContent = 'Off-campus? Type the location above.';
      }
    } catch {
      if (sequence !== clickSequence) return;
      readinessElement.textContent = 'Building picker unavailable — type the location above.';
      statusElement.textContent = 'Could not check that building. Type the location above.';
      mapElement.inert = true;
    }
  });
  mapElement.inert = false;
  readinessElement.textContent = 'Building list ready';
  statusElement.textContent = 'Click a building to fill Location, or type a location above.';
}
