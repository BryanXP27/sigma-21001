const BASE = process.env.API_BASE || 'http://127.0.0.1:3002/api';

const users = ['direccion', 'subdireccion', 'pip', 'oficina', 'docente', 'auxiliar', 'apoderado'];

const reports = '/reports?from=2026-11-01&to=2026-11-10&section=3A&mode=students';
const reportsStaff = '/reports?from=2026-11-01&to=2026-11-10&mode=staff';

const endpointsByRole = {
  direccion: ['/sections', '/students', '/attendance?sectionId=3A&date=2026-11-10', '/personnel', '/personnel/logs?date=2026-11-10', '/guardians', '/alerts', '/futs', reports, reportsStaff, '/reports/archives', '/calendar', '/calendar/terms', '/credentials?type=students', '/credentials?type=staff', '/users', '/audit', '/config'],
  subdireccion: ['/sections', '/students', '/personnel', '/personnel/logs?date=2026-11-10', '/guardians', '/alerts', '/futs', reports, '/reports/archives', '/calendar', '/credentials?type=students', '/users', '/audit', '/config'],
  pip: ['/sections', '/students', '/personnel', '/alerts', '/futs', reports, '/calendar', '/credentials?type=students', '/users'],
  oficina: ['/sections', '/students', '/personnel', '/personnel/logs?date=2026-11-10', '/guardians', '/alerts', '/futs', reports, '/calendar', '/credentials?type=students', '/users', '/audit'],
  docente: ['/sections', '/students', '/attendance?sectionId=3A&date=2026-11-10', '/alerts', '/futs', reports, '/calendar'],
  auxiliar: ['/sections', '/students', '/attendance?sectionId=3A&date=2026-11-10', '/alerts', '/futs', reports, '/calendar'],
  apoderado: ['/family/overview'],
};

let failures = 0;

async function login(username) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Sigma2026' }),
  });
  if (!res.ok) throw new Error(`login ${username}: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()).token;
}

for (const username of users) {
  let token;
  try {
    token = await login(username);
    console.log(`\n🔐 ${username}: login OK`);
  } catch (err) {
    failures++;
    console.log(`\n❌ ${username}: ${err.message}`);
    continue;
  }

  for (const path of endpointsByRole[username] || []) {
    try {
      const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        const size = Array.isArray(data) ? `${data.length} items` : typeof data === 'object' ? 'objeto' : String(data);
        console.log(`  ✅ GET ${path} -> ${res.status} (${size})`);
      } else {
        failures++;
        console.log(`  ❌ GET ${path} -> ${res.status} ${await res.text()}`);
      }
    } catch (err) {
      failures++;
      console.log(`  ❌ GET ${path} -> ${err.message}`);
    }
  }
}

console.log(`\n${failures === 0 ? '🎉 Todos los endpoints respondieron correctamente.' : `⚠️ ${failures} fallos.`}`);
process.exitCode = failures === 0 ? 0 : 1;
