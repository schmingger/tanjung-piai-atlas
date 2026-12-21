'use strict';

const byId = id => document.getElementById(id);
const status = byId('status');
const modeButtons = [...document.querySelectorAll('[data-mode]')];
let mode = 'combined';
let opacity = 0.75;
let map;
let metadata;
let transects;
let gaps;
let pickCanvas;
let selectedFeature;
let cameraBounds;
let ready = false;
let terrainFailed = false;
const canopySettings = {enabled: true, height: 60, epoch: 1};
const colors = {retreatStrong: '#b04511', retreat: '#f79a44', neutral: '#a0a7ae', advance: '#46afda', advanceStrong: '#1751a1'};

function notify(message, error = false) {
  status.hidden = !message;
  status.textContent = message;
  status.setAttribute('role', error ? 'alert' : 'status');
}

function applyMode() {
  modeButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.mode === mode));
  const showMangrove = mode !== 'movement';
  const showMovement = mode !== 'mangrove';
  byId('mangrove-legend').hidden = !showMangrove;
  byId('movement-legend').hidden = !showMovement;
  if (!ready) return;
  for (const layer of ['persistent', 'gain', 'loss']) map.setLayoutProperty(layer, 'visibility', showMangrove ? 'visible' : 'none');
  map.setLayoutProperty('flats', 'visibility', showMangrove && byId('flats').checked ? 'visible' : 'none');
  for (const layer of ['rates', 'gaps', 'waterline-2020', 'waterline-2025']) {
    map.setLayoutProperty(layer, 'visibility', showMovement ? 'visible' : 'none');
  }
  byId('opacity-value').textContent = `${Math.round(opacity * 100)}%`;
  map.setPaintProperty('persistent', 'raster-opacity', opacity);
  map.setPaintProperty('gain', 'raster-opacity', opacity * canopySettings.epoch);
  map.setPaintProperty('loss', 'raster-opacity', opacity * (1 - canopySettings.epoch));
  map.setPaintProperty('flats', 'raster-opacity', opacity * 0.8 * canopySettings.epoch);
  map.triggerRepaint();
}

function clearSelection() {
  selectedFeature = null;
  byId('inspector').hidden = true;
  if (ready) map.getSource('selection').setData({type: 'FeatureCollection', features: []});
}

function detailList(entries) {
  const list = document.createElement('dl');
  for (const [label, value] of entries) {
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    list.append(term, detail);
  }
  return list;
}

function paragraph(text, className = 'subtle') {
  const element = document.createElement('p');
  element.className = className;
  element.textContent = text;
  return element;
}

function inspectTransect(feature) {
  selectedFeature = feature;
  const properties = feature.properties;
  byId('selection-title').textContent = `Transect ${properties.Transect}`;
  const content = byId('selection-content');
  content.replaceChildren();
  const measured = properties.NSM !== null;
  if (measured) {
    content.append(paragraph(`${properties.NSM > 0 ? '+' : ''}${properties.NSM.toFixed(2)} m`, 'metric'));
    content.append(paragraph(properties.NSM < -1 ? 'Landward waterline movement' : properties.NSM > 1 ? 'Seaward waterline movement' : 'Near-zero mapped movement'));
  }
  content.append(detailList([
    ['Sector', properties.Sector],
    ['Annual rate', measured ? `${properties.EPR.toFixed(2)} m/year` : 'Unavailable'],
    ['2020 crossings', properties.hits_2020],
    ['2025 crossings', properties.hits_2025],
    ['Quality flag', properties.QC],
  ]));
  content.append(paragraph('21 Mar 2020 — 22 Aug 2025', 'tag'));
  content.append(paragraph(measured ? 'Apparent movement; uncorrected for tide.' : 'A usable, unique crossing pair was unavailable. This transect has no movement estimate.'));
  content.append(paragraph('Mangrove belt width · measurement pending'));
  byId('inspector').hidden = false;
  map.getSource('selection').setData(feature);
  if (innerWidth <= 650) {
    byId('legend-content').hidden = true;
    byId('legend-toggle').textContent = 'Show';
    byId('legend-toggle').setAttribute('aria-expanded', false);
  }
}

function inspectRaster(location) {
  if (!pickCanvas) return false;
  const radius = 6378137;
  const x = radius * location.lng * Math.PI / 180;
  const y = radius * Math.log(Math.tan(Math.PI / 4 + location.lat * Math.PI / 360));
  const [west, south, east, north] = metadata.mercator_bounds;
  if (x < west || x >= east || y <= south || y > north) return false;
  const column = Math.min(pickCanvas.width - 1, Math.floor((x - west) / (east - west) * pickCanvas.width));
  const row = Math.min(pickCanvas.height - 1, Math.floor((north - y) / (north - south) * pickCanvas.height));
  const pixel = pickCanvas.getContext('2d').getImageData(column, row, 1, 1).data;
  if (!pixel[3]) return false;
  const classes = {
    22: ['Persistent mangrove', 'Mangrove mapped in both 2020 and 2025.'],
    77: ['Potential mangrove gain', 'Non-mangrove in 2020; mangrove in 2025.'],
    165: ['Potential mangrove loss', 'Mangrove in 2020; non-mangrove in 2025.'],
  };
  const value = classes[pixel[0]];
  if (!value) return false;
  clearSelection();
  byId('selection-title').textContent = value[0];
  byId('selection-content').replaceChildren(paragraph(value[1], ''), paragraph('Classification comparison · 2020–2025', 'tag'), paragraph('Provisional mapped class. Validation is pending. This identifies a display cell; patch boundaries and patch areas have not been delineated.'));
  byId('inspector').hidden = false;
  return true;
}

function fitStudy() {
  const padding = {top: 20, right: 45, bottom: 30, left: innerWidth > 650 ? 305 : 25};
  const camera = map.cameraForBounds(cameraBounds, {padding, bearing: -8});
  map.easeTo({...camera, zoom: camera.zoom + 0.4, pitch: 60, bearing: -12, padding: 0,
    duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900});
}

function addRaster(name, filename, opacityValue) {
  map.addSource(name, {type: 'image', url: `${filename}?v=2`, coordinates: metadata.coordinates});
  map.addLayer({id: name, type: 'raster', source: name, paint: {'raster-opacity': opacityValue, 'raster-resampling': name === 'reference' ? 'linear' : 'nearest', 'raster-fade-duration': 0}});
}

async function readJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
  return response.json();
}

async function start() {
  try {
    if (!globalThis.maplibregl) throw new Error('The map library did not load.');
    [metadata, transects, gaps] = await Promise.all(['metadata.json', 'transects.geojson', 'gaps.geojson'].map(file => readJson(`${file}`)));
    const coordinates = metadata.coordinates;
    cameraBounds = [[coordinates[3][0] - 0.004, coordinates[3][1]], [coordinates[1][0] + 0.004, coordinates[1][1] + 0.005]];
    byId('coverage-count').textContent = `${metadata.usable} / ${metadata.total}`;
    byId('area-summary').replaceChildren(...detailList([
      ['2020 mapped mangrove', `${metadata.mangrove_2020_ha.toLocaleString()} ha`],
      ['2025 mapped mangrove', `${metadata.mangrove_2025_ha.toLocaleString()} ha`],
      ['Potential gain', `${metadata.mangrove_gain_ha.toLocaleString()} ha`],
      ['Potential loss', `${metadata.mangrove_loss_ha.toLocaleString()} ha`],
      ['Shared valid coverage', `${metadata.common_ha.toLocaleString()} ha`],
    ]).children);
    byId('quality-summary').replaceChildren(...detailList(Object.entries(metadata.quality)).children);
    const image = new Image();
    image.addEventListener('load', () => {
      pickCanvas = document.createElement('canvas');
      pickCanvas.width = image.naturalWidth;
      pickCanvas.height = image.naturalHeight;
      pickCanvas.getContext('2d', {willReadFrequently: true}).drawImage(image, 0, 0);
    });
    image.src = 'change.png';
    map = new maplibregl.Map({container: 'map', preserveDrawingBuffer: true, attributionControl: false, maxPitch: 75, maxZoom: 17,
      center: [103.49, 1.30], zoom: 12.7, pitch: 48, bearing: -8,
      style: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#264940'}}]}});
    map.addControl(new maplibregl.NavigationControl({visualizePitch: true}), 'top-right');
    map.addControl(new maplibregl.AttributionControl({compact: true, customAttribution: 'Contains modified Copernicus Sentinel data (2020, 2025)'}));
    map.addControl(new maplibregl.ScaleControl({maxWidth: 140, unit: 'metric'}), 'bottom-left');
    map.on('error', event => {
      if (event.sourceId === 'elevation' || String(event.error).includes('mapterhorn')) {
        if (!terrainFailed) {
          terrainFailed = true;
          map.setTerrain(null);
          byId('terrain-state').textContent = '· elevation unavailable';
        }
        return;
      }
      notify(`A map layer could not load. ${event.error?.message || 'Please reload the page.'}`, true);
    });
    map.on('load', () => {
      addRaster('reference', 'reference.png', 1);
      addRaster('flats', 'flats.png', opacity * 0.8);
      addRaster('persistent', 'persistent.png', opacity);
      addRaster('gain', 'gain.png', opacity);
      addRaster('loss', 'loss.png', 0);
      map.addSource('waterlines', {type: 'geojson', data: 'waterlines.geojson'});
      map.addLayer({id: 'waterline-2020', type: 'line', source: 'waterlines', filter: ['==', ['get', 'DSAS_date'], '03/21/2020'], paint: {'line-color': '#bcc3c7', 'line-width': 1.5, 'line-dasharray': [3, 2]}});
      map.addLayer({id: 'waterline-2025', type: 'line', source: 'waterlines', filter: ['==', ['get', 'DSAS_date'], '08/22/2025'], paint: {'line-color': '#d545b0', 'line-width': 1.8}});
      map.addSource('rates', {type: 'geojson', data: transects});
      map.addSource('gaps', {type: 'geojson', data: gaps});
      map.addLayer({id: 'gaps', type: 'line', source: 'gaps', paint: {'line-color': '#d2d5d5', 'line-width': 1.1, 'line-opacity': 0.8, 'line-dasharray': [2, 2]}});
      map.addLayer({id: 'rates', type: 'line', source: 'rates', paint: {'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 3], 'line-color': ['case', ['<=', ['get', 'NSM'], -10], colors.retreatStrong, ['<', ['get', 'NSM'], -1], colors.retreat, ['<=', ['get', 'NSM'], 1], colors.neutral, ['<=', ['get', 'NSM'], 50], colors.advance, colors.advanceStrong]}});
      map.addSource('selection', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
      map.addLayer({id: 'selection-halo', type: 'line', source: 'selection', paint: {'line-color': '#071e16', 'line-width': 7}});
      map.addLayer({id: 'selection', type: 'line', source: 'selection', paint: {'line-color': '#f4edc2', 'line-width': 3}});
      ready = true;
      applyMode();
      fitStudy();
      notify('');
      byId('export').disabled = false;
      map.addSource('elevation', {type: 'raster-dem', url: 'https://tiles.mapterhorn.com/tilejson.json', tileSize: 512, encoding: 'terrarium', attribution: '<a href="https://mapterhorn.com/attribution">Terrain © Mapterhorn</a>'});
      map.setTerrain({source: 'elevation', exaggeration: 1});
      map.on('sourcedata', event => {
        if (event.sourceId === 'elevation' && event.isSourceLoaded && !terrainFailed) byId('terrain-state').textContent = '· terrain enabled';
      });
      map.on('idle', () => {
        if (!terrainFailed && map.isSourceLoaded('elevation')) byId('terrain-state').textContent = '· terrain enabled';
      });
      setTimeout(() => {
        if (byId('terrain-state').textContent === '· elevation loading') {
          terrainFailed = true;
          map.setTerrain(null);
          byId('terrain-state').textContent = '· elevation unavailable';
        }
      }, 12000);
      const selector = document.createElement('select');
      selector.id = 'transect-picker';
      selector.setAttribute('aria-label', 'Inspect a transect');
      selector.append(new Option('Inspect a transect…', ''));
      const all = [...transects.features, ...gaps.features].sort((a, b) => a.properties.Transect - b.properties.Transect);
      all.forEach(feature => selector.append(new Option(`T${feature.properties.Transect} · ${feature.properties.Sector} · ${feature.properties.QC}`, feature.properties.Transect)));
      selector.addEventListener('change', () => {
        if (!selector.value) return;
        if (mode === 'mangrove') { mode = 'combined'; applyMode(); }
        inspectTransect(all.find(feature => feature.properties.Transect === Number(selector.value)));
      });
      byId('legend-content').append(selector);
      Promise.all([import('./canopy.js'), readJson('canopy.json')]).then(([module, data]) => {
        map.addLayer(module.createCanopyLayer(map, data.points, canopySettings), 'waterline-2020');
        byId('canopy-status').textContent = 'Synthetic crowns · synchronised with epoch slider';
      }).catch(error => {
        canopySettings.enabled = false;
        byId('canopy-toggle').checked = false;
        byId('canopy-status').textContent = `Canopy could not load. ${error.message}`;
      });
    });
    map.on('click', event => {
      if (!ready) return;
      if (mode !== 'mangrove') {
        const {x, y} = event.point;
        const hits = map.queryRenderedFeatures([[x - 7, y - 7], [x + 7, y + 7]], {layers: ['rates', 'gaps']});
        if (hits.length) {
          const hit = hits[0];
          const source = hit.layer.id === 'rates' ? transects.features : gaps.features;
          inspectTransect(source.find(feature => feature.properties.Transect === hit.properties.Transect));
          return;
        }
      }
      if (mode !== 'movement' && inspectRaster(event.lngLat)) return;
      clearSelection();
    });
    map.on('mousemove', event => {
      if (!ready) return;
      const hits = mode !== 'mangrove' && map.queryRenderedFeatures(event.point, {layers: ['rates', 'gaps']}).length;
      map.getCanvas().style.cursor = hits ? 'pointer' : '';
    });
  } catch (error) {
    notify(`The atlas could not start. ${error.message} Serve this folder through the included local server.`, true);
  }
}

modeButtons.forEach(button => button.addEventListener('click', () => {
  mode = button.dataset.mode;
  clearSelection();
  applyMode();
}));
byId('opacity').addEventListener('input', event => {opacity = Number(event.target.value) / 100; applyMode();});
byId('flats').addEventListener('change', applyMode);
byId('epoch').addEventListener('input', event => {
  const percentage = Number(event.target.value);
  canopySettings.epoch = percentage / 100;
  const label = percentage === 0 ? '2020 mapped cover' : percentage === 100 ? '2025 mapped cover' : `Illustrative transition · ${percentage}%`;
  byId('epoch-value').textContent = label;
  event.target.setAttribute('aria-valuetext', label);
  applyMode();
});
byId('canopy-toggle').addEventListener('change', event => {
  canopySettings.enabled = event.target.checked;
  byId('canopy-badge').hidden = !canopySettings.enabled;
  if (ready) map.triggerRepaint();
});
byId('canopy-height').addEventListener('input', event => {
  canopySettings.height = Number(event.target.value);
  byId('canopy-height-value').textContent = `${canopySettings.height} m (symbolic)`;
  if (ready) map.triggerRepaint();
});
byId('close-selection').addEventListener('click', clearSelection);
byId('home').addEventListener('click', () => {if (ready) fitStudy();});
byId('legend-toggle').addEventListener('click', event => {
  const content = byId('legend-content');
  content.hidden = !content.hidden;
  event.target.textContent = content.hidden ? 'Show' : 'Hide';
  event.target.setAttribute('aria-expanded', !content.hidden);
});
byId('evidence-button').addEventListener('click', () => byId('evidence').showModal());
byId('close-evidence').addEventListener('click', () => byId('evidence').close());
byId('export').addEventListener('click', () => {
  if (!ready) return;
  map.once('render', () => {
    const canvas = document.createElement('canvas');
    const original = map.getCanvas();
    canvas.width = original.width;
    canvas.height = original.height + 105;
    const context = canvas.getContext('2d');
    context.fillStyle = '#09251c'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(original, 0, 0);
    context.fillStyle = '#f1f0de'; context.font = '20px sans-serif';
    context.fillText(`Tanjung Piai Atlas · ${modeButtons.find(button => button.dataset.mode === mode).textContent} · 2020–2025 pilot`, 20, original.height + 30);
    context.font = '14px sans-serif';
    context.fillText(`${byId('epoch-value').textContent} · Apparent movement uncorrected for tide · Background 30 Jun 2025`, 20, original.height + 56);
    context.fillText(`Contains modified Copernicus Sentinel data (2020, 2025) · Terrain © Mapterhorn${canopySettings.enabled ? ' · Illustrative 3D canopy; synthetic heights' : ''}`, 20, original.height + 80);
    const link = document.createElement('a'); link.download = `tanjung-piai-${mode}.png`; link.href = canvas.toDataURL(); link.click();
  });
  map.triggerRepaint();
});
start();
