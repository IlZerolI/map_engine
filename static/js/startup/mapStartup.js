const clean = (value) => String(value || '').trim();

export function selectMapStartupRoute({ googleApiKey = '', cesiumToken = '' } = {}) {
  return 'osm';
}

export async function loadPhotorealisticTileset(
  Cesium,
  { googleApiKey = '', cesiumToken = '' } = {},
) {
  return { tileset: null, route: 'osm', errors: [] };
}
