// Estilo de mapa "neon escuro" sobre o esquema OpenMapTiles (OpenFreeMap).

export const C = {
  bg: '#05060c',
  land: '#070913',
  water: '#081a33',
  waterLine: '#0d3a66',
  park: '#06140f',
  building: '#0c0f20',
  buildingTop: '#141a3a',
  minor: '#1a2140',
  minorGlow: '#2b3570',
  mid: '#3a2f8f',
  major: '#7b3cff',
  motorway: '#ff2bd6',
  label: '#8a93c9',
  labelHalo: '#05060c',
  place: '#c9cff5',
  route: '#00e5ff',
  routeCore: '#d9fbff',
  danger: '#ff2a3d',
};

const roadWidth = (base) => [
  'interpolate', ['exponential', 1.6], ['zoom'],
  10, base * 0.4,
  14, base * 1.2,
  17, base * 4,
  20, base * 14,
];

const cls = (...v) => ['match', ['get', 'class'], v, true, false];

export function neonStyle() {
  const font = ['Noto Sans Regular'];
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': C.bg } },
      {
        id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park',
        paint: { 'fill-color': C.park, 'fill-opacity': 0.9 },
      },
      {
        id: 'landcover-wood', type: 'fill', source: 'omt', 'source-layer': 'landcover',
        filter: cls('wood', 'grass'),
        paint: { 'fill-color': C.park, 'fill-opacity': 0.6 },
      },
      {
        id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water',
        paint: { 'fill-color': C.water },
      },
      {
        id: 'water-edge', type: 'line', source: 'omt', 'source-layer': 'water',
        paint: { 'line-color': C.waterLine, 'line-width': 1, 'line-blur': 1 },
      },
      {
        id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway',
        paint: { 'line-color': C.waterLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 3] },
      },
      {
        id: 'building-3d', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 14,
        paint: {
          'fill-extrusion-color': C.buildingTop,
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.85,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      // Brilho das vias (camada larga e borrada por baixo)
      {
        id: 'road-glow-major', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: cls('motorway', 'trunk', 'primary'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'class'], 'motorway', C.motorway, C.major],
          'line-width': roadWidth(3.2),
          'line-blur': ['interpolate', ['linear'], ['zoom'], 10, 2, 17, 10],
          'line-opacity': 0.35,
        },
      },
      {
        id: 'road-minor', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: cls('minor', 'service', 'track'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.minor, 'line-width': roadWidth(1) },
      },
      {
        id: 'road-mid', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: cls('secondary', 'tertiary'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.mid, 'line-width': roadWidth(1.4) },
      },
      {
        id: 'road-major', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: cls('primary', 'trunk'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.major, 'line-width': roadWidth(1.7) },
      },
      {
        id: 'road-motorway', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: cls('motorway'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.motorway, 'line-width': roadWidth(2) },
      },
      {
        id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: cls('rail', 'transit'),
        paint: { 'line-color': '#252a45', 'line-width': 1, 'line-dasharray': [3, 3] },
      },
      {
        id: 'road-label', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 14,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:pt'], ['get', 'name']],
          'text-font': font,
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 18, 14],
          'text-letter-spacing': 0.08,
          'text-transform': 'uppercase',
        },
        paint: { 'text-color': C.label, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.5 },
      },
      {
        id: 'place-label', type: 'symbol', source: 'omt', 'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['city', 'town', 'suburb', 'neighbourhood', 'village'], true, false],
        layout: {
          'text-field': ['coalesce', ['get', 'name:pt'], ['get', 'name']],
          'text-font': font,
          'text-size': ['match', ['get', 'class'], 'city', 16, 'town', 14, 12],
          'text-letter-spacing': 0.15,
          'text-transform': 'uppercase',
          'text-max-width': 8,
        },
        paint: { 'text-color': C.place, 'text-halo-color': C.labelHalo, 'text-halo-width': 2, 'text-opacity': 0.75 },
      },
    ],
  };
}

// Camadas da rota e dos radares, adicionadas por cima do mapa.
export function overlayLayers() {
  return [
    {
      id: 'route-glow', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': C.route, 'line-width': roadWidth(5), 'line-blur': ['interpolate', ['linear'], ['zoom'], 10, 4, 17, 16], 'line-opacity': 0.55 },
    },
    {
      id: 'route-line', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': C.route, 'line-width': roadWidth(2.2) },
    },
    {
      id: 'route-core', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': C.routeCore, 'line-width': roadWidth(0.7), 'line-opacity': 0.9 },
    },
    {
      id: 'dest', type: 'circle', source: 'dest',
      paint: {
        'circle-radius': 9, 'circle-color': C.bg,
        'circle-stroke-color': C.route, 'circle-stroke-width': 4, 'circle-blur': 0.1,
      },
    },
    {
      id: 'camera-glow', type: 'circle', source: 'cameras',
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 6, 17, 22], 'circle-color': C.danger, 'circle-blur': 1, 'circle-opacity': 0.7 },
    },
    {
      id: 'camera-dot', type: 'circle', source: 'cameras',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 17, 7],
        'circle-color': '#ffffff', 'circle-stroke-color': C.danger, 'circle-stroke-width': 2,
      },
    },
  ];
}
