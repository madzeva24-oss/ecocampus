// EcoCampus · MongoDB 5+ · mongosh 01_schema_validation.js
db = db.getSiblingDB("ecocampus");
db.dropDatabase();

const CATEGORIAS = ["Basura", "Limpieza", "Mantenimiento", "Baños", "Áreas verdes"];
const ESTADOS = ["PENDIENTE", "EN_PROCESO", "RESUELTO"];

const coleccion = (nombre, required, properties) =>
  db.createCollection(nombre, {
    validator: { $jsonSchema: { bsonType: "object", required, properties } },
    validationAction: "error"
  });

coleccion("usuarios", ["nombre", "correo", "rol"], {
  nombre: { bsonType: "string" },
  correo: { bsonType: "string", pattern: "^.+@.+\\..+$" },
  rol: { enum: ["PERSONAL", "ESTUDIANTE"] },
  password_hash: { bsonType: "string" },
  perfil: { bsonType: "object" }
});

// Incrustado: ubicación e historial (acotados). Referenciado: comentarios (crecen sin límite).
coleccion("reportes", ["descripcion", "autor_id", "estado", "fecha"], {
  descripcion: { bsonType: "string", maxLength: 500 },
  url_imagen: { bsonType: "string" },
  categoria: { enum: CATEGORIAS },
  ubicacion: { bsonType: "object", required: ["lugar"],
    properties: { lugar: { bsonType: "string" },
                  latitud: { bsonType: "double", minimum: -90, maximum: 90 },
                  longitud: { bsonType: "double", minimum: -180, maximum: 180 } } },
  autor_id: { bsonType: "objectId" },
  estado: { enum: ESTADOS },
  prioridad: { enum: ["BAJA", "MEDIA", "ALTA"] },
  historial_revision: { bsonType: "array",
    items: { bsonType: "object", required: ["admin_id", "estado", "fecha"],
             properties: { admin_id: { bsonType: "objectId" }, estado: { enum: ESTADOS },
                           fecha: { bsonType: "date" }, observacion: { bsonType: "string" } } } },
  fecha: { bsonType: "date" }
});

coleccion("comentarios", ["reporte_id", "usuario_id", "fecha"], {
  reporte_id: { bsonType: "objectId" },
  usuario_id: { bsonType: "objectId" },
  texto: { bsonType: "string", maxLength: 300 },
  url_imagen: { bsonType: "string" },          // foto adjunta (opcional)
  fecha: { bsonType: "date" }
});

// Índices (cada uno responde a una pantalla del MVP)
[
  ["usuarios",    { correo: 1 },                { unique: true }],
  ["reportes",    { estado: 1, fecha: -1 },     {}],   // feed y cola de revisión
  ["reportes",    { autor_id: 1, fecha: -1 },   {}],   // "Mis reportes"
  ["comentarios", { reporte_id: 1, fecha: 1 },  {}]    // comentarios de una publicación
].forEach(([c, k, o]) => db[c].createIndex(k, o));

print("Esquema e índices creados correctamente");
