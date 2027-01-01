import { compareResilience } from '../src/local/engines/resilience';
import type { Snapshot } from '../src/local/engines/forecast';

const load = (id: string, watts: number, start: number, critical: boolean) => ({
  id, name: id, rated_power_w: watts, priority: critical ? 'critical' : 'low', critical,
  flexible: false, required_runtime_min: 60, earliest_min: start, latest_min: start + 60,
  interruptible: false, max_interruptions: 0, selected: true,
});

// 1 kWh battery, no solar, grid off all day: a 4 kW ordinary load runs first,
// then a 1 kW critical load needs the battery later.
const snapshot = {
  plant: {
    nominal_kwh: 1, usable_kwh: 1, initial_soc: 100, reserve_soc: 0, charge_kw: 5, discharge_kw: 5,
    round_trip_efficiency: 1, grid_import_kw: 5, grid_export_kw: 0, generator_kw: 0,
    generator_min_minutes: 0, fuel_l_kwh: 0,
  },
  appliances: [load('heater', 4000, 0, false), load('medical', 1000, 600, true)],
  pv: { timeline: Array.from({ length: 24 }, () => ({ ac_kw: 0 })) },
  options: { outages: [{ start_min: 0, end_min: 1440 }], use_generator: false },
} as unknown as Snapshot;

test('critical reserve keeps battery energy for the later critical load', () => {
  const result = compareResilience(snapshot);
  expect(result.baseline.summary.unserved_critical_kwh).toBeCloseTo(1);
  expect(result.optimized.summary.unserved_critical_kwh).toBeCloseTo(0);
  expect(result.critical_energy_saved_kwh).toBeCloseTo(1);
  expect(result.candidate_selected).toBe(true);
});

//Explanation:
// Makes one appliance that runs for 60 minutes.
// Small battery, no solar, grid off all day.
// With reserve, the battery is kept for the medical load.
// Normal rule: 1 kWh critical demand is not supplied.
// Reserve rule: all critical demand is supplied.
