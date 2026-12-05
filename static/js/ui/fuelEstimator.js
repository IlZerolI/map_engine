/**
 * Fuel / Charge Cost Estimator
 *
 * Estimates fuel consumption and cost along a route using
 * real elevation data and vehicle efficiency parameters.
 */

import { fetchElevations } from './elevationProfile.js';

const VEHICLE_PRESETS = {
  'sedan-gas': { type: 'fuel', efficiency: 7.5, unit: 'L', fuelType: 'gasoline', weight: 1500 },
  'suv-gas': { type: 'fuel', efficiency: 10.0, unit: 'L', fuelType: 'gasoline', weight: 2000 },
  'truck-diesel': { type: 'fuel', efficiency: 12.0, unit: 'L', fuelType: 'diesel', weight: 3500 },
  'hybrid': { type: 'fuel', efficiency: 4.5, unit: 'L', fuelType: 'gasoline', weight: 1400 },
  'ev-sedan': { type: 'charge', efficiency: 15.0, unit: 'kWh', fuelType: 'electricity', weight: 1800 },
  'ev-suv': { type: 'charge', efficiency: 20.0, unit: 'kWh', fuelType: 'electricity', weight: 2200 },
  'motorcycle': { type: 'fuel', efficiency: 4.0, unit: 'L', fuelType: 'gasoline', weight: 200 },
  'bicycle': { type: 'human', efficiency: 0, unit: 'kcal', fuelType: 'human', weight: 80 },
  'electric-bike': { type: 'charge', efficiency: 1.5, unit: 'kWh', fuelType: 'electricity', weight: 25 },
};

const DEFAULT_PRICES = {
  gasoline: 3.50,
  diesel: 3.80,
  electricity: 0.13,
};

const GRAVITY = 9.81; // m/s²
const AIR_DENSITY = 1.225; // kg/m³
const DRAG_COEFFICIENT = 0.3;
const FRONTAL_AREA = 2.2; // m²

/**
 * Estimate fuel/charge cost along a route with real elevation data.
 */
export async function estimateFuelCost(points, vehiclePreset = 'sedan-gas', options = {}) {
  const vehicle = VEHICLE_PRESETS[vehiclePreset] || VEHICLE_PRESETS['sedan-gas'];
  const fuelPrice = options.fuelPrice || DEFAULT_PRICES[vehicle.fuelType] || 3.50;
  const weatherFactor = options.weatherFactor || 1.0;

  if (!Array.isArray(points) || points.length < 2) {
    return { totalDistance: 0, consumption: 0, cost: 0, unit: vehicle.unit, elevationGain: 0, elevationLoss: 0, segments: [] };
  }

  // Fetch real elevation data
  let elevations;
  try {
    elevations = await fetchElevations(points);
  } catch {
    elevations = points.map(() => 0);
  }

  let totalDistance = 0;
  let elevationGain = 0;
  let elevationLoss = 0;
  let consumption = 0;
  const segments = [];

  for (let i = 1; i < points.length; i++) {
    const distKm = haversineKm(points[i - 1], points[i]);
    const distM = distKm * 1000;
    totalDistance += distKm;

    const elevDiff = (elevations[i] ?? 0) - (elevations[i - 1] ?? 0);
    if (elevDiff > 0) elevationGain += elevDiff;
    else elevationLoss += Math.abs(elevDiff);

    // Physics-based consumption model
    const mass = vehicle.weight;
    const speedMs = (options.avgSpeedKmh || 50) / 3.6;
    const speedKmh = speedMs * 3.6;

    // Rolling resistance
    const rollingForce = 0.01 * mass * GRAVITY; // Crr ≈ 0.01
    const rollingWork = rollingForce * distM;

    // Aerodynamic drag
    const dragForce = 0.5 * AIR_DENSITY * DRAG_COEFFICIENT * FRONTAL_AREA * speedMs * speedMs;
    const dragWork = dragForce * distM;

    // Gravitational (elevation)
    const gravWork = mass * GRAVITY * elevDiff; // positive = climbing

    // Total energy (Joules)
    const totalWork = rollingWork + dragWork + gravWork;
    // Convert to fuel/charge: assume 30% drivetrain efficiency for ICE, 85% for EV
    const efficiency = vehicle.type === 'charge' ? 0.85 : 0.30;
    const energyKwh = totalWork / (3.6e6); // J to kWh
    const fuelEnergy = vehicle.type === 'charge' ? energyKwh : energyKwh / 0.30; // ICE: 1L gasoline ≈ 9.5 kWh

    let segmentConsumption;
    if (vehicle.type === 'charge') {
      segmentConsumption = fuelEnergy / efficiency;
    } else {
      // 1 liter of gasoline ≈ 9.5 kWh of energy
      segmentConsumption = fuelEnergy / 9.5;
    }

    // Weather adjustment
    segmentConsumption *= (2 - weatherFactor); // worse weather = more consumption

    // Base efficiency adjustment (manufacturer spec vs physics)
    const specConsumption = (vehicle.efficiency / 100) * distKm;
    const blended = (segmentConsumption + specConsumption) / 2;

    consumption += blended;

    segments.push({
      index: i,
      distanceKm: Math.round(distKm * 100) / 100,
      elevationChange: Math.round(elevDiff),
      consumption: Math.round(blended * 1000) / 1000,
      grade: distM > 0 ? Math.round((elevDiff / distM) * 100 * 10) / 10 : 0,
    });
  }

  const cost = consumption * fuelPrice;

  return {
    totalDistance: Math.round(totalDistance * 10) / 10,
    consumption: Math.round(consumption * 100) / 100,
    cost: Math.round(cost * 100) / 100,
    unit: vehicle.unit,
    fuelType: vehicle.fuelType,
    elevationGain: Math.round(elevationGain),
    elevationLoss: Math.round(elevationLoss),
    fuelPrice,
    vehicle: vehiclePreset,
    segments,
    co2Kg: vehicle.fuelType === 'gasoline' ? Math.round(consumption * 2.31 * 100) / 100 : 0,
  };
}

export function getVehiclePresets() {
  return Object.keys(VEHICLE_PRESETS).map((key) => ({
    key,
    ...VEHICLE_PRESETS[key],
  }));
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
