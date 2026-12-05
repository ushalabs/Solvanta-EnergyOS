// Deterministic static web export without loading local dotenv files.
const { spawnSync } = require('node:child_process');
const env = { ...process.env, EXPO_NO_DOTENV: '1' };
console.log('Export mode: static web routes (dotenv disabled)');
const result = spawnSync(process.execPath, [require.resolve('expo/bin/cli'), 'export', '--platform', 'web', '--max-workers', '1',
  '--output-dir', 'dist'], { env, stdio: 'inherit' });
if (result.error) { console.error('Unable to start Expo export'); process.exit(1); }
process.exit(result.status ?? 1);
