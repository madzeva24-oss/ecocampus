// Ejecutar DESPUÉS de 01_schema_validation.js
db = db.getSiblingDB("ecocampus");

const id = Object.fromEntries(["odin", "uriel", "ian", "josue"].map(k => [k, new ObjectId()]));
const ahora = new Date();

db.usuarios.insertMany([
  { _id: id.odin,  nombre: "Odin",  correo: "odin@gmail.com",  rol: "PERSONAL" },   // personal de limpieza
  { _id: id.uriel, nombre: "Uriel", correo: "uriel@gmail.com", rol: "ESTUDIANTE" },
  { _id: id.ian,   nombre: "Ian",   correo: "ian@gmail.com",   rol: "ESTUDIANTE" },
  { _id: id.josue, nombre: "Josue", correo: "josue@gmail.com", rol: "ESTUDIANTE" }
]);

// [clave, descripción, categoría, lugar, autor, estado, prioridad]
const filas = [
  ["r1", "Bote de basura desbordado",        "Basura",        "Cafetería",            "uriel", "PENDIENTE",  null],
  ["r2", "Piso mojado sin señalización",     "Limpieza",      "Edificio B, planta baja", "ian", "EN_PROCESO", "ALTA"],
  ["r3", "Lavabo con fuga de agua",          "Baños",         "Baños del edificio A", "josue", "PENDIENTE",  "MEDIA"],
  ["r4", "Banca rota en el patio",           "Mantenimiento", "Patio central",        "uriel", "RESUELTO",   "BAJA"],
  ["r5", "Pasto crecido y bolsas",           "Áreas verdes",  "Jardín trasero",       "ian",   "EN_PROCESO", "MEDIA"]
];
const rep = Object.fromEntries(filas.map(f => [f[0], new ObjectId()]));

db.reportes.insertMany(filas.map(([k, descripcion, categoria, lugar, autor, estado, prioridad]) => ({
  _id: rep[k], descripcion, categoria, ubicacion: { lugar }, autor_id: id[autor], estado, fecha: ahora,
  ...(prioridad && { prioridad }),
  historial_revision: estado === "PENDIENTE" ? [] : [{ admin_id: id.odin, estado, fecha: ahora }]
})));

db.comentarios.insertMany([
  ["r1", "ian",   "Ya van dos días así."], ["r2", "josue", "Pusieron un cono, falta secar."],
  ["r2", "odin",  "Gracias por avisar."], ["r4", "uriel", "Quedó listo, gracias."],
  ["r5", "josue", "¿Para cuándo se atiende?"]
].map(([r, u, texto]) => ({ reporte_id: rep[r], usuario_id: id[u], texto, fecha: ahora })));

// ---- Evidencia D.2: validación (rol inválido y sin correo) ----
try { db.usuarios.insertOne({ nombre: "X", rol: "VISITANTE" }); }
catch (e) { print("Rechazado por validación: " + e.message); }

// ---- Evidencia D.3: Aggregation Pipeline ($match, $lookup, $project, $group) ----
printjson(db.reportes.aggregate([
  { $match: { estado: "EN_PROCESO" } },
  { $lookup: { from: "comentarios", localField: "_id", foreignField: "reporte_id",
               pipeline: [{ $count: "n" }], as: "c" } },
  { $lookup: { from: "usuarios", localField: "autor_id", foreignField: "_id",
               pipeline: [{ $project: { _id: 0, nombre: 1 } }], as: "a" } },
  { $project: { categoria: 1, descripcion: 1, autor: { $first: "$a.nombre" },
                comentarios: { $ifNull: [{ $first: "$c.n" }, 0] } } },
  { $group: { _id: "$categoria", reportes: { $sum: 1 }, comentarios: { $sum: "$comentarios" },
              detalle: { $push: { descripcion: "$descripcion", autor: "$autor" } } } },
  { $sort: { reportes: -1 } }
]).toArray());
