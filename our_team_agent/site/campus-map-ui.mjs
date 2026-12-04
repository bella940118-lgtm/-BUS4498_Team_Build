import { initializeCampusMap } from './campus-map.mjs';

const form = document.querySelector('#report-form');
const mapElement = document.querySelector('#campus-map');
const locationInput = form?.elements.namedItem('location');
const statusElement = document.querySelector('#campus-map-status');
let started = false;

function startWhenVisible() {
  if (started || form?.hidden || !mapElement || !locationInput || !statusElement) return;
  started = true;
  void initializeCampusMap({ mapElement, locationInput, statusElement }).catch(() => {
    mapElement.hidden = true;
    statusElement.textContent = 'Campus map unavailable. Enter a location in the text field above.';
  });
}

if (form) {
  new MutationObserver(startWhenVisible).observe(form, { attributes: true, attributeFilter: ['hidden'] });
  startWhenVisible();
}
