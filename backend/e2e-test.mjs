import { randomUUID } from 'node:crypto';

const BASE = process.env.API_BASE || 'http://127.0.0.1:3002/api';
let failures = 0;
let passed = 0;

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

function check(label, result, ok = (r) => r.status >= 200 && r.status < 300) {
  if (ok(result)) {
    passed++;
    console.log(`  ✅ ${label} -> ${result.status}`);
  } else {
    failures++;
    console.log(`  ❌ ${label} -> ${result.status} ${JSON.stringify(result.data)}`);
  }
  return result.data;
}

async function login(username) {
  const r = await call('POST', '/auth/login', null, { username, password: 'Sigma2026' });
  if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
}

const direccion = await login('direccion');
const docente = await login('docente');
const estudiante = '00000000012001';
const suffix = String(Date.now()).slice(-13);
const testStudentCode = `9${suffix}`;
const testUserName = `prueba_${suffix}`;

console.log('\n📋 Asistencia');
const event = {
  clientEventId: randomUUID(),
  sectionId: '3A',
  studentId: estudiante,
  date: '2026-12-04',
  status: 'present',
  source: 'manual',
  recordedAt: new Date().toISOString(),
};
const created = check('Registrar asistencia manual', await call('POST', '/attendance', docente, event));
check('Reenvío idempotente (mismo clientEventId)', await call('POST', '/attendance', docente, event), (r) => r.status === 201 && r.data.id === created.id);

const sync = check('Sincronizar cola offline (2 eventos)', await call('POST', '/attendance/sync', docente, {
  events: [
    { ...event, clientEventId: randomUUID(), studentId: '00000000012002', date: '2026-12-03', status: 'late' },
    { ...event, clientEventId: randomUUID(), studentId: '00000000012003', date: '2026-12-03', status: 'absent' },
  ],
}));
check('Cola guardada', { status: sync.results.every((r) => r.outcome === 'saved') ? 200 : 500, data: sync });

const day = check('Consulta de asistencia', await call('GET', '/attendance?sectionId=3A&date=2026-12-04', docente));
check('Registro visible', { status: day.records.some((r) => r.studentId === estudiante) ? 200 : 500, data: day.records.length });

console.log('\n🚪 Cierre de jornada y alertas');
const close = check('Cerrar jornada 3A 2026-12-07', await call('POST', '/attendance/sessions/3A/close', direccion, { date: '2026-12-07' }));
console.log(`     ausencias creadas: ${close.absencesCreated}, alertas: ${close.alertsCreated}`);
check('Reabrir jornada', await call('POST', '/attendance/sessions/3A/reopen', direccion, { date: '2026-12-07' }));
check('Cerrar de nuevo', await call('POST', '/attendance/sessions/3A/close', direccion, { date: '2026-12-07' }));

const alerts = check('Listar alertas', await call('GET', '/alerts', direccion));
check('Alertas generadas', { status: alerts.length > 0 ? 200 : 500, data: alerts.length });
if (alerts.length > 0) {
  const alertId = alerts[0].id;
  check('Preparar alerta (notify)', await call('POST', `/alerts/${alertId}/notify`, direccion));
  check('Cambiar estado de alerta', await call('PATCH', `/alerts/${alertId}/status`, direccion, { status: 'Resuelta' }));
}

console.log('\n📝 FUT');
const fut = check('Crear FUT', await call('POST', '/futs', docente, {
  student_id: estudiante,
  fut_date: '2026-12-07',
  ref: `FUT-TEST-${suffix}`,
  reason: 'Prueba de flujo completo',
}));
if (fut?.id) {
  check('Resolver FUT', await call('PATCH', `/futs/${fut.id}/resolve`, direccion, { result: 'Aprobada' }));
  check('Eliminar FUT', await call('DELETE', `/futs/${fut.id}`, direccion));
}

console.log('\n📊 Reportes');
check('Generar reporte de estudiantes', await call('GET', '/reports?from=2026-12-01&to=2026-12-07&section=3A&mode=students', direccion));
check('Generar reporte de personal', await call('GET', '/reports?from=2026-12-01&to=2026-12-07&mode=staff', direccion));
const archive = check('Archivar reporte', await call('POST', '/reports/archive', direccion, {
  title: `Reporte de prueba ${suffix}`,
  kind: 'students',
  from_date: '2026-12-01',
  to_date: '2026-12-07',
  headers: ['Estudiante', 'Faltas'],
  rows: [['Valeria Quispe Rojas', 1]],
}));
check('Listar archivos', await call('GET', '/reports/archives', direccion));
if (archive?.id) {
  check('Descargar archivo', await call('GET', `/reports/archives/${archive.id}`, direccion));
}

console.log('\n📅 Calendario');
check('Marcar día no lectivo', await call('PUT', '/calendar/2026-12-11', direccion, { school_date: '2026-12-11', lective: false, reason: 'Prueba' }));
check('Consultar día', await call('GET', '/calendar/2026-12-11', direccion));
check('Eliminar día', await call('DELETE', '/calendar/2026-12-11', direccion));

console.log('\n⚙️ Configuración');
check('Actualizar umbral', await call('POST', '/config', direccion, { threshold: '4' }));
const cfg = check('Leer configuración', await call('GET', '/config', direccion));
const threshold = Array.isArray(cfg) ? cfg.find((c) => c.key === 'threshold')?.value : cfg?.threshold;
check('Umbral actualizado', { status: String(threshold) === '4' ? 200 : 500, data: threshold });
check('Restaurar umbral', await call('POST', '/config', direccion, { threshold: '3' }));

console.log('\n🪪 Credenciales y acceso familiar');
const reissue = check('Reemitir carné estudiante', await call('POST', `/credentials/students/${estudiante}/reissue`, direccion));
check('Reemitir carné personal', await call('POST', '/credentials/staff/P-002/reissue', direccion));
if (reissue?.familyQrToken) {
  const qr = `SIGMA:E:${estudiante}:${reissue.qr}:${reissue.familyQrToken}`;
  const otp = check('Solicitar código familiar (sandbox)', await call('POST', '/auth/family/request-code', null, { qr, dni: '77000101' }));
  if (otp?.challengeId && otp?.previewCode) {
    const verified = check('Verificar código familiar', await call('POST', '/auth/family/verify-code', null, { challengeId: otp.challengeId, code: otp.previewCode }));
    if (verified?.token) {
      check('Portal familiar /overview', await call('GET', '/family/overview', verified.token));
    }
  }
}

console.log('\n🕒 Marcaciones de personal');
check('Marcar entrada', await call('POST', '/personnel/mark', direccion, { personnel_id: 'P-002', log_date: '2026-12-04', kind: 'in', clock: '07:55', source: 'manual' }));
check('Marcar salida', await call('POST', '/personnel/mark', direccion, { personnel_id: 'P-002', log_date: '2026-12-04', kind: 'out', clock: '13:10', source: 'manual' }));
check('Consultar marcaciones', await call('GET', '/personnel/logs?date=2026-12-04', direccion));

console.log('\n🧑‍🎓 CRUD estudiante y apoderado');
const student = check('Crear estudiante', await call('POST', '/students', direccion, {
  siagie_code: testStudentCode,
  given_names: 'Prueba',
  family_names: 'Automática',
  doc: '79999991',
  section_id: '3B',
  starts_on: '2026-11-10',
}));
const guardian = check('Crear apoderado', await call('POST', '/guardians', direccion, {
  student_id: testStudentCode, name: 'Apoderado Prueba', doc: '77999991', phone: '900999991', relation: 'Madre',
}));
if (guardian?.id) {
  check('Actualizar apoderado', await call('PUT', `/guardians/${guardian.id}`, direccion, { name: 'Apoderado Prueba 2' }));
  check('Eliminar apoderado', await call('DELETE', `/guardians/${guardian.id}`, direccion));
}
check('Actualizar estudiante', await call('PUT', `/students/${testStudentCode}`, direccion, { given_names: 'Prueba2' }));
check('Eliminar estudiante', await call('DELETE', `/students/${testStudentCode}`, direccion));

console.log('\n👥 CRUD usuarios');
const testUser = check('Crear usuario', await call('POST', '/users', direccion, {
  username: testUserName,
  password: 'Prueba2026',
  full_name: 'Usuario Prueba',
  role: 'oficina',
  phone: '999888777',
}));
if (testUser?.id) {
  check('Actualizar usuario', await call('PUT', `/users/${testUser.id}`, direccion, { full_name: 'Usuario Prueba 2' }));
  check('Eliminar usuario', await call('DELETE', `/users/${testUser.id}`, direccion));
}

console.log(`\n${failures === 0 ? `🎉 ${passed} operaciones verificadas correctamente.` : `⚠️ ${passed} OK, ${failures} fallos.`}`);
process.exitCode = failures === 0 ? 0 : 1;
