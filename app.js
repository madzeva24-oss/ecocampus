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
  x.open('POST', '/api/fotos');
  if (sesion?.token) x.setRequestHeader('Authorization', 'Bearer ' + sesion.token);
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
