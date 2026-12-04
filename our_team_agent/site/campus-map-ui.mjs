import { initializeCampusMap } from './campus-map.mjs';

const form = document.querySelector('#report-form');
const mapElement = document.querySelector('#campus-map');
const locationInput = form?.elements.namedItem('location');
const statusElement = document.querySelector('#campus-map-status');
const readinessElement = document.querySelector('#campus-map-readiness');
let started = false;

function startWhenVisible() {
  if (started || form?.hidden || !mapElement || !locationInput || !statusElement || !readinessElement) return;
  started = true;
  void initializeCampusMap({ mapElement, locationInput, statusElement, readinessElement }).catch(() => {
    mapElement.hidden = true;
    readinessElement.textContent = 'Building picker unavailable — type the location above.';
    statusElement.textContent = 'Campus map unavailable. Enter a location in the text field above.';
  });
}

if (form) {
  new MutationObserver(startWhenVisible).observe(form, { attributes: true, attributeFilter: ['hidden'] });
  startWhenVisible();
}
