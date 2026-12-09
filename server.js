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
```[cite: 19]

### Qué no hace falta tocar de los otros dos archivos y qué revisar en `package.json`
* **`app.js`:** No requiere cambios para la conexión a la base de datos ni para arrancar en Render[cite: 18].
* **`package-lock_2.json`:** Es un lockfile generado automáticamente al instalar dependencias; no lo edites a mano (y en tu repositorio debe llamarse `package-lock.json` junto a `package.json`)[cite: 17, 20].
* **`package.json` (en GitHub):** Asegúrate de que su script `"start"` sea `"node server.js"` sin `--env-file=.env`, ya que Render inyecta las variables de entorno directamente[cite: 19].

### Pasos para aplicar el cambio y probar
1. Reemplaza el contenido de `server.js` en tu repositorio de GitHub y confirma el cambio (*commit*)[cite: 19].
2. Verifica que `package.json` tenga `"start": "node server.js"` y que en Render estén configuradas `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME=test` y `SECRET`[cite: 19].
3. En Render, haz clic en **Manual Deploy** -> **Deploy latest commit** y revisa la pestaña **Logs** hasta que el servicio pase a **Live**.

Si al arrancar vuelve a salir algún mensaje en los **Logs** de Render, pégalo aquí y lo vemos juntos.
