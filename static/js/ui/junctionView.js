/**
 * Junction View
 *
 * Generates simplified 2D junction diagrams for complex interchanges.
 * Uses turn direction data to render a visual lane guidance overlay.
 */

/**
 * Generate a junction diagram from turn data.
 * @param {Object} turn - { turnType, instruction, lat, lng }
 * @param {Object} prevPoint - Previous route point
 * @param {Object} nextPoint - Next route point
 * @returns {Object} Junction diagram data
 */
export function generateJunctionDiagram(turn, prevPoint, nextPoint) {
  const turnAngles = {
    'straight': 0,
    'slight-left': -15,
    'slight-right': 15,
    'left': -45,
    'right': 45,
    'sharp-left': -90,
    'sharp-right': 90,
    'arrive': 0,
  };

  const angle = turnAngles[turn.turnType] || 0;
  const isLeft = angle < 0;
  const isRight = angle > 0;

  // Generate lane arrows
  const lanes = [];
  const numLanes = Math.abs(angle) > 45 ? 3 : 2;

  for (let i = 0; i < numLanes; i++) {
    lanes.push({
      index: i,
      direction: i === 0 ? 'left' : (i === numLanes - 1 ? 'right' : 'straight'),
      highlighted: (isLeft && i === 0) || (isRight && i === numLanes - 1) || (!isLeft && !isRight),
      arrow: getArrowSvg(i === 0 ? 'left' : (i === numLanes - 1 ? 'right' : 'straight')),
    });
  }

  return {
    turnType: turn.turnType,
    instruction: turn.instruction,
    angle,
    lanes,
    hasJunction: Math.abs(angle) >= 25,
  };
}

function getArrowSvg(direction) {
  switch (direction) {
    case 'left': return '←';
    case 'right': return '→';
    case 'straight': return '↑';
    default: return '↑';
  }
}

/**
 * Determine if a junction view should be shown.
 * Show for turns > 25 degrees at intersections.
 */
export function shouldShowJunctionView(turn) {
  const majorTurns = new Set(['left', 'right', 'sharp-left', 'sharp-right']);
  return majorTurns.has(turn.turnType);
}

/**
 * Render junction view as an SVG string.
 */
export function renderJunctionSvg(diagram, width = 200, height = 150) {
  const { lanes, instruction } = diagram;
  const laneWidth = width / lanes.length;

  let svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<rect width="${width}" height="${height}" fill="#1a1a2e" rx="8"/>`;

  // Draw road
  svg += `<rect x="${width * 0.1}" y="${height * 0.6}" width="${width * 0.8}" height="${height * 0.15}" fill="#333" rx="4"/>`;

  // Draw lanes
  lanes.forEach((lane, i) => {
    const x = width * 0.1 + i * laneWidth * 0.8 / lanes.length;
    const w = (width * 0.8) / lanes.length;
    const color = lane.highlighted ? '#3b82f6' : '#555';
    svg += `<rect x="${x}" y="${height * 0.6}" width="${w}" height="${height * 0.15}" fill="${color}" opacity="0.6" rx="2"/>`;
    svg += `<text x="${x + w / 2}" y="${height * 0.7}" text-anchor="middle" fill="white" font-size="16">${lane.arrow}</text>`;
  });

  // Instruction text
  svg += `<text x="${width / 2}" y="${height * 0.3}" text-anchor="middle" fill="white" font-size="12" font-weight="bold">${instruction}</text>`;

  svg += '</svg>';
  return svg;
}
