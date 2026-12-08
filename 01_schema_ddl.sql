-- EcoCampus · Esquema relacional · MySQL 8 / MariaDB 10.5+ · 3FN
DROP DATABASE IF EXISTS ecocampus;
CREATE DATABASE ecocampus CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ecocampus;

-- Catálogos (tablas padre)
CREATE TABLE roles (
  id_rol TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(20) NOT NULL UNIQUE
);
CREATE TABLE estados_reporte (
  id_estado TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(20) NOT NULL UNIQUE          -- PENDIENTE, EN_PROCESO, RESUELTO
);
CREATE TABLE categorias (
  id_categoria TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(40) NOT NULL UNIQUE
);

-- Tablas dependientes
CREATE TABLE usuarios (
  id_usuario INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(80) NOT NULL,
  correo VARCHAR(120) NOT NULL UNIQUE,
  contrasena_hash VARCHAR(255) NOT NULL,
  fecha_registro DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_rol TINYINT UNSIGNED NOT NULL,
  CONSTRAINT fk_usuarios_roles FOREIGN KEY (id_rol) REFERENCES roles(id_rol)
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE reportes (
  id_reporte INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  descripcion VARCHAR(500) NOT NULL,
  url_imagen VARCHAR(255) NULL,                    -- fotografía opcional
  lugar VARCHAR(120) NOT NULL,                     -- ubicación dentro del plantel
  latitud DECIMAL(9,6) CHECK (latitud BETWEEN -90 AND 90),
  longitud DECIMAL(9,6) CHECK (longitud BETWEEN -180 AND 180),
  fecha_publicacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_usuario INT UNSIGNED NOT NULL,
  id_categoria TINYINT UNSIGNED NOT NULL,
  id_estado TINYINT UNSIGNED NOT NULL DEFAULT 1,   -- 1 = PENDIENTE
  prioridad ENUM('BAJA','MEDIA','ALTA') NULL,      -- la asigna el personal de limpieza
  CONSTRAINT fk_rep_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios(id_usuario)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_rep_categoria FOREIGN KEY (id_categoria) REFERENCES categorias(id_categoria)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_rep_estado FOREIGN KEY (id_estado) REFERENCES estados_reporte(id_estado)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Índices compuestos: sirven al feed (estado + fecha) y también como índice de la FK
  INDEX idx_rep_estado_fecha (id_estado, fecha_publicacion),
  INDEX idx_rep_usuario_fecha (id_usuario, fecha_publicacion),
  INDEX idx_rep_categoria (id_categoria)
);
CREATE TABLE comentarios (
  id_comentario INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  texto VARCHAR(300) NOT NULL DEFAULT '',
  url_imagen VARCHAR(255) NULL,                      -- foto adjunta (opcional)
  fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_reporte INT UNSIGNED NOT NULL,
  id_usuario INT UNSIGNED NOT NULL,
  CONSTRAINT fk_com_reporte FOREIGN KEY (id_reporte) REFERENCES reportes(id_reporte)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_com_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios(id_usuario)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_com_reporte_fecha (id_reporte, fecha),  -- comentarios de un reporte, ordenados
  CONSTRAINT chk_com_contenido CHECK (CHAR_LENGTH(TRIM(texto)) > 0 OR url_imagen IS NOT NULL)
);
-- Bitácora de la revisión manual del administrador
CREATE TABLE revisiones (
  id_revision INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_reporte INT UNSIGNED NOT NULL,
  id_admin INT UNSIGNED NOT NULL,
  id_estado TINYINT UNSIGNED NOT NULL,
  observacion VARCHAR(200),
  fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rev_reporte FOREIGN KEY (id_reporte) REFERENCES reportes(id_reporte)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_rev_admin FOREIGN KEY (id_admin) REFERENCES usuarios(id_usuario)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_rev_estado FOREIGN KEY (id_estado) REFERENCES estados_reporte(id_estado)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  INDEX idx_rev_reporte_fecha (id_reporte, fecha)
);

-- Correos bloqueados al eliminar una cuenta (el motivo lo escribe quien la elimina)
CREATE TABLE correos_baneados (
  correo VARCHAR(120) PRIMARY KEY,
  motivo VARCHAR(300) NOT NULL,
  fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_admin INT UNSIGNED NULL,
  CONSTRAINT fk_ban_admin FOREIGN KEY (id_admin) REFERENCES usuarios(id_usuario)
    ON DELETE SET NULL ON UPDATE CASCADE
);