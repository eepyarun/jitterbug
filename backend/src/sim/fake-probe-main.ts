// Standalone simulated probe (npm run sim:probe). Point the collector at it with TARGET_HOST=127.0.0.1 to exercise the "live" code path.
import '../config.js';
import { FakeProbe } from './fake-probe.js';

const port = Number(process.env.TARGET_PORT ?? 7700) || 7700;
const host = process.env.SIM_BIND ?? '127.0.0.1';
const probe = new FakeProbe({ host, port, log: (m) => console.log(m) });
probe.listen(false).then((p) => {
  console.log(`jitterbug simulated probe (SYNTHETIC data) listening on ${host}:${p} (wire protocol v1)`);
}).catch((e) => { console.error(`cannot listen on ${host}:${port}: ${e.message}`); process.exit(1); });
const stop = () => { void probe.close().then(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
