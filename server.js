'use strict';
const express = require('express'), multer = require('multer'), mysql = require('mysql2/promise');
const crypto = require('crypto'), path = require('path'), fs = require('fs');

const { DB_HOST = 'localhost', DB_PORT = 3306, DB_USER = 'root', DB_PASS = '', DB_NAME = 'ecocampus',
        SECRET = 'cambia-esto', PORT = 3000 } = process.env;
const pool = mysql.createPool({
  host: DB_HOST,
  port: +DB_PORT,
  user: DB_USER,
  password: DB_PASS,
  database: DB_NAME,
  allowPublicKeyRetrieval: true,
  ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  charset: 'utf8mb4',
  connectionLimit: 10
});
const UP = path.join(__dirname, 'uploads');
fs.mkdirSync(UP, { recursive: true });

/* ---------- Contraseñas y sesiones (solo módulo crypto, sin dependencias) ---------- */
const igual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hash = pw => { const s = crypto.randomBytes(16).toString('hex');
  return s + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const verifica = (pw, h) => { const [s, k] = h.split(':');
  return igual(crypto.scryptSync(pw, s, 64).toString('hex'), k); };
const firma = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const token = u => { const d = Buffer.from(JSON.stringify({ id: u.id_usuario, rol: u.rol, exp: Date.now() + 7 * 864e5 }))
  .toString('base64url'); return d + '.' + firma(d); };

function auth(req, _res, next) {            // sin token = visitante
  const [d, s] = (req.headers.authorization || '').slice(7).split('.');
  if (d && s && igual(s, firma(d))) {
    try { const p = JSON.parse(Buffer.from(d, 'base64url')); if (p.exp > Date.now()) req.u = p; } catch { /* inválido */ }
  }
  next();
}
const requiere = (req, res, next) => req.u ? next() : res.status(401).json({ error: 'Inicia sesión' });
const soloPersonal = (req, res, next) => req.u.rol === 'PERSONAL' ? next() : res.status(403).json({ error: 'Solo el personal de limpieza' });

/* ---------- Subida de fotos ---------- */
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const subir = multer({
  storage: multer.diskStorage({ destination: UP, filename: (_q, f, cb) => cb(null, crypto.randomUUID() + EXT[f.mimetype]) }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_q, f, cb) => cb(null, !!EXT[f.mimetype])
});
const borrar = f => f && fs.unlink(f.path, () => {});

const app = express();
app.use((_q, r, n) => { r.set('X-Content-Type-Options', 'nosniff'); n(); });
app.use(express.json(), auth);
app.use('/uploads', express.static(UP, { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public')));

const ah = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Error del servidor' }); });
const limpia = (s, n) => String(s ?? '').trim().slice(0, n);

// Palabras no permitidas (se comparan sin acentos ni mayúsculas); la lista se puede ampliar
const OBSCENO = new RegExp('\\b(' + ['puta', 'puto', 'putas', 'putos', 'mierda', 'pendejo', 'pendeja', 'pendejos',
  'pendejas', 'cabron', 'cabrona', 'chinga', 'chingar', 'chingada', 'chingado', 'verga', 'culero', 'culera',
  'joder', 'marica', 'maricon', 'mamada', 'hijueputa'].join('|') + ')\\b');
const obsceno = t => OBSCENO.test(String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
const MSG_OBSCENO = 'El texto contiene palabras no permitidas';
const CORREO_OK = /^[a-z0-9._+-]+@(gmail|hotmail)\.com$/i;
const LUGARES = [...'ABCDEFGHIJKLMNÑ'].map(l => 'Edificio ' + l);
const baneado = async c => {
  const [[b]] = await pool.query('SELECT motivo FROM correos_baneados WHERE correo = ?', [c]);
  return b ? 'Tu cuenta fue eliminada y este correo está bloqueado. Motivo: ' + b.motivo : null;
};

/* ---------- Cuentas ---------- */
app.post('/api/registro', ah(async (req, res) => {
  const nombre = limpia(req.body.nombre, 80), correo = limpia(req.body.correo, 120).toLowerCase(),
        pw = String(req.body.password ?? '');
  if (!/^[\p{L} ]{2,40}$/u.test(nombre) || obsceno(nombre))
    return res.status(400).json({ error: 'Nombre no válido: usa solo letras (2 a 40) y sin groserías' });
  if (!CORREO_OK.test(correo))
    return res.status(400).json({ error: 'Solo se aceptan correos @gmail.com o @hotmail.com' });
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw))
    return res.status(400).json({ error: 'La contraseña necesita mínimo 8 caracteres, con letras y números' });
  const bn = await baneado(correo);
  if (bn) return res.status(403).json({ error: bn });
  try {
    const [r] = await pool.query(`INSERT INTO usuarios (nombre, correo, contrasena_hash, id_rol)
      SELECT ?, ?, ?, id_rol FROM roles WHERE nombre = 'ESTUDIANTE'`, [nombre, correo, hash(pw)]);
    res.json({ token: token({ id_usuario: r.insertId, rol: 'ESTUDIANTE' }), nombre, rol: 'ESTUDIANTE' });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ese correo ya está registrado' });
    throw e;
  }
}));

app.post('/api/login', ah(async (req, res) => {
  const correo = limpia(req.body.correo, 120).toLowerCase();
  const bn = await baneado(correo);
  if (bn) return res.status(403).json({ error: bn });
  const [[u]] = await pool.query(`SELECT u.id_usuario, u.nombre, u.contrasena_hash, r.nombre rol
    FROM usuarios u JOIN roles r USING (id_rol) WHERE u.correo = ?`, [correo]);
  if (!u || !verifica(String(req.body.password ?? ''), u.contrasena_hash))
    return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  res.json({ token: token(u), nombre: u.nombre, rol: u.rol });
}));

app.get('/api/categorias', ah(async (_q, res) =>
  res.json((await pool.query('SELECT id_categoria id, nombre FROM categorias ORDER BY nombre'))[0])));

/* ---------- Reportes ---------- */
// Portada: sin reportes resueltos. Con ?autor= (perfil): todos los de esa persona. Solo con sesión iniciada.
app.get('/api/reportes', requiere, ah(async (req, res) => {
  const yo = req.u.id, autor = req.query.autor === 'yo' ? yo : +req.query.autor || 0;
  const [rs] = await pool.query(`
    SELECT r.id_reporte id, r.descripcion, r.url_imagen foto, r.lugar, r.fecha_publicacion fecha, r.prioridad,
           r.id_usuario autor_id, u.nombre autor, c.nombre categoria, e.nombre estado
    FROM reportes r JOIN usuarios u USING (id_usuario) JOIN categorias c USING (id_categoria)
    JOIN estados_reporte e USING (id_estado)
    WHERE ${autor ? 'r.id_usuario = ?' : "e.nombre <> 'RESUELTO'"}
    ORDER BY r.fecha_publicacion DESC LIMIT 50`, autor ? [autor] : []);
  const ids = rs.map(r => r.id);
  const [cs] = ids.length ? await pool.query(`
    SELECT m.id_comentario id, m.id_reporte, m.id_usuario autor_id, u.nombre autor, m.texto, m.url_imagen foto, m.fecha
    FROM comentarios m JOIN usuarios u USING (id_usuario) WHERE m.id_reporte IN (?) ORDER BY m.fecha`, [ids]) : [[]];
  res.json(rs.map(r => ({ ...r,
    comentarios: cs.filter(c => c.id_reporte === r.id).map(c => ({ ...c, mio: c.autor_id === yo })) })));
}));

// La fotografía se sube primero (con barra de progreso) y el reporte la referencia con foto_url
app.post('/api/fotos', requiere, subir.single('foto'), (req, res) =>
  req.file ? res.status(201).json({ url: '/uploads/' + req.file.filename })
           : res.status(400).json({ error: 'Formato no válido. Usa JPG, PNG o WebP.' }));

app.post('/api/reportes', requiere, ah(async (req, res) => {
  const b = req.body, desc = limpia(b.descripcion, 500), lugar = limpia(b.lugar, 120), cat = +b.id_categoria;
  if (!desc || !LUGARES.includes(lugar) || !cat)
    return res.status(400).json({ error: 'Completa el tipo de incidencia, la ubicación y la descripción' });
  if (obsceno(desc)) return res.status(400).json({ error: MSG_OBSCENO });
  const foto = /^\/uploads\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(b.foto_url ?? '') ? b.foto_url : null;
  try {
    const [r] = await pool.query(`INSERT INTO reportes (descripcion, url_imagen, lugar, id_usuario, id_categoria)
      VALUES (?,?,?,?,?)`, [desc, foto, lugar, req.u.id, cat]);
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({ error: 'Tipo de incidencia inválido' });
    throw e;
  }
}));

// El personal de limpieza cambia el estado y asigna la prioridad; cada cambio queda en la bitácora
app.patch('/api/reportes/:id/estado', requiere, soloPersonal, ah(async (req, res) => {
  const [[e]] = await pool.query('SELECT id_estado FROM estados_reporte WHERE nombre = ?', [req.body.estado]);
  if (!e) return res.status(400).json({ error: 'Estado inválido' });
  const prio = ['BAJA', 'MEDIA', 'ALTA'].includes(req.body.prioridad) ? req.body.prioridad : null;
  const id = +req.params.id, conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query('UPDATE reportes SET id_estado = ?, prioridad = COALESCE(?, prioridad) WHERE id_reporte = ?',
      [e.id_estado, prio, id]);
    if (!r.affectedRows) { await conn.rollback(); return res.status(404).json({ error: 'Reporte no encontrado' }); }
    await conn.query('INSERT INTO revisiones (id_reporte, id_admin, id_estado, observacion) VALUES (?,?,?,?)',
      [id, req.u.id, e.id_estado, limpia(req.body.observacion, 200) || null]);
    await conn.commit();
    res.json({ ok: true });
  } catch (x) { await conn.rollback(); throw x; } finally { conn.release(); }
}));

/* ---------- Comentarios (texto y/o foto) ---------- */
app.post('/api/reportes/:id/comentarios', requiere, subir.single('foto'), ah(async (req, res) => {
  const texto = limpia(req.body.texto, 300), foto = req.file ? '/uploads/' + req.file.filename : null, id = +req.params.id;
  if (!texto && !foto) return res.status(400).json({ error: 'Escribe un mensaje o adjunta una foto' });
  if (obsceno(texto)) { borrar(req.file); return res.status(400).json({ error: MSG_OBSCENO }); }
  const [[r]] = await pool.query(`SELECT r.id_usuario, e.nombre estado FROM reportes r
    JOIN estados_reporte e USING (id_estado) WHERE r.id_reporte = ?`, [id]);
  if (!r) {
    borrar(req.file);
    return res.status(404).json({ error: 'Reporte no encontrado' });
  }
  const [x] = await pool.query('INSERT INTO comentarios (texto, url_imagen, id_reporte, id_usuario) VALUES (?,?,?,?)',
    [texto, foto, id, req.u.id]);
  res.status(201).json({ id: x.insertId });
}));

app.delete('/api/comentarios/:id', requiere, ah(async (req, res) => {
  const [r] = await pool.query('DELETE FROM comentarios WHERE id_comentario = ? AND (id_usuario = ? OR ?)',
    [+req.params.id, req.u.id, req.u.rol === 'PERSONAL' ? 1 : 0]);
  r.affectedRows ? res.json({ ok: true }) : res.status(403).json({ error: 'No puedes eliminar este comentario' });
}));

/* ---------- Administración (solo personal) ---------- */
app.delete('/api/reportes/:id', requiere, soloPersonal, ah(async (req, res) => {
  const [r] = await pool.query('DELETE FROM reportes WHERE id_reporte = ?', [+req.params.id]);
  r.affectedRows ? res.json({ ok: true }) : res.status(404).json({ error: 'Reporte no encontrado' });
}));

// Elimina la cuenta y bloquea su correo; el motivo lo escribe quien elimina y se muestra si intenta volver a entrar
app.delete('/api/usuarios/:id', requiere, soloPersonal, ah(async (req, res) => {
  const motivo = limpia(req.body.motivo, 300), id = +req.params.id;
  if (!motivo) return res.status(400).json({ error: 'Escribe el motivo: se le mostrará a la persona' });
  const [[u]] = await pool.query('SELECT u.correo, r.nombre rol FROM usuarios u JOIN roles r USING (id_rol) WHERE u.id_usuario = ?', [id]);
  if (!u) return res.status(404).json({ error: 'Cuenta no encontrada' });
  if (u.rol === 'PERSONAL') return res.status(403).json({ error: 'No se puede eliminar una cuenta del personal' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('INSERT INTO correos_baneados (correo, motivo, id_admin) VALUES (?,?,?)', [u.correo, motivo, req.u.id]);
    await conn.query('DELETE FROM usuarios WHERE id_usuario = ?', [id]);
    await conn.commit();
    res.json({ ok: true });
  } catch (x) { await conn.rollback(); throw x; } finally { conn.release(); }
}));

/* ---------- Perfiles ---------- */
// Buscar personas por nombre (la búsqueda de la barra superior lleva directo a su perfil)
app.get('/api/usuarios', requiere, ah(async (req, res) => {
  const q = limpia(req.query.q, 40);
  const [rs] = await pool.query('SELECT id_usuario id, nombre FROM usuarios WHERE nombre LIKE ? ORDER BY nombre = ? DESC, nombre LIMIT 5',
    ['%' + q.replace(/[\\%_]/g, '\\$&') + '%', q]);
  res.json(rs);
}));

app.get('/api/usuarios/:id', requiere, ah(async (req, res) => {
  const id = req.params.id === 'yo' ? req.u.id : +req.params.id;
  const [[u]] = await pool.query(`SELECT u.id_usuario id, u.nombre, r.nombre rol,
      (SELECT COUNT(*) FROM reportes WHERE id_usuario = u.id_usuario) total
    FROM usuarios u JOIN roles r USING (id_rol) WHERE u.id_usuario = ?`, [id]);
  u ? res.json(u) : res.status(404).json({ error: 'Perfil no encontrado' });
}));

// Página de perfil: tiene su propio enlace (/perfil/ID) y se puede compartir
app.get('/perfil/:id', (_q, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((e, _q, res, _n) => res.status(400).json({
  error: e.code === 'LIMIT_FILE_SIZE' ? 'La foto pesa más de 5 MB' : 'Solicitud inválida' }));

app.listen(PORT, process.env.IP, () => console.log(`EcoCampus en http://localhost:${PORT}`));
```[cite: 23]

### `app.js` limpio para copiar y pegar

```javascript
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fecha = new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short' });
// Cada estado se comunica con texto + símbolo (no solo con color)
const ESTADOS = { PENDIENTE: ['pendiente', '○ Pendiente'], EN_PROCESO: ['proceso', '◐ En proceso'], RESUELTO: ['resuelto', '✓ Resuelto'] };
const PRIO = { BAJA: 'Baja', MEDIA: 'Media', ALTA: 'Alta' };
const MAX_FOTO = 5 * 1024 * 1024;
const TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
const LUGARES = [...'ABCDEFGHIJKLMNÑ'].map(l => 'Edificio ' + l);

let sesion = null; // { token, nombre, rol }
const perfilId = (location.pathname.match(/^\/perfil\/(\w+)$/) || [])[1] || null; // página de perfil: /perfil/ID
if (perfilId) document.body.dataset.vista = 'perfil';
try { sesion = JSON.parse(localStorage.getItem('eco_sesion')); } catch { /* sin sesión */ }

function aviso(m) {
  const t = $('#toast'); t.textContent = m; t.hidden = false;
  clearTimeout(aviso.t); aviso.t = setTimeout(() => (t.hidden = true), 4000);
}
// Botón en carga: spinner + texto, bloqueado para evitar envíos duplicados
function cargando(b, on, txt) {
  if (on) { b.dataset.t = b.textContent; b.textContent = txt; } else b.textContent = b.dataset.t ?? b.textContent;
  b.classList.toggle('cargando', on); b.disabled = on;
}
async function api(url, { json, ...o } = {}) {
  const headers = {};
  if (sesion) headers.Authorization = 'Bearer ' + sesion.token;
  if (json) { headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(json); }
  const r = await fetch(url, { ...o, headers });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && sesion) salir();
  if (!r.ok) throw new Error(d.error || 'Error de conexión');
  return d;
}

/* ---------- Sesión ---------- */
function pintarSesion() {
  document.body.dataset.sesion = sesion ? 'dentro' : 'fuera';
  document.body.dataset.rol = sesion?.rol === 'PERSONAL' ? 'personal' : 'estudiante';
  $('#quien').textContent = sesion ? sesion.nombre + (sesion.rol === 'PERSONAL' ? ' (personal)' : '') : '';
}
function salir() {
  sesion = null; localStorage.removeItem('eco_sesion'); $('#posts').replaceChildren(); pintarSesion();
  if (perfilId) location.href = '/';
}

const dlg = $('#auth');
let modo = 'login';
function abrirAuth(m = 'login') {
  modo = m;
  const reg = m === 'registro';
  $('#authTitulo').textContent = reg ? 'Crear cuenta' : 'Iniciar sesión';
  $('#campoNombre').closest('label').hidden = !reg;
  $('#cambiar2').textContent = reg ? 'Ya tengo cuenta' : 'Crear cuenta';
  $('#authError').textContent = '';
  $('#campoNombre').removeAttribute('aria-invalid');
  if (!dlg.open) dlg.showModal();
}
$('#entrar').onclick = $('#entrar2').onclick = () => abrirAuth();
$('#cambiar2').onclick = () => abrirAuth(modo === 'login' ? 'registro' : 'login');
$('#cerrarAuth').onclick = () => dlg.close();
$('#salir').onclick = salir;
$('#authForm').onsubmit = async e => {
  e.preventDefault();
  const n = $('#campoNombre');
  n.removeAttribute('aria-invalid');
  if (modo === 'registro' && !n.value.trim()) {
    n.setAttribute('aria-invalid', 'true'); n.focus();
    $('#authError').textContent = '⚠ Escribe tu nombre para crear la cuenta';
    return;
  }
  const b = e.submitter; cargando(b, true, 'Entrando…');
  try {
    sesion = await api(modo === 'login' ? '/api/login' : '/api/registro',
      { method: 'POST', json: Object.fromEntries(new FormData(e.target)) });
    localStorage.setItem('eco_sesion', JSON.stringify(sesion));
    e.target.reset(); dlg.close(); pintarSesion(); cargar();
  } catch (x) { $('#authError').textContent = '⚠ ' + x.message; } finally { cargando(b, false); }
};

/* ---------- Formulario de reporte ---------- */
const f = $('#nuevo'), zona = $('#zona'), fotoInput = $('#fotoInput');
let fotoUrl = null, ultimo = null;

function validar() {
  const falta = [];
  if (!f.id_categoria.value) falta.push('el tipo de incidencia');
  if (!f.lugar.value.trim()) falta.push('la ubicación');
  if (!f.descripcion.value.trim()) falta.push('la descripción');
  if (zona.dataset.estado === 'subiendo') falta.push('esperar a que termine la fotografía');
  $('#enviar').disabled = falta.length > 0;
  $('#faltan').textContent = falta.length ? 'Falta: ' + falta.join(', ') + '.' : '';
}
f.addEventListener('input', validar);

const estadoZona = (e, texto = '') => { zona.dataset.estado = e; $('#zTexto').textContent = texto; validar(); };
const errorZona = (m = 'No se pudo cargar la fotografía. Intenta nuevamente') => { estadoZona('error', '⚠ ' + m); };

function subirFoto(file) {
  ultimo = file; fotoUrl = null;
  $('#zNombre').textContent = file.name;
  if (!TIPOS.includes(file.type)) { $('#miniatura').hidden = true; return errorZona('Formato no válido. Usa JPG, PNG o WebP.'); }
  if (file.size > MAX_FOTO) { $('#miniatura').hidden = true; return errorZona('La fotografía pesa más de 5 MB.'); }
  $('#miniatura').hidden = false; $('#miniatura').src = URL.createObjectURL(file);
  $('#barra').value = 0; estadoZona('subiendo', 'Subiendo fotografía… 0 %');
  const x = new XMLHttpRequest(), fd = new FormData();
  fd.append('foto', file);
  x.open('POST', '/api/fotos'); x.setRequestHeader('Authorization', 'Bearer ' + sesion.token);
  x.upload.onprogress = e => {
    if (!e.lengthComputable || ultimo !== file) return;
    const p = Math.round(e.loaded / e.total * 100);
    $('#barra').value = p; $('#zTexto').textContent = `Subiendo fotografía… ${p} %`;
  };
  x.onload = () => {
    if (ultimo !== file) return;
    try {
      const d = JSON.parse(x.responseText);
      if (x.status < 300) { fotoUrl = d.url; estadoZona('lista', '✓ Fotografía agregada'); } else errorZona(d.error);
    } catch { errorZona(); }
  };
  x.onerror = () => ultimo === file && errorZona();
  x.send(fd);
}
function quitarFoto() { ultimo = fotoUrl = null; fotoInput.value = ''; estadoZona('vacia'); }

$('.z-vacia').onclick = () => fotoInput.click();   // funciona con clic, no solo arrastrando
$('#cambiar').onclick = () => fotoInput.click();
$('#quitar').onclick = quitarFoto;
$('#reintentar').onclick = () => ultimo && subirFoto(ultimo);
fotoInput.onchange = () => fotoInput.files[0] && subirFoto(fotoInput.files[0]);
zona.addEventListener('dragover', e => { e.preventDefault(); zona.classList.add('arrastrando'); });
zona.addEventListener('dragleave', () => zona.classList.remove('arrastrando'));
zona.addEventListener('drop', e => {
  e.preventDefault(); zona.classList.remove('arrastrando');
  if (e.dataTransfer.files[0]) subirFoto(e.dataTransfer.files[0]);
});

f.onsubmit = async e => {
  e.preventDefault();
  const b = $('#enviar'); cargando(b, true, 'Enviando…');
  try {
    await api('/api/reportes', { method: 'POST', json: {
      id_categoria: f.id_categoria.value, lugar: f.lugar.value, descripcion: f.descripcion.value, foto_url: fotoUrl } });
    f.reset(); quitarFoto(); aviso('✓ Reporte enviado. Aparece como Pendiente.'); cargar();
  } catch (x) { aviso('⚠ ' + x.message); } finally { cargando(b, false); validar(); }
};

/* ---------- Feed ---------- */
const postHTML = r => `
<article class="card post" data-id="${r.id}" data-autor="${r.autor_id}">
  <header class="fila">
    <div class="avatar" aria-hidden="true">${esc(r.autor[0])}</div>
    <div class="meta"><a href="/perfil/${r.autor_id}" class="autor">${esc(r.autor)}</a>
      <small>${fecha.format(new Date(r.fecha))} · ${esc(r.categoria)} · 📍 ${esc(r.lugar)}</small></div>
    <span class="estado"></span>
  </header>
  <p class="prio" hidden></p>
  <p>${esc(r.descripcion)}</p>
  ${r.foto ? `<img class="foto" src="${esc(r.foto)}" alt="Fotografía del reporte en ${esc(r.lugar)}" loading="lazy">` : ''}
  <div class="gestion solo-personal">
    <label>Estado<select class="g-estado">
      <option value="PENDIENTE">Pendiente</option><option value="EN_PROCESO">En proceso</option><option value="RESUELTO">Resuelto</option></select></label>
    <label>Prioridad<select class="g-prio">
      <option value="">Sin asignar</option><option value="BAJA">Baja</option><option value="MEDIA">Media</option><option value="ALTA">Alta</option></select></label>
    <button type="button" class="btn" data-guardar>Guardar cambios</button>
    <button type="button" class="btn sec" data-borrar-reporte>Eliminar reporte</button>
    <button type="button" class="btn sec" data-borrar-cuenta>Eliminar cuenta del autor</button>
  </div>
  <section class="comentarios" aria-label="Comentarios">
    <div class="lista"></div>
    <form class="nuevo-com solo-sesion">
      <input name="texto" maxlength="300" placeholder="Escribe un comentario..." autocomplete="off" aria-label="Comentario">
      <label class="clip" title="Adjuntar foto">📷<input type="file" name="foto" accept="${TIPOS}" hidden></label>
      <button class="btn">Publicar</button>
    </form>
    <p class="solo-fuera aviso">Inicia sesión para comentar.</p>
  </section>
</article>`;

const comentarioHTML = c => `
<div class="comentario" data-cid="${c.id}">
  <div class="avatar mini" aria-hidden="true">${esc(c.autor[0])}</div>
  <div class="globo"><b>${esc(c.autor)}</b> <span>${esc(c.texto)}</span>
    ${c.foto ? `<img src="${esc(c.foto)}" alt="Foto adjunta" loading="lazy">` : ''}
    <small>${fecha.format(new Date(c.fecha))}</small>
    ${c.mio || sesion?.rol === 'PERSONAL' ? '<button class="borrar" aria-label="Eliminar comentario">✕</button>' : ''}
  </div>
</div>`;

function actualizar(a, r) {
  const [c, t] = ESTADOS[r.estado], e = $('.estado', a);
  e.className = 'estado e-' + c; e.textContent = t;
  const p = $('.prio', a);
  p.hidden = !r.prioridad; p.textContent = r.prioridad ? `▲ Prioridad ${PRIO[r.prioridad]}` : '';
  a.classList.remove('p-baja', 'p-media', 'p-alta');
  if (r.prioridad) a.classList.add('p-' + r.prioridad.toLowerCase());
  const ge = $('.g-estado', a), gp = $('.g-prio', a);
  if (document.activeElement !== ge) ge.value = r.estado;
  if (document.activeElement !== gp) gp.value = r.prioridad ?? '';
  $('.lista', a).innerHTML = r.comentarios.map(comentarioHTML).join('');
}

// Encabezado de la página de perfil: foto (inicial del nombre), nombre, rol y cantidad de reportes
async function cargarPerfil() {
  $('#perfil').hidden = false;
  try {
    const u = await api('/api/usuarios/' + perfilId);
    history.replaceState(null, '', '/perfil/' + u.id);
    document.title = u.nombre + ' · EcoCampus';
    $('#perfil').innerHTML = `<div class="avatar grande" aria-hidden="true">${esc(u.nombre[0])}</div>
      <div><h2>${esc(u.nombre)}</h2><p>${u.rol === 'PERSONAL' ? 'Personal de limpieza' : 'Estudiante'}</p>
      <p>Reportes realizados: <b>${u.total}</b></p></div>`;
  } catch (x) { $('#perfil').textContent = '⚠ ' + x.message; }
}

async function cargar() {
  if (!sesion) return;
  if (perfilId && $('#perfil').hidden) cargarPerfil();
  let rs;
  try { rs = await api('/api/reportes' + (perfilId ? '?autor=' + perfilId : '')); } catch { return; }
  const box = $('#posts'), ids = new Set(rs.map(r => String(r.id)));
  box.querySelectorAll('.post').forEach(a => { if (!ids.has(a.dataset.id)) a.remove(); });
  rs.forEach((r, i) => {
    let a = $(`.post[data-id="${r.id}"]`, box);
    if (!a) { box.insertAdjacentHTML('beforeend', postHTML(r)); a = box.lastElementChild; }
    if (box.children[i] !== a) box.insertBefore(a, box.children[i] || null);
    actualizar(a, r);
  });
  if (!perfilId) {
    $('#n-pend').textContent = rs.filter(r => r.estado === 'PENDIENTE').length;
    $('#n-proc').textContent = rs.filter(r => r.estado === 'EN_PROCESO').length;
  }
  $('#vacio').hidden = rs.length > 0;
}

document.addEventListener('change', e => {
  if (e.target.matches('.clip input')) e.target.closest('label').classList.toggle('ok', e.target.files.length > 0);
});
const limpiarOk = () => document.querySelectorAll('label.ok').forEach(l => l.classList.remove('ok'));

const feed = $('#posts');
feed.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target, post = form.closest('.post'), fd = new FormData(form), foto = fd.get('foto');
  if (foto?.size > MAX_FOTO) return aviso('⚠ La fotografía pesa más de 5 MB');
  if (!foto?.size) fd.delete('foto');
  if (!fd.get('texto').trim() && !fd.has('foto')) return;
  const b = e.submitter; cargando(b, true, 'Enviando…');
  try {
    await api(`/api/reportes/${post.dataset.id}/comentarios`, { method: 'POST', body: fd });
    form.reset(); limpiarOk(); await cargar();
  } catch (x) { aviso('⚠ ' + x.message); } finally { cargando(b, false); }
});
feed.addEventListener('click', async e => {
  const post = e.target.closest('.post');
  if (!post) return;
  try {
    if (e.target.matches('.borrar')) {
      await api('/api/comentarios/' + e.target.closest('.comentario').dataset.cid, { method: 'DELETE' });
      cargar();
    } else if (e.target.matches('[data-borrar-reporte]')) {
      if (!confirm('¿Eliminar este reporte?')) return;
      await api('/api/reportes/' + post.dataset.id, { method: 'DELETE' }); cargar();
    } else if (e.target.matches('[data-borrar-cuenta]')) {
      const motivo = prompt('Motivo por el que se elimina la cuenta (se le mostrará a la persona):');
      if (!motivo?.trim()) return;
      await api('/api/usuarios/' + post.dataset.autor, { method: 'DELETE', json: { motivo } });
      aviso('✓ Cuenta eliminada y correo bloqueado'); cargar();
    } else if (e.target.matches('[data-guardar]')) {
      const b = e.target; cargando(b, true, 'Guardando…');
      try {
        await api(`/api/reportes/${post.dataset.id}/estado`, { method: 'PATCH',
          json: { estado: $('.g-estado', post).value, prioridad: $('.g-prio', post).value } });
        aviso('✓ Cambios guardados'); await cargar();
      } finally { cargando(b, false); }
    }
  } catch (x) { aviso('⚠ ' + x.message); }
});

$('#miperfil').onclick = () => { location.href = '/perfil/yo'; };

// Enter en la búsqueda: si hay una persona con ese nombre, lleva directo a su perfil
$('.buscar').onkeydown = async e => {
  if (e.key !== 'Enter' || !e.target.value.trim()) return;
  try {
    const [u] = await api('/api/usuarios?q=' + encodeURIComponent(e.target.value.trim()));
    if (u) location.href = '/perfil/' + u.id; else aviso('No hay ninguna persona con ese nombre');
  } catch (x) { aviso('⚠ ' + x.message); }
};

$('.buscar').oninput = e => {
  const q = e.target.value.toLowerCase();
  document.querySelectorAll('.post').forEach(a => (a.hidden = !a.textContent.toLowerCase().includes(q)));
};

/* ---------- Inicio ---------- */
setInterval(() => { if (!document.hidden) cargar(); }, 15000); // ver mensajes y cambios de otras personas
(async () => {
  pintarSesion(); validar();
  $('#lugares').innerHTML = '<option value="">Selecciona un lugar…</option>' + LUGARES.map(l => `<option>${l}</option>`).join('');
  try {
    const cs = await api('/api/categorias');
    $('#cats').innerHTML = '<option value="">Selecciona un tipo…</option>' +
      cs.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
  } catch { /* reintenta al recargar */ }
  cargar();
})();
```[cite: 22]

### Pasos para subir y probar en Render

1. En GitHub, abre `server.js` en la rama `main`, selecciona todo (`Ctrl + A`), bórralo, pega el bloque de `server.js` de arriba hasta `app.listen(...)` sin dejar texto debajo y guarda los cambios[cite: 21, 23].
2. Si necesitas actualizar `app.js`, pega también el bloque de `app.js` de arriba en tu archivo `app.js` y confirma el cambio[cite: 22].
3. En Render, entra a **Deploys** de `ecocampus` y haz clic en **Manual Deploy** -> **Deploy latest commit**[cite: 21].
4. Revisa la pestaña **Logs** hasta que termine el arranque y el servicio quede en **Live**[cite: 21].

¿Te avisa cuando termine el despliegue o aparece algún otro mensaje en los logs?
