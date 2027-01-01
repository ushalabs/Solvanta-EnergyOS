import { variants } from '../src/local/engines/plans';
import type { Snapshot } from '../src/local/engines/forecast';

// 10 kWh battery and 4 kW solar in every hour, limited by a 4.5 kW inverter.
const snapshot = {
  plant: {
    nominal_kwh: 10, usable_kwh: 8, initial_soc: 100, reserve_soc: 20, charge_kw: 5, discharge_kw: 5,
    round_trip_efficiency: 0.9, grid_import_kw: 5, grid_export_kw: 0, generator_kw: 0,
    generator_min_minutes: 0, fuel_l_kwh: 0,
  },
  appliances: [],
  pv: { inverter_kw: 4.5, source: 'test', timeline: Array.from({ length: 24 }, () => ({ ac_kw: 4 })) },
  options: { outages: [], use_generator: false },
} as unknown as Snapshot;

test('builds the three plan variants without changing the original', () => {
  const before = JSON.stringify(snapshot);
  const [current, battery, solar] = variants(snapshot);

  expect(current.snapshot).toEqual(snapshot);
  expect(battery.snapshot.plant.nominal_kwh).toBeCloseTo(15);
  expect(battery.snapshot.plant.usable_kwh).toBeCloseTo(12);
  // 4 kW + 25% is 5 kW, but the inverter allows only 4.5 kW.
  expect(solar.snapshot.pv.timeline[0].ac_kw).toBeCloseTo(4.5);
  expect(JSON.stringify(snapshot)).toBe(before);
});
