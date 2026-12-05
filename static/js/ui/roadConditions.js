/**
 * Crowd-Sourced Road Condition Reporting
 *
 * Stores and retrieves road condition reports (potholes, closures, ice)
 * using localStorage with optional server sync.
 */

const STORAGE_KEY = 'map-engine-road-conditions';
const REPORT_TYPES = {
  pothole: { icon: '🕳️', label: 'Pothole', color: '#ef4444' },
  closure: { icon: '🚧', label: 'Road Closure', color: '#f97316' },
  ice: { icon: '🧊', label: 'Ice/Snow', color: '#3b82f6' },
  construction: { icon: '🔨', label: 'Construction', color: '#eab308' },
  flooding: { icon: '🌊', label: 'Flooding', color: '#06b6d4' },
  accident: { icon: '⚠️', label: 'Accident', color: '#dc2626' },
};

/**
 * Load all reports from localStorage.
 */
export function loadReports() {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

/**
 * Save reports to localStorage.
 */
function saveReports(reports) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(reports));
  } catch {
    // Storage full or unavailable
  }
}

/**
 * Add a road condition report.
 * @param {Object} report - { type, lat, lng, description?, severity? }
 * @returns {Object} The created report with id and timestamp
 */
export function addReport(report) {
  const reports = loadReports();
  const newReport = {
    id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: report.type || 'pothole',
    lat: report.lat,
    lng: report.lng,
    description: report.description || '',
    severity: report.severity || 'medium',
    timestamp: Date.now(),
    upvotes: 0,
    downvotes: 0,
  };
  reports.push(newReport);
  saveReports(reports);
  return newReport;
}

/**
 * Remove a report by id.
 */
export function removeReport(id) {
  const reports = loadReports().filter((r) => r.id !== id);
  saveReports(reports);
}

/**
 * Find reports near a coordinate.
 * @param {number} lat
 * @param {number} lng
 * @param {number} radiusKm
 * @returns {Array}
 */
export function findReportsNearby(lat, lng, radiusKm = 1) {
  const reports = loadReports();
  return reports.filter((r) => {
    const d = haversineKm({ lat, lng }, { lat: r.lat, lng: r.lng });
    return d <= radiusKm;
  }).map((r) => ({
    ...r,
    ...REPORT_TYPES[r.type],
    distanceKm: haversineKm({ lat, lng }, { lat: r.lat, lng: r.lng }),
  }));
}

/**
 * Upvote a report.
 */
export function upvoteReport(id) {
  const reports = loadReports();
  const report = reports.find((r) => r.id === id);
  if (report) {
    report.upvotes = (report.upvotes || 0) + 1;
    saveReports(reports);
  }
}

/**
 * Get report type info.
 */
export function getReportTypeInfo(type) {
  return REPORT_TYPES[type] || REPORT_TYPES.pothole;
}

/**
 * Get all report types.
 */
export function getReportTypes() {
  return Object.entries(REPORT_TYPES).map(([key, val]) => ({ key, ...val }));
}

function haversineKm(a, b) {
  const R = 6371.0088;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dPhi = p2 - p1;
  const dLambda = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dPhi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLambda / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
