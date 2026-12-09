'use strict';

const express = require('express');
const multer = require('multer');
const mysql = require('mysql2/promise');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const {
  DB_HOST = 'localhost',
  DB_PORT = 3306,
  DB_USER = 'root',
  DB_PASS = '',
  DB_NAME = 'ecocampus',
  SECRET = 'cambia-esta-clave-secreta',
  PORT = 3000
} = process.env;

const pool = mysql.createPool({
  host: DB_HOST,
  port: Number(DB_PORT),
  user: DB_USER,
  password: DB_PASS,
  database: DB_NAME,
  charset: 'utf8mb4',
  connectionLimit: 10
});

const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const igual = (a, b) => {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);

  return bufferA.length === bufferB.length &&
    crypto.timingSafeEqual(bufferA, bufferB);
};

const hash = password => {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(password, salt, 64).toString('hex');

  return `${salt}:${key}`;
};

const verifica = (password, hashedPassword) => {
  if (!hashedPassword) return false;

  const [salt, key] = hashedPassword.split(':');
  if (!salt || !key) return false;

  return igual(
    crypto.scryptSync(password, salt, 64).toString('hex'),
    key
  );
};

const firma = dato =>
  crypto.createHmac('sha256', SECRET).update(dato).digest('base64url');

const crearToken = usuario => {
  const payload = Buffer.from(JSON.stringify({
    id: usuario.id_usuario,
    rol: usuario.rol,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  })).toString('base64url');

  return `${payload}.${firma(payload)}`;
};

function auth(req, res, next) {
  const authorization = req.headers.authorization || '';
  const [payload, signature] = authorization.replace(/^Bearer\s+/i, '').split('.');

  if (payload && signature) {
    try {
      if (igual(signature, firma(payload))) {
        const decoded = JSON.parse(
          Buffer.from(payload, 'base64url').toString('utf8')
        );

        if (decoded.exp > Date.now()) {
          req.usuario = decoded;
        }
      }
    } catch {
      // Token inválido: continuar como visitante
    }
  }

  next();
}

const requiereSesion = (req, res, next) =>
  req.usuario
    ? next()
    : res.status(401).json({ error: 'Inicia sesión' });

const soloPersonal = (req, res, next) =>
  req.usuario?.rol === 'PERSONAL'
    ? next()
    : res.status(403).json({ error: 'Solo el personal de limpieza' });

const EXTENSIONES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const subir = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, callback) =>
      callback(null, `${crypto.randomUUID()}${EXTENSIONES[file.mimetype]}`)
  }),
  limits: {
    fileSize: 5 * 102*

app.listen(PORT, process.env.IP, () =>
  console.log(`EcoCampus en http://localhost:${PORT}`));
