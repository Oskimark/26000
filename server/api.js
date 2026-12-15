import express from 'express';
import bcrypt from 'bcryptjs';
import { query, transaccion } from './db.js';
import {
  firmarToken,
  requiereAuth,
  requiereAdmin,
  requiereSuperAdmin,
  requierePermiso,
  invalidarCacheOperador,
} from './auth.js';
import { normalizarPermisos, tienePermiso } from '../shared/permisos.js';
import {
  ErrorNegocio, crearViaje, listarTurno, listarHistorialRango, listarViajesRecepcion, listarProgramadosFuturos, asignarChofer, asignarMovil,
  registrarFin, registrarAvisado, cambiarCancelacion, sugerirDirecciones, obtenerViaje,
  obtenerFichaViaje, editarFichaViaje, obtenerNombrePorTelefono,
  buscarViajesClientes, obtenerConfiguracion, actualizarConfiguracion, ejecutarProgramadosVencidos,
  listarCalles, crearCalle, actualizarCalle, eliminarCalle, restaurarCatalogoCalles,
  obtenerTurnoActual, obtenerInfoCambioTurno, avanzarTurnoManual, obtenerEstadisticas,
  listarMoviles, crearMovil, actualizarMovil, eliminarMovil, listarMovilesTurno,
  asignarChoferAMovilEnTurno, copiarMovilesDeTurno, obtenerHistorialMoviles,
} from './viajes.js';
import { turnoDe, turnoSiguiente, turnoAnterior, proximoTurnoSegunReloj, describirTurno, validarTurno } from '../shared/turnos.js';

const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Hash señuelo para igualar el tiempo de respuesta cuando el usuario no existe (evita enumeración por timing)
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('clave-senuelo-anti-timing-26000', 10);

// Protección contra ataques de fuerza bruta en /login
const VENTANA_LOGIN_MS = 5 * 60_000;
const MAX_INTENTOS_LOGIN = 10;
const intentosLogin = new Map();

function verificarLimiteLogin(clave) {
  const ahora = Date.now();
  if (intentosLogin.size > 5000) {
    for (const [k, v] of intentosLogin.entries()) {
      if (ahora > v.expira) intentosLogin.delete(k);
    }
  }
  const reg = intentosLogin.get(clave);
  if (!reg || ahora > reg.expira) return;
  if (reg.intentos >= MAX_INTENTOS_LOGIN) {
    throw new ErrorNegocio(
      'Demasiados intentos de inicio de sesión fallidos. Esperá unos minutos antes de volver a intentar.',
      429,
    );
  }
}

function registrarFalloLogin(clave) {
  const ahora = Date.now();
  const reg = intentosLogin.get(clave);
  if (!reg || ahora > reg.expira) {
    intentosLogin.set(clave, { intentos: 1, expira: ahora + VENTANA_LOGIN_MS });
  } else {
    reg.intentos += 1;
  }
}

export function crearApi({ notificar }) {
  const api = express.Router();
  api.use(express.json({ limit: '100kb' }));

  // ---------- Sesión ----------
  api.post('/login', a(async (req, res) => {
    const { usuario, password } = req.body || {};
    const usuLimpio = String(usuario || '').trim().slice(0, 80);
    const passStr = String(password || '').slice(0, 128);
    const ip = String(req.ip || req.socket?.remoteAddress || 'local');
    const claveIpUsuario = `${ip}:${usuLimpio.toLowerCase()}`;

    verificarLimiteLogin(ip);
    verificarLimiteLogin(claveIpUsuario);

    const { rows } = await query('SELECT * FROM operadores WHERE usuario = $1 AND activo', [usuLimpio]);
    const op = rows[0];
    const hashComparar = op ? op.password_hash : DUMMY_BCRYPT_HASH;
    const coincide = await bcrypt.compare(passStr, hashComparar);

    if (!op || !coincide) {
      registrarFalloLogin(ip);
      registrarFalloLogin(claveIpUsuario);
      throw new ErrorNegocio('Usuario o contraseña incorrectos', 401);
    }

    intentosLogin.delete(claveIpUsuario);
    const operador = {
      id: op.id,
      usuario: op.usuario,
      nombre: op.nombre,
      rol: op.rol,
      permisos: normalizarPermisos(op.permisos, op.rol),
    };
    res.json({ token: firmarToken(operador), operador });
  }));

  api.use(requiereAuth);

  api.get('/yo', a(async (req, res) => {
    const { rows } = await query('SELECT id, usuario, nombre, rol, activo, permisos FROM operadores WHERE id = $1', [req.operador.id]);
    const op = rows[0];
    if (!op || !op.activo) throw new ErrorNegocio('Operador inactivo o no encontrado', 401);
    res.json({
      id: op.id,
      usuario: op.usuario,
      nombre: op.nombre,
      rol: op.rol,
      permisos: normalizarPermisos(op.permisos, op.rol),
    });
  }));

  // ---------- Configuración ----------
  api.get('/configuracion', a(async (req, res) => {
    res.json(await obtenerConfiguracion());
  }));

  api.put('/configuracion', requierePermiso('admin_configuracion'), a(async (req, res) => {
    const cfg = await actualizarConfiguracion(req.body || {});
    await ejecutarProgramadosVencidos();
    notificar('configuracion', cfg);
    notificar('viajes');
    res.json(cfg);
  }));

  // ---------- Turnos ----------
  api.get('/turnos/actual', a(async (req, res) => {
    const ahora = new Date();
    const actual = await obtenerTurnoActual( undefined, ahora);
    res.json({
      ahora: ahora.toISOString(),
      actual: describirTurno(actual),
      siguiente: describirTurno(proximoTurnoSegunReloj(actual, ahora)),
      anterior: describirTurno(turnoAnterior(actual)),
    });
  }));

  api.get('/turnos/cambio-info', requierePermiso('recepcion'), a(async (req, res) => {
    res.json(await obtenerInfoCambioTurno());
  }));

  api.post('/turnos/cambiar', requierePermiso('recepcion'), a(async (req, res) => {
    const { actual, nuevo } = await avanzarTurnoManual(req.operador.id);
    notificar('turno', describirTurno(nuevo));
    notificar('moviles', nuevo);
    res.json({ ok: true, nuevo: describirTurno(nuevo), anterior: describirTurno(actual) });
  }));

  const turnoDeParams = (req) => {
    const { fecha, tipo } = req.params;
    if (!validarTurno(fecha, tipo)) throw new ErrorNegocio('Turno inválido');
    return { fecha, tipo };
  };

  api.get('/turnos/:fecha/:tipo/choferes', a(async (req, res) => {
    const t = turnoDeParams(req);
    const { rows } = await query(
      `SELECT c.id, c.nombre FROM turno_choferes tc JOIN choferes c ON c.id = tc.chofer_id
       WHERE tc.fecha_turno = $1 AND tc.tipo_turno = $2 AND c.activo ORDER BY c.nombre`,
      [t.fecha, t.tipo],
    );
    res.json(rows);
  }));

  api.put('/turnos/:fecha/:tipo/choferes', requierePermiso('choferes_asignar'), a(async (req, res) => {
    const t = turnoDeParams(req);
    const ids = [...new Set((req.body?.choferIds || []).map(Number).filter(Boolean))];
    await query('DELETE FROM turno_choferes WHERE fecha_turno = $1 AND tipo_turno = $2', [t.fecha, t.tipo]);
    if (ids.length) {
      await query(
        `INSERT INTO turno_choferes (fecha_turno, tipo_turno, chofer_id)
         SELECT $1, $2, id FROM choferes WHERE id = ANY($3::int[]) AND activo`,
        [t.fecha, t.tipo, ids],
      );
    }
    notificar('choferes', t);
    res.json({ ok: true });
  }));

  const requiereGestionMovilesTurno = (req, res, next) => {
    if (tienePermiso(req.operador, 'choferes_asignar') || tienePermiso(req.operador, 'admin_moviles')) {
      return next();
    }
    return next(new ErrorNegocio('No tenés permisos para modificar los móviles del turno', 403));
  };

  api.get('/turnos/:fecha/:tipo/moviles', a(async (req, res) => {
    const t = turnoDeParams(req);
    res.json(await listarMovilesTurno(t));
  }));

  api.put('/turnos/:fecha/:tipo/moviles/:movilId', requiereGestionMovilesTurno, a(async (req, res) => {
    const t = turnoDeParams(req);
    const movilId = Number(req.params.movilId);
    if (!movilId) throw new ErrorNegocio('ID de móvil inválido');
    const resultado = await asignarChoferAMovilEnTurno(t, movilId, req.body || {}, req.operador.id);
    notificar('moviles', t);
    res.json(resultado);
  }));

  api.post('/turnos/:fecha/:tipo/moviles/copiar', requiereGestionMovilesTurno, a(async (req, res) => {
    const t = turnoDeParams(req);
    const { fechaOrigen, tipoOrigen } = req.body || {};
    const origen = validarTurno(fechaOrigen, tipoOrigen)
      ? { fecha: fechaOrigen, tipo: tipoOrigen }
      : turnoAnterior(t);
    const resultado = await copiarMovilesDeTurno(t, origen, req.operador.id);
    notificar('moviles', t);
    res.json(resultado);
  }));

  api.get('/turnos/:fecha/:tipo/viajes', a(async (req, res) => {
    const t = turnoDeParams(req);
    const actual = await obtenerTurnoActual();
    const esTurnoActual = t.fecha === actual.fecha && t.tipo === actual.tipo;
    if (esTurnoActual) {
      if (!tienePermiso(req.operador, 'recepcion') && !tienePermiso(req.operador, 'historial')) {
        throw new ErrorNegocio('Sin permisos para ver el turno', 403);
      }
    } else {
      if (!tienePermiso(req.operador, 'historial')) {
        throw new ErrorNegocio('Sin permiso para ver historial de turnos', 403);
      }
    }
    const [viajes, futuros, cfg] = await Promise.all([
      esTurnoActual ? listarViajesRecepcion(t) : listarTurno(t),
      listarProgramadosFuturos(t),
      obtenerConfiguracion(),
    ]);
    res.json({
      turno: describirTurno(t),
      viajes,
      futuros,
      anteriores: [],
      configuracion: cfg,
    });
  }));

  api.get('/historial/viajes', requierePermiso('historial'), a(async (req, res) => {
    const { desde, hasta, fecha, tipoTurno, tipo, q, limite } = req.query;
    const resultado = await listarHistorialRango({
      desde: desde || fecha,
      hasta: hasta || fecha,
      tipoTurno: tipoTurno ?? tipo ?? '',
      q: q || '',
      limite,
    });
    res.json(resultado);
  }));

  // ---------- Viajes ----------
  api.post('/viajes', requierePermiso('recepcion_toma'), a(async (req, res) => {
    const viaje = await crearViaje(req.body || {}, req.operador.id);
    notificar('viajes', { id: viaje.id });
    res.status(201).json(viaje);
  }));

  api.get('/viajes/:id', a(async (req, res) => res.json(await obtenerViaje(Number(req.params.id)))));

  api.get('/viajes/:id/ficha', a(async (req, res) => {
    res.json(await obtenerFichaViaje(Number(req.params.id)));
  }));

  api.put('/viajes/:id', requierePermiso('recepcion_ficha'), a(async (req, res) => {
    const resultado = await editarFichaViaje(Number(req.params.id), req.body || {}, req.operador.id);
    notificar('viajes', { id: Number(req.params.id) });
    res.json(resultado);
  }));

  api.put('/viajes/:id/movil', requierePermiso('recepcion_chofer'), a(async (req, res) => {
    const viaje = await asignarMovil(Number(req.params.id), req.body?.movilId, req.operador.id);
    notificar('viajes', { id: viaje.id });
    res.json(viaje);
  }));

  api.put('/viajes/:id/chofer', requierePermiso('recepcion_chofer'), a(async (req, res) => {
    const viaje = req.body?.movilId !== undefined
      ? await asignarMovil(Number(req.params.id), req.body.movilId, req.operador.id)
      : await asignarChofer(Number(req.params.id), req.body?.choferId, req.operador.id);
    notificar('viajes', { id: viaje.id });
    res.json(viaje);
  }));

  api.put('/viajes/:id/fin', requierePermiso('recepcion'), a(async (req, res) => {
    const viaje = await registrarFin(Number(req.params.id), req.body || {});
    notificar('viajes', { id: viaje.id });
    res.json(viaje);
  }));

  api.put('/viajes/:id/avisado', requierePermiso('recepcion_avisar'), a(async (req, res) => {
    const viaje = await registrarAvisado(Number(req.params.id), req.body || {}, req.operador.id);
    notificar('viajes', { id: viaje.id });
    res.json(viaje);
  }));

  api.put('/viajes/:id/cancelado', requierePermiso('recepcion_cancelar'), a(async (req, res) => {
    const viaje = await cambiarCancelacion(Number(req.params.id), req.body?.cancelado, req.operador.id);
    notificar('viajes', { id: viaje.id });
    res.json(viaje);
  }));

  api.get('/direcciones', a(async (req, res) => {
    res.json(await sugerirDirecciones({ q: req.query.q, telefono: req.query.telefono }));
  }));

  // ---------- Clientes y Estadísticas ----------
  api.get('/clientes/nombre', a(async (req, res) => {
    const nombre = await obtenerNombrePorTelefono(req.query.telefono);
    res.json({ nombre });
  }));

  api.get('/clientes', requierePermiso('clientes'), a(async (req, res) => {
    res.json(await buscarViajesClientes(req.query));
  }));

  // ---------- Choferes ----------
  api.get('/choferes', a(async (req, res) => {
    const { rows } = await query('SELECT id, nombre, activo FROM choferes ORDER BY activo DESC, nombre');
    res.json(rows);
  }));

  api.post('/choferes', requierePermiso('admin_choferes'), a(async (req, res) => {
    const nombre = String(req.body?.nombre || '').trim().slice(0, 100);
    if (!nombre) throw new ErrorNegocio('Falta el nombre');
    const { rows } = await query('INSERT INTO choferes (nombre) VALUES ($1) RETURNING id, nombre, activo', [nombre]);
    notificar('choferes');
    res.status(201).json(rows[0]);
  }));

  api.put('/choferes/:id', requierePermiso('admin_choferes'), a(async (req, res) => {
    const nombre = String(req.body?.nombre || '').trim().slice(0, 100);
    if (!nombre) throw new ErrorNegocio('Falta el nombre');
    const { rows } = await query(
      'UPDATE choferes SET nombre = $1, activo = $2 WHERE id = $3 RETURNING id, nombre, activo',
      [nombre, req.body?.activo !== false, Number(req.params.id)],
    );
    if (!rows[0]) throw new ErrorNegocio('Chofer inexistente', 404);
    notificar('choferes');
    res.json(rows[0]);
  }));

  api.delete('/choferes/:id', requierePermiso('admin_choferes'), a(async (req, res) => {
    const id = Number(req.params.id);
    if (!id) throw new ErrorNegocio('ID de chofer inválido');
    const eliminado = await transaccion(async (client) => {
      await client.query('DELETE FROM turno_choferes WHERE chofer_id = $1', [id]);
      await client.query('UPDATE turno_moviles SET chofer_id = NULL WHERE chofer_id = $1', [id]);
      await client.query('UPDATE movil_chofer_historial SET hasta = now() WHERE chofer_id = $1 AND hasta IS NULL', [id]);
      await client.query('UPDATE viajes SET chofer_id = NULL WHERE chofer_id = $1', [id]);
      const { rows } = await client.query('DELETE FROM choferes WHERE id = $1 RETURNING id, nombre', [id]);
      if (!rows[0]) throw new ErrorNegocio('Chofer inexistente', 404);
      return rows[0];
    });
    notificar('choferes');
    notificar('moviles');
    notificar('viajes');
    res.json(eliminado);
  }));

  // ---------- Móviles ----------
  api.get('/moviles/historial', a(async (req, res) => {
    res.json(await obtenerHistorialMoviles(req.query));
  }));

  api.get('/moviles', a(async (req, res) => {
    res.json(await listarMoviles({ fecha: req.query.fecha, tipo: req.query.tipo }));
  }));

  api.post('/moviles', requierePermiso('admin_moviles'), a(async (req, res) => {
    const movil = await crearMovil(req.body || {}, req.operador.id);
    notificar('moviles');
    res.status(201).json(movil);
  }));

  api.put('/moviles/:id', requierePermiso('admin_moviles'), a(async (req, res) => {
    const movil = await actualizarMovil(Number(req.params.id), req.body || {});
    notificar('moviles');
    notificar('viajes');
    res.json(movil);
  }));

  api.delete('/moviles/:id', requierePermiso('admin_moviles'), a(async (req, res) => {
    const eliminado = await eliminarMovil(Number(req.params.id));
    notificar('moviles');
    notificar('viajes');
    res.json(eliminado);
  }));

  // ---------- Operadores ----------
  api.get('/operadores', requiereSuperAdmin, a(async (req, res) => {
    const { rows } = await query('SELECT id, usuario, nombre, rol, activo, permisos FROM operadores ORDER BY activo DESC, nombre');
    res.json(rows.map((r) => ({ ...r, permisos: normalizarPermisos(r.permisos, r.rol) })));
  }));

  api.post('/operadores', requiereSuperAdmin, a(async (req, res) => {
    const { usuario, nombre, password, rol, permisos } = req.body || {};
    const usuLimpio = String(usuario || '').trim().slice(0, 80);
    const nomLimpio = String(nombre || '').trim().slice(0, 100);
    const passStr = String(password || '');
    if (!usuLimpio || !nomLimpio || !passStr) throw new ErrorNegocio('Completá usuario, nombre y contraseña');
    if (passStr.length < 4 || passStr.length > 128) {
      throw new ErrorNegocio('La contraseña debe tener entre 4 y 128 caracteres');
    }
    const rolEfectivo = rol === 'admin' ? 'admin' : 'operador';
    const perms = JSON.stringify(normalizarPermisos(permisos, rolEfectivo));
    const hash = await bcrypt.hash(passStr, 10);
    try {
      const { rows } = await query(
        `INSERT INTO operadores (usuario, nombre, password_hash, rol, permisos) VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING id, usuario, nombre, rol, activo, permisos`,
        [usuLimpio, nomLimpio, hash, rolEfectivo, perms],
      );
      const creado = rows[0];
      res.status(201).json({ ...creado, permisos: normalizarPermisos(creado.permisos, creado.rol) });
    } catch (err) {
      if (err.code === '23505') throw new ErrorNegocio('Ese usuario ya existe');
      throw err;
    }
  }));

  api.put('/operadores/:id', requiereSuperAdmin, a(async (req, res) => {
    const id = Number(req.params.id);
    const { nombre, password, rol, activo, permisos } = req.body || {};
    const nomLimpio = String(nombre || '').trim().slice(0, 100);
    if (!nomLimpio) throw new ErrorNegocio('Falta el nombre');
    if (id === req.operador.id && (activo === false || rol !== 'admin')) {
      throw new ErrorNegocio('No podés quitarte el rol de administrador ni desactivarte');
    }
    const passStr = password ? String(password) : '';
    if (passStr && (passStr.length < 4 || passStr.length > 128)) {
      throw new ErrorNegocio('La contraseña debe tener entre 4 y 128 caracteres');
    }
    const rolEfectivo = rol === 'admin' ? 'admin' : 'operador';
    const perms = permisos !== undefined ? JSON.stringify(normalizarPermisos(permisos, rolEfectivo)) : null;
    const hash = passStr ? await bcrypt.hash(passStr, 10) : null;
    const { rows } = await query(
      `UPDATE operadores SET nombre = $1, rol = $2, activo = $3, password_hash = COALESCE($4, password_hash), permisos = COALESCE($5::jsonb, permisos)
       WHERE id = $6 RETURNING id, usuario, nombre, rol, activo, permisos`,
      [nomLimpio, rolEfectivo, activo !== false, hash, perms, id],
    );
    if (!rows[0]) throw new ErrorNegocio('Operador inexistente', 404);
    invalidarCacheOperador(id);
    const modificado = rows[0];
    res.json({ ...modificado, permisos: normalizarPermisos(modificado.permisos, modificado.rol) });
  }));

  // ---------- Catálogo de Calles (San José de Mayo) ----------
  api.get('/calles', a(async (req, res) => {
    res.json(await listarCalles({ q: req.query.q }));
  }));

  api.post('/calles', requierePermiso('admin_calles'), a(async (req, res) => {
    const calle = await crearCalle(req.body || {});
    res.status(201).json(calle);
  }));

  api.post('/calles/restaurar', requierePermiso('admin_calles'), a(async (req, res) => {
    res.json(await restaurarCatalogoCalles());
  }));

  api.put('/calles/:id', requierePermiso('admin_calles'), a(async (req, res) => {
    const calle = await actualizarCalle(Number(req.params.id), req.body || {});
    notificar('viajes');
    res.json(calle);
  }));

  api.delete('/calles/:id', requierePermiso('admin_calles'), a(async (req, res) => {
    const eliminada = await eliminarCalle(Number(req.params.id));
    res.json(eliminada);
  }));

  // ---------- Estadísticas y Analítica ----------
  api.get('/admin/estadisticas', requierePermiso('admin_estadisticas'), a(async (req, res) => {
    res.json(await obtenerEstadisticas(req.query));
  }));

  // ---------- Errores ----------
  api.use((err, req, res, _next) => {
    if (err instanceof ErrorNegocio) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor' });
  });

  return api;
}
