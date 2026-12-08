USE ecocampus;
SET NAMES utf8mb4;
START TRANSACTION;

INSERT INTO roles (nombre) VALUES ('PERSONAL'),('ESTUDIANTE');
INSERT INTO estados_reporte (nombre) VALUES ('PENDIENTE'),('EN_PROCESO'),('RESUELTO');
INSERT INTO categorias (nombre) VALUES ('Basura'),('Limpieza'),('Mantenimiento'),('Baños'),('Áreas verdes');

-- Contraseña de prueba para todos: Eco12345  (Odin = personal de limpieza)
INSERT INTO usuarios (nombre, correo, contrasena_hash, id_rol) VALUES
('Odin','odin@gmail.com','51d596dd37894408d47df2d7e38f6da8:d431d67980ba9471029b3d50b60e3fc9c1317b544295a33d6220875ece55ed6d3a093378565598dfc74cfe75251f6822b16328f96cbcb585eb8005bf135e9927',1),
('Uriel','uriel@gmail.com','51d596dd37894408d47df2d7e38f6da8:d431d67980ba9471029b3d50b60e3fc9c1317b544295a33d6220875ece55ed6d3a093378565598dfc74cfe75251f6822b16328f96cbcb585eb8005bf135e9927',2),
('Ian','ian@gmail.com','51d596dd37894408d47df2d7e38f6da8:d431d67980ba9471029b3d50b60e3fc9c1317b544295a33d6220875ece55ed6d3a093378565598dfc74cfe75251f6822b16328f96cbcb585eb8005bf135e9927',2),
('Josue','josue@gmail.com','51d596dd37894408d47df2d7e38f6da8:d431d67980ba9471029b3d50b60e3fc9c1317b544295a33d6220875ece55ed6d3a093378565598dfc74cfe75251f6822b16328f96cbcb585eb8005bf135e9927',2);

INSERT INTO reportes (descripcion,url_imagen,lugar,id_usuario,id_categoria,id_estado,prioridad) VALUES
('Bote de basura desbordado junto a la cafetería',NULL,'Edificio C',2,1,1,NULL),
('Piso mojado y sin señalización en el pasillo','/img/demo.svg','Edificio B',3,2,2,'ALTA'),
('Lavabo con fuga de agua en los baños',NULL,'Edificio A',4,4,1,'MEDIA'),
('Banca rota en el patio central','/img/demo.svg','Edificio D',2,3,3,'BAJA'),
('Pasto crecido y bolsas en el área verde',NULL,'Edificio E',3,5,2,'MEDIA');

INSERT INTO comentarios (texto,id_reporte,id_usuario) VALUES
('Ya van dos días así.',1,3),
('Pusieron un cono, pero falta secar.',2,4),
('Gracias por avisar.',2,1),
('Quedó listo, muchas gracias.',4,2),
('¿Para cuándo se atiende?',5,4);

INSERT INTO revisiones (id_reporte,id_admin,id_estado,observacion) VALUES
(2,1,2,'Se asignó personal de limpieza'),
(4,1,3,'Banca retirada y reparada'),
(5,1,2,'En atención esta semana');

COMMIT;