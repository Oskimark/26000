// Reglas de negocio de los viajes.
import { query, transaccion, sembrarCallesIniciales } from './db.js';
import { geocodificarDireccion } from './geocoding.js';
import {
  turnoDe,
  turnoSiguiente,
  turnoAnterior,
  describirTurno,
  rangoTurno,
  parsearHora,
  proximaOcurrencia,
  calcularFechaParaTipoTurno,
  proximoTurnoSegunReloj,
} from '../shared/turnos.js';
import { ordenarViajesVisuales } from '../shared/viajesOrden.js';
import { ordenarMoviles, compararMoviles } from '../shared/movilesOrden.js';
import { filtrarViajesHistorial } from '../shared/historialOrden.js';

export class ErrorNegocio extends Error {
  constructor(mensaje, status = 400) {
    super(mensaje);
    this.status = status;
  }
}

export function normalizarDireccion(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function limpiarDireccion(texto) {
  return String(texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 250);
}

export function normalizarTelefono(texto) {
  return String(texto ?? '').replace(/\D/g, '').slice(0, 30);
}

/**
 * Clave fonética rioplatense para tolerar errores de ortografía o tipeo en calles
 * (ej: b/v, s/c/z, ll/y, h muda, letras repetidas).
 */
export function claveFonetica(texto) {
  return normalizarDireccion(texto)
    .replace(/h/g, '')
    .replace(/v/g, 'b')
    .replace(/z/g, 's')
    .replace(/c([ei])/g, 's$1')
    .replace(/ll/g, 'y')
    .replace(/qu([ei])/g, 'k$1')
    .replace(/([a-z])\1+/g, '$1');
}

/**
 * Distancia de Levenshtein acotada para tolerar errores de tipeo (letras invertidas o faltantes).
 */
function distanciaEdicion(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + costo);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/**
 * Desglosa el texto ingresado respetando el orden estándar de ingreso:
 * SIEMPRE <número> y luego <calle> (ej: "450 Artigas", "1250 Batlle y Ordóñez").
 * Contempla calles cuyo nombre empieza con número ("18 de Julio", "25 de Mayo", etc.).
 */
export function desglosarNumeroYCalle(texto) {
  const limpio = limpiarDireccion(texto);
  if (!limpio) return { numero: '', calle: '' };

  // Si empieza con un número de puerta seguido de la calle: ej "450 Artigas" o "450 bis Artigas"
  const m = limpio.match(/^(\d{1,5}[a-zA-Z]?(?:\s+bis)?)\s+(.+)$/i);
  if (m) {
    const posibleNum = m[1].trim();
    const resto = m[2].trim();
    // Excepción: el operador escribió solo el nombre de una calle con fecha patria sin número de puerta adelante
    // (ej: "18 de Julio", "25 de Mayo", "25 de Agosto", "19 de Abril", "12 de Octubre")
    if (/^(18|25|19|12|33)$/i.test(posibleNum) && /^de\s+/i.test(resto)) {
      return { numero: '', calle: limpio };
    }
    return { numero: posibleNum, calle: resto };
  }

  // Si solo escribió el número hasta ahora (ej: "450")
  if (/^\d{1,5}[a-zA-Z]?$/.test(limpio)) {
    return { numero: limpio, calle: '' };
  }

  return { numero: '', calle: limpio };
}

const CONECTORES_CALLE = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'al', 'a', 'y']);

function palabrasSignificativas(textoNorm) {
  return String(textoNorm || '')
    .split(' ')
    .filter((p) => p.length > 0 && !CONECTORES_CALLE.has(p));
}

/**
 * Referencias habituales de ubicación de pasajeros cuando la dirección es un sitio (sin número de puerta).
 */
const REFERENCIAS_PUNTO_COMUNES = [
  { id: 'ref-emergencia', nombre: 'Emergencia', nombre_normalizado: 'emergencia', alias: 'emergencias, urgencia, urgencias, puerta emergencia' },
  { id: 'ref-policlinica', nombre: 'Policlínica', nombre_normalizado: 'policlinica', alias: 'policlinicas, policlinico, consultorios' },
  { id: 'ref-entrada', nombre: 'Entrada Principal', nombre_normalizado: 'entrada principal', alias: 'entrada, puerta principal, acceso principal' },
  { id: 'ref-maternidad', nombre: 'Maternidad', nombre_normalizado: 'maternidad', alias: '' },
  { id: 'ref-internacion', nombre: 'Internación', nombre_normalizado: 'internacion', alias: 'salas' },
  { id: 'ref-laboratorio', nombre: 'Laboratorio', nombre_normalizado: 'laboratorio', alias: '' },
  { id: 'ref-boleterias', nombre: 'Boleterías', nombre_normalizado: 'boleterias', alias: 'boleteria, andenes, anden' },
  { id: 'ref-administracion', nombre: 'Administración', nombre_normalizado: 'administracion', alias: '' },
  { id: 'ref-piscina', nombre: 'Piscina', nombre_normalizado: 'piscina', alias: 'piscinas' },
  { id: 'ref-kartodromo', nombre: 'Kartódromo', nombre_normalizado: 'kartodromo', alias: '' },
  { id: 'ref-cancha', nombre: 'Cancha', nombre_normalizado: 'cancha', alias: 'canchas' },
  { id: 'ref-porton', nombre: 'Portón', nombre_normalizado: 'porton', alias: 'puerta' },
  { id: 'ref-parada', nombre: 'Parada', nombre_normalizado: 'parada', alias: '' },
];

/**
 * Compara palabra por palabra (ignorando conectores como "de"/"del") tolerando errores de tipeo
 * como "Camaino carreton" -> "Camino Carretón" / "Camino del Carretón".
 */
function evaluarCoincidenciaPalabras(fragNorm, candNorm) {
  const pFrag = palabrasSignificativas(fragNorm);
  const pCand = palabrasSignificativas(candNorm);
  if (!pFrag.length || !pCand.length || pFrag.length > pCand.length) {
    return { esCompleta: false, puntaje: 0 };
  }

  let totalDist = 0;
  let ultimaCompleta = false;

  for (let i = 0; i < pFrag.length; i++) {
    const wf = pFrag[i];
    const wc = pCand[i];
    const esUltima = i === pFrag.length - 1;
    let wordDist = 99;
    let wordCompleta = false;

    if (wf === wc) {
      wordDist = 0;
      wordCompleta = true;
    } else if (claveFonetica(wf) === claveFonetica(wc)) {
      wordDist = 0.5;
      wordCompleta = true;
    } else if (wf.length >= 4 && wc.length >= 4) {
      const d = distanciaEdicion(wf, wc);
      if (d <= 1 || (wf.length >= 6 && d <= 2)) {
        wordDist = d;
        wordCompleta = true;
      }
    }

    if (!wordCompleta && esUltima) {
      if (wc.startsWith(wf)) {
        wordDist = 0.5;
      } else if (wf.length >= 2 && claveFonetica(wc).startsWith(claveFonetica(wf))) {
        wordDist = 1;
      } else if (wf.length >= 4 && distanciaEdicion(wf, wc.slice(0, wf.length)) <= 1) {
        wordDist = 1.5;
      }
    }

    if (wordDist >= 99) return { esCompleta: false, puntaje: 0 };
    totalDist += wordDist;
    if (esUltima) ultimaCompleta = wordCompleta;
  }

  if (totalDist > 2.5) return { esCompleta: false, puntaje: 0 };

  const esCompleta = pFrag.length === pCand.length && ultimaCompleta;
  if (esCompleta) {
    if (totalDist === 0) return { esCompleta: true, puntaje: 112 };
    if (totalDist <= 1) return { esCompleta: true, puntaje: 95 };
    return { esCompleta: true, puntaje: 86 };
  }

  return { esCompleta: false, puntaje: Math.max(55, 84 - Math.round(totalDist * 10)) };
}

/**
 * Busca si un fragmento corresponde de forma completa (exacta, por alias, fonética o con error de tipeo)
 * a una calle o sitio del catálogo.
 */
function buscarSitioCompleto(frag, listaCatalogo) {
  const fNorm = normalizarDireccion(frag);
  const fFon = claveFonetica(frag);
  if (!fNorm) return null;

  let mejor = null;
  let mejorPuntaje = 0;

  for (const c of listaCatalogo) {
    const listaAlias = String(c.alias || '')
      .split(',')
      .map((a) => normalizarDireccion(a))
      .filter(Boolean);
    const candidatos = [c.nombre_normalizado, ...listaAlias];

    for (let idx = 0; idx < candidatos.length; idx++) {
      const candNorm = candidatos[idx];
      let pt = 0;
      if (candNorm === fNorm) {
        pt = idx === 0 ? 120 : 118;
      } else if (claveFonetica(candNorm) === fFon) {
        pt = idx === 0 ? 110 : 108;
      } else {
        const ev = evaluarCoincidenciaPalabras(fNorm, candNorm);
        if (ev.esCompleta) pt = ev.puntaje;
      }
      if (pt > mejorPuntaje) {
        mejorPuntaje = pt;
        mejor = c;
      }
    }
  }

  return mejor;
}

/**
 * Cuando una dirección no comienza con número de puerta, suele ser un sitio o camino seguido
 * de la referencia del punto donde se encuentra el pasajero:
 * ej: "Camaino carreton km 28", "amsj artigas", "amsj emergencia", "plaza 33 asamblea".
 */
function desglosarSitioYReferencia(textoLimpio, callesActivas) {
  const palabras = limpiarDireccion(textoLimpio).split(' ').filter(Boolean);
  if (palabras.length < 2) return null;

  for (let k = palabras.length - 1; k >= 1; k--) {
    const parteSitio = palabras.slice(0, k).join(' ');
    const parteRef = palabras.slice(k).join(' ');
    const sitio = buscarSitioCompleto(parteSitio, callesActivas);
    if (sitio) {
      const mCon = parteRef.match(/^(por|esq\.?|esquina|y|frente\s+a)\s+(.+)$/i);
      const conector = mCon ? mCon[1].toLowerCase().replace(/\.$/, '') : '';
      const restoRef = mCon ? mCon[2].trim() : parteRef.trim();
      return { sitio, parteSitio, parteRef, conector, restoRef };
    }
  }
  return null;
}

function formatearReferenciaPunto(restoRef, callesActivas) {
  const limpio = limpiarDireccion(restoRef);
  if (!limpio) return { texto: '', esReconocida: false };

  // Referencia de kilómetro: ej "km 28", "km28", "kilometro 28"
  const mKm = limpio.match(/^k(?:m|il[oó]metros?)?\.?\s*(\d+(?:[.,]\d+)?(?:\s+.*)?)$/i);
  if (mKm) {
    return { texto: `km ${mKm[1].trim()}`, esReconocida: true };
  }

  // Referencia común de punto (Emergencia, Policlínica, Entrada Principal, etc.)
  const refComun = buscarSitioCompleto(limpio, REFERENCIAS_PUNTO_COMUNES);
  if (refComun) {
    return { texto: refComun.nombre, esReconocida: true };
  }

  // Calle de referencia (ej: "amsj artigas" -> "Artigas", "plaza 33 asamblea" -> "Asamblea")
  const calleRef = buscarSitioCompleto(limpio, callesActivas);
  if (calleRef) {
    return { texto: calleRef.nombre, esReconocida: true };
  }

  return { texto: limpio, esReconocida: false };
}

const DIAS_NOMBRES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

const SELECT_VIAJE = `
  SELECT v.id, v.numero,
         CASE WHEN v.numero IS NULL THEN NULL ELSE v.tipo_turno || lpad(v.numero::text, 3, '0') END AS numero_formateado,
         v.telefono, v.nombre_cliente, v.direccion_id, d.texto AS direccion,
         v.movil_id, COALESCE(v.movil_nombre, m.nombre) AS movil,
         v.chofer_id, COALESCE(v.chofer_nombre, c.nombre) AS chofer,
         v.operador_id, o.nombre AS operador,
         v.hora_toma, v.programado, v.hora_programada, v.hora_ejecucion,
         v.hora_asignacion, v.asignado_por, oa.nombre AS asignado_por_nombre,
         v.hora_avisado, v.avisado_por, oav.nombre AS avisado_por_nombre,
         v.hora_fin, v.cancelado, v.cancelado_por, oc.nombre AS cancelado_por_nombre,
         v.repetir_activo, v.repetir_modo, v.repetir_dias, v.repetir_hora, v.viaje_origen_id,
         v.fecha_turno, v.tipo_turno
  FROM viajes v
  JOIN direcciones d ON d.id = v.direccion_id
  LEFT JOIN moviles m ON m.id = v.movil_id
  LEFT JOIN choferes c ON c.id = v.chofer_id
  LEFT JOIN operadores o ON o.id = v.operador_id
  LEFT JOIN operadores oa ON oa.id = v.asignado_por
  LEFT JOIN operadores oav ON oav.id = v.avisado_por
  LEFT JOIN operadores oc ON oc.id = v.cancelado_por`;

// Ejecutados primero: el más nuevo primero (N° DESC), el más viejo al final (abajo).
// Luego los programados pendientes del turno ordenados por hora programada.
const ORDEN_LISTADO = `ORDER BY v.numero IS NULL, v.numero DESC, v.hora_programada, v.id DESC`;

export function limpiarNombreCliente(texto) {
  return String(texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export async function obtenerNombrePorTelefono(telefono, db = { query }) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return '';
  try {
    const { rows } = await db.query(
      `SELECT nombre_cliente FROM viajes
       WHERE telefono = $1 AND nombre_cliente <> ''
       ORDER BY id DESC LIMIT 1`,
      [tel],
    );
    return rows[0]?.nombre_cliente || '';
  } catch {
    return '';
  }
}

async function registrarHistorial(client, viajeId, operadorId, accion, detalle) {
  await client.query(
    `INSERT INTO viaje_historial (viaje_id, operador_id, accion, detalle)
     VALUES ($1, $2, $3, $4)`,
    [viajeId, operadorId || null, accion, detalle],
  );
}

export async function obtenerHistorialViaje(viajeId, db = { query }) {
  const { rows } = await db.query(
    `SELECT vh.id, vh.viaje_id, vh.operador_id, o.nombre AS operador,
            vh.fecha, vh.accion, vh.detalle
     FROM viaje_historial vh
     LEFT JOIN operadores o ON o.id = vh.operador_id
     WHERE vh.viaje_id = $1
     ORDER BY vh.fecha DESC, vh.id DESC`,
    [viajeId],
  );
  return rows;
}

// Cachés livianos en memoria para catálogos/configuración que casi nunca cambian.
// Se invalidan de inmediato al modificar calles, configuración o turno.
const DEFAULT_DB = { query };
let cacheConfig = null;
let cacheTurnoActual = null;
let cacheCallesActivas = null;

async function obtenerCallesActivas(db = DEFAULT_DB) {
  const esDefault = db === DEFAULT_DB || db?.query === query;
  if (esDefault && cacheCallesActivas) {
    return cacheCallesActivas;
  }
  const { rows } = await db.query(
    'SELECT id, nombre, nombre_normalizado, alias FROM calles WHERE activa = TRUE',
  );
  if (esDefault) {
    cacheCallesActivas = rows;
  }
  return rows;
}

export async function obtenerConfiguracion(db = DEFAULT_DB) {
  const esDefault = db === DEFAULT_DB || db?.query === query;
  if (esDefault && cacheConfig) {
    return cacheConfig;
  }
  try {
    const { rows } = await db.query(
      `SELECT clave, valor FROM configuracion
       WHERE clave IN ('minutos_aviso_programado', 'mostrar_nombre_recepcion', 'animacion_taxi_nuevo_viaje')`,
    );
    const mapa = Object.fromEntries(rows.map((r) => [r.clave, r.valor]));
    const min = Number(mapa.minutos_aviso_programado);
    const mostrarNombre = mapa.mostrar_nombre_recepcion !== 'false';
    const animacionTaxi = mapa.animacion_taxi_nuevo_viaje !== 'false';
    const resultado = {
      minutosAvisoProgramado: Number.isFinite(min) && min >= 0 ? min : 5,
      mostrarNombreRecepcion: mostrarNombre,
      animacionTaxiNuevoViaje: animacionTaxi,
    };
    if (esDefault) {
      cacheConfig = resultado;
    }
    return resultado;
  } catch {
    return { minutosAvisoProgramado: 5, mostrarNombreRecepcion: true, animacionTaxiNuevoViaje: true };
  }
}

export async function obtenerTurnoActual(db = DEFAULT_DB, ahora = new Date()) {
  const esDefault = db === DEFAULT_DB || db?.query === query;
  if (esDefault && cacheTurnoActual) {
    const { inicio, fin } = rangoTurno(cacheTurnoActual);
    const adelantadoMs = inicio.getTime() - ahora.getTime();
    const atrasadoMs = ahora.getTime() - fin.getTime();
    if (adelantadoMs <= 6 * 3600_000 && atrasadoMs <= 12 * 3600_000) {
      return cacheTurnoActual;
    }
    cacheTurnoActual = null;
  }
  try {
    const { rows } = await db.query(
      `SELECT clave, valor FROM configuracion WHERE clave IN ('turno_actual_fecha', 'turno_actual_tipo')`,
    );
    const mapa = Object.fromEntries(rows.map((r) => [r.clave, r.valor]));
    if (mapa.turno_actual_fecha && (mapa.turno_actual_tipo === 'A' || mapa.turno_actual_tipo === 'B')) {
      const guardado = {
        fecha: mapa.turno_actual_fecha,
        tipo: mapa.turno_actual_tipo,
      };
      const { inicio, fin } = rangoTurno(guardado);
      const adelantadoMs = inicio.getTime() - ahora.getTime();
      const atrasadoMs = ahora.getTime() - fin.getTime();

      // Si la fecha del turno guardado quedó desfasada en el futuro (> 6 hs antes de su inicio)
      // o muy atrás en el pasado (> 12 hs después de su cierre), sincronizar con la fecha calendario real.
      if (adelantadoMs > 6 * 3600_000 || atrasadoMs > 12 * 3600_000) {
        const fechaReal = calcularFechaParaTipoTurno(guardado.tipo, ahora);
        const corregido = { fecha: fechaReal, tipo: guardado.tipo };
        if (guardado.fecha > fechaReal) {
          // Reasignar choferes y viajes inmediatos que se hayan registrado con fecha futura adelantada
          await db.query(
            `INSERT INTO turno_choferes (fecha_turno, tipo_turno, chofer_id)
             SELECT $1, tipo_turno, chofer_id
             FROM turno_choferes
             WHERE fecha_turno > $1
             ON CONFLICT DO NOTHING`,
            [fechaReal],
          ).catch(() => {});
          await db.query(
            `DELETE FROM turno_choferes WHERE fecha_turno > $1`,
            [fechaReal],
          ).catch(() => {});
          await db.query(
            `INSERT INTO turno_moviles (fecha_turno, tipo_turno, movil_id, chofer_id, activo, asignado_en, asignado_por)
             SELECT $1, tipo_turno, movil_id, chofer_id, activo, asignado_en, asignado_por
             FROM turno_moviles
             WHERE fecha_turno > $1
             ON CONFLICT DO NOTHING`,
            [fechaReal],
          ).catch(() => {});
          await db.query(
            `DELETE FROM turno_moviles WHERE fecha_turno > $1`,
            [fechaReal],
          ).catch(() => {});
          await db.query(
            `UPDATE viajes
             SET fecha_turno = $1
             WHERE fecha_turno > $1 AND (NOT programado OR numero IS NOT NULL)`,
            [fechaReal],
          ).catch(() => {});
        }
        await fijarTurnoActual(corregido, db).catch(() => {});
        return corregido;
      }

      if (esDefault) cacheTurnoActual = guardado;
      return guardado;
    }
  } catch {
    // Si la tabla no existe o error, recurre al turno por hora
  }

  const porDefecto = turnoDe(ahora);
  await fijarTurnoActual(porDefecto, db).catch(() => {});
  return porDefecto;
}

export async function fijarTurnoActual(turno, db = { query }) {
  await db.query(
    `INSERT INTO configuracion (clave, valor) VALUES ('turno_actual_fecha', $1)
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
    [turno.fecha],
  );
  await db.query(
    `INSERT INTO configuracion (clave, valor) VALUES ('turno_actual_tipo', $1)
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
    [turno.tipo],
  );
  cacheTurnoActual = null;
  return turno;
}

export async function obtenerInfoCambioTurno(db = { query }, ahora = new Date()) {
  const actual = await obtenerTurnoActual(db, ahora);
  const siguiente = proximoTurnoSegunReloj(actual, ahora);

  const { rows: pendientes } = await db.query(
    `SELECT v.id, v.numero,
            CASE WHEN v.numero IS NULL THEN NULL ELSE v.tipo_turno || lpad(v.numero::text, 3, '0') END AS numero_formateado,
            v.tipo_turno, v.hora_toma, v.telefono, v.nombre_cliente, d.texto as direccion
     FROM viajes v
     JOIN direcciones d ON d.id = v.direccion_id
     WHERE v.fecha_turno = $1 AND v.tipo_turno = $2
       AND NOT v.programado
       AND v.movil_id IS NULL
       AND v.chofer_id IS NULL
       AND NOT v.cancelado
     ORDER BY v.numero ASC NULLS LAST, v.hora_toma ASC`,
    [actual.fecha, actual.tipo],
  );

  const { rows: stats } = await db.query(
    `SELECT
       COUNT(*) FILTER (WHERE NOT cancelado) AS total_activos,
       COUNT(*) FILTER (WHERE cancelado) AS total_cancelados,
       COUNT(DISTINCT movil_id) FILTER (WHERE movil_id IS NOT NULL AND NOT cancelado) AS total_moviles,
       COUNT(DISTINCT chofer_id) FILTER (WHERE chofer_id IS NOT NULL AND NOT cancelado) AS total_choferes
     FROM viajes
     WHERE fecha_turno = $1 AND tipo_turno = $2`,
    [actual.fecha, actual.tipo],
  );

  return {
    actual: describirTurno(actual),
    siguiente: describirTurno(siguiente),
    pendientes,
    puedeCambiar: pendientes.length === 0,
    resumen: {
      totalActivos: Number(stats[0]?.total_activos || 0),
      totalCancelados: Number(stats[0]?.total_cancelados || 0),
      totalMoviles: Number(stats[0]?.total_moviles || 0),
      totalChoferes: Number(stats[0]?.total_choferes || 0),
    },
  };
}

export async function avanzarTurnoManual(operadorId, db = { query }, ahora = new Date()) {
  return transaccion(async (client) => {
    const actual = await obtenerTurnoActual(client, ahora);

    const { rows: sinAsignar } = await client.query(
      `SELECT v.id, v.numero,
            CASE WHEN v.numero IS NULL THEN NULL ELSE v.tipo_turno || lpad(v.numero::text, 3, '0') END AS numero_formateado,
            v.tipo_turno, v.hora_toma, v.telefono, v.nombre_cliente, d.texto as direccion
       FROM viajes v
       JOIN direcciones d ON d.id = v.direccion_id
       WHERE v.fecha_turno = $1 AND v.tipo_turno = $2
         AND NOT v.programado
         AND v.movil_id IS NULL
         AND v.chofer_id IS NULL
         AND NOT v.cancelado
       ORDER BY v.hora_toma`,
      [actual.fecha, actual.tipo],
    );

    if (sinAsignar.length > 0) {
      throw new ErrorNegocio('Tienes viajes sin terminar en tu turno, asigna primero un móvil', 400);
    }

    const nuevo = proximoTurnoSegunReloj(actual, ahora);

    // Cerrar intervalos abiertos del historial de móvil-chofer correspondientes al turno saliente
    await client.query(
      `UPDATE movil_chofer_historial
       SET hasta = $1
       WHERE fecha_turno = $2 AND tipo_turno = $3 AND hasta IS NULL`,
      [ahora, actual.fecha, actual.tipo],
    );

    // Abrir intervalos del historial para los móviles ya preconfigurados en el turno entrante
    const { rows: preconfig } = await client.query(
      `SELECT movil_id, chofer_id, asignado_por
       FROM turno_moviles
       WHERE fecha_turno = $1 AND tipo_turno = $2 AND activo = TRUE AND chofer_id IS NOT NULL`,
      [nuevo.fecha, nuevo.tipo],
    );
    for (const tm of preconfig) {
      await client.query(
        `UPDATE movil_chofer_historial
         SET hasta = $1
         WHERE movil_id = $2 AND hasta IS NULL`,
        [ahora, tm.movil_id],
      );
      await client.query(
        `INSERT INTO movil_chofer_historial (movil_id, chofer_id, fecha_turno, tipo_turno, desde, hasta, operador_id)
         VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
        [tm.movil_id, tm.chofer_id, nuevo.fecha, nuevo.tipo, ahora, tm.asignado_por || operadorId || null],
      );
    }

    await fijarTurnoActual(nuevo, client);
    return { actual, nuevo };
  });
}

export async function actualizarConfiguracion(datos = {}) {
  if (datos.minutosAvisoProgramado !== undefined) {
    const min = Number(datos.minutosAvisoProgramado);
    if (!Number.isFinite(min) || min < 0 || min > 240) {
      throw new ErrorNegocio('Los minutos de aviso previo deben estar entre 0 y 240');
    }
    const valor = Math.round(min);
    await query(
      `INSERT INTO configuracion (clave, valor)
       VALUES ('minutos_aviso_programado', $1)
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
      [String(valor)],
    );
  }
  if (datos.mostrarNombreRecepcion !== undefined) {
    const mostrar = Boolean(datos.mostrarNombreRecepcion);
    await query(
      `INSERT INTO configuracion (clave, valor)
       VALUES ('mostrar_nombre_recepcion', $1)
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
      [mostrar ? 'true' : 'false'],
    );
  }
  if (datos.animacionTaxiNuevoViaje !== undefined) {
    const animar = Boolean(datos.animacionTaxiNuevoViaje);
    await query(
      `INSERT INTO configuracion (clave, valor)
       VALUES ('animacion_taxi_nuevo_viaje', $1)
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
      [animar ? 'true' : 'false'],
    );
  }
  cacheConfig = null;
  return obtenerConfiguracion();
}

export async function obtenerViaje(id, db = { query }) {
  const { rows } = await db.query(`${SELECT_VIAJE} WHERE v.id = $1`, [id]);
  if (!rows[0]) throw new ErrorNegocio('Viaje inexistente', 404);
  return rows[0];
}

export async function obtenerFichaViaje(id) {
  const [viaje, historial] = await Promise.all([
    obtenerViaje(id),
    obtenerHistorialViaje(id),
  ]);
  return { viaje, historial };
}

export async function listarTurno({ fecha, tipo }) {
  const { rows } = await query(
    `${SELECT_VIAJE} WHERE v.fecha_turno = $1 AND v.tipo_turno = $2 ${ORDEN_LISTADO}`,
    [fecha, tipo],
  );
  return rows;
}

/**
 * Consulta viajes del historial para una fecha exacta o un rango de fechas (desde..hasta),
 * permitiendo buscar sin conocer el turno (tipoTurno vacío = ambos turnos A y B) y con filtro de texto opcional.
 */
export async function listarHistorialRango({ desde, hasta, tipoTurno, q, limite = 2000 } = {}) {
  const regexFecha = /^\d{4}-\d{2}-\d{2}$/;
  let fDesde = regexFecha.test(String(desde || '')) ? String(desde) : null;
  let fHasta = regexFecha.test(String(hasta || '')) ? String(hasta) : null;
  if (!fDesde && fHasta) fDesde = fHasta;
  if (!fHasta && fDesde) fHasta = fDesde;
  if (!fDesde || !fHasta) {
    throw new ErrorNegocio('Indicá una fecha o rango de fechas válido');
  }
  if (fDesde > fHasta) {
    [fDesde, fHasta] = [fHasta, fDesde];
  }

  const conds = ['v.fecha_turno >= $1::date', 'v.fecha_turno <= $2::date'];
  const params = [fDesde, fHasta];

  if (tipoTurno === 'A' || tipoTurno === 'B') {
    params.push(tipoTurno);
    conds.push(`v.tipo_turno = $${params.length}`);
  }

  const queryTexto = String(q || '').trim();
  const maxRetorno = Math.min(Math.max(Number(limite) || 2000, 1), 5000);
  const maxSQL = queryTexto ? 10000 : maxRetorno;
  params.push(maxSQL);

  const { rows } = await query(
    `${SELECT_VIAJE}
     WHERE ${conds.join(' AND ')}
     ORDER BY v.fecha_turno DESC, v.tipo_turno DESC, v.numero IS NULL, v.numero DESC, v.hora_toma DESC, v.id DESC
     LIMIT $${params.length}`,
    params,
  );

  const filtrados = queryTexto ? filtrarViajesHistorial(rows, queryTexto) : rows;
  return {
    desde: fDesde,
    hasta: fHasta,
    tipoTurno: tipoTurno === 'A' || tipoTurno === 'B' ? tipoTurno : '',
    total: filtrados.length,
    truncado: !queryTexto && rows.length >= maxSQL,
    viajes: filtrados.slice(0, maxRetorno),
  };
}

/**
 * Para la vista activa de Recepción: mantiene visibles de forma continua los viajes
 * correspondientes a las últimas 12 horas.
 * Orden prioritario:
 * 1. Viajes sin asignar (inmediatos) y viajes programados en período de notificación (primeros siempre).
 * 2. Viajes asignados/completados ordenados por turno y número DESC (más nuevos arriba).
 * 3. Viajes programados futuros que aún no entraron en el período de aviso (al final, por hora ASC).
 */
export async function listarViajesRecepcion({ fecha, tipo }) {
  const cfg = await obtenerConfiguracion();
  const minutosAviso = Number(cfg?.minutosAvisoProgramado) || 15;
  const { rows } = await query(
    `${SELECT_VIAJE}
     WHERE ((v.fecha_turno = $1 AND v.tipo_turno = $2)
        OR v.hora_toma >= now() - interval '12 hours'
        OR (v.programado AND NOT v.cancelado AND v.hora_avisado IS NULL)
        OR (v.programado AND v.hora_programada >= now() - interval '12 hours'))`,
    [fecha, tipo],
  );
  return ordenarViajesVisuales(rows, minutosAviso);
}

/** Programados pendientes de turnos posteriores al indicado (deprecado: ahora se incluyen todos en listarViajesRecepcion). */
export async function listarProgramadosFuturos() {
  return [];
}

async function siguienteNumero(client, { fecha, tipo }) {
  // Serializa la numeración dentro de cada turno, aunque haya varios operadores.
  // Inicia en 0 (A000 / B000) por cada turno que comienza.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`turno:${fecha}:${tipo}`]);
  const { rows } = await client.query(
    'SELECT COALESCE(MAX(numero), -1) + 1 AS n FROM viajes WHERE fecha_turno = $1 AND tipo_turno = $2',
    [fecha, tipo],
  );
  return rows[0].n;
}

async function canonizarDireccionConCatalogo(client, texto) {
  const limpia = limpiarDireccion(texto);
  if (!limpia) return '';
  try {
    const calles = await obtenerCallesActivas();
    if (!calles.length) return limpia;

    const { numero, calle } = desglosarNumeroYCalle(limpia);
    if (calle) {
      // 1. Coincidencia completa con una calle o sitio del catálogo
      const match = buscarSitioCompleto(calle, calles);
      if (match) {
        return numero ? `${numero} ${match.nombre}` : match.nombre;
      }

      // 2. Si no empieza con número (es un sitio + referencia de punto, ej: "Camaino carreton km 28",
      //    "amsj artigas", "amsj emergencia", "plaza 33 asamblea"), o si tiene número + calle + apto/ref
      const desglose = desglosarSitioYReferencia(calle, calles);
      if (desglose) {
        const { sitio, conector, restoRef } = desglose;
        const { texto: refCanon } = formatearReferenciaPunto(restoRef, calles);
        const baseSitio = numero ? `${numero} ${sitio.nombre}` : sitio.nombre;
        const union = conector ? ` ${conector} ` : ' ';
        return refCanon ? `${baseSitio}${union}${refCanon}` : baseSitio;
      }
    }
  } catch {
    // Si la tabla calles aún no existe o falla, conserva el texto limpio
  }
  return limpia;
}

async function registrarDireccion(client, texto) {
  const limpia = await canonizarDireccionConCatalogo(client, texto);
  const normalizada = normalizarDireccion(limpia);
  if (!normalizada) throw new ErrorNegocio('Falta la dirección');
  const { rows } = await client.query(
    `INSERT INTO direcciones (texto, texto_normalizado, veces_usada, ultimo_uso)
     VALUES ($1, $2, 1, now())
     ON CONFLICT (texto_normalizado)
     DO UPDATE SET texto = EXCLUDED.texto, veces_usada = direcciones.veces_usada + 1, ultimo_uso = now()
     RETURNING id`,
    [limpia, normalizada],
  );
  return rows[0].id;
}

async function validarChofer(client, choferId) {
  const { rows } = await client.query('SELECT id, nombre FROM choferes WHERE id = $1 AND activo', [choferId]);
  if (!rows[0]) throw new ErrorNegocio('Chofer inválido');
  return rows[0];
}

async function validarMovil(client, movilId) {
  const { rows } = await client.query('SELECT id, nombre FROM moviles WHERE id = $1 AND activo', [movilId]);
  if (!rows[0]) throw new ErrorNegocio('Móvil inválido');
  return rows[0];
}

/**
 * Obtiene el chofer actualmente asignado a un móvil en un turno determinado.
 */
async function obtenerChoferActualDeMovil(client, movilId, turno) {
  if (!movilId || !turno) return null;
  const { rows } = await client.query(
    `SELECT c.id, c.nombre
     FROM turno_moviles tm
     JOIN choferes c ON c.id = tm.chofer_id
     WHERE tm.fecha_turno = $1 AND tm.tipo_turno = $2 AND tm.movil_id = $3 AND tm.chofer_id IS NOT NULL`,
    [turno.fecha, turno.tipo, movilId],
  );
  return rows[0] || null;
}

/**
 * Lista todos los móviles de la flota junto con el chofer asignado en el turno solicitado (o el actual).
 */
export async function listarMoviles({ fecha, tipo } = {}, db = { query }) {
  const turno = fecha && (tipo === 'A' || tipo === 'B')
    ? { fecha, tipo }
    : await obtenerTurnoActual(db);

  const { rows } = await db.query(
    `SELECT m.id, m.nombre, m.activo, m.creado_en,
            tm.chofer_id, c.nombre AS chofer,
            COALESCE(tm.activo, FALSE) AS en_turno,
            tm.asignado_en
     FROM moviles m
     LEFT JOIN turno_moviles tm
       ON tm.movil_id = m.id AND tm.fecha_turno = $1 AND tm.tipo_turno = $2
     LEFT JOIN choferes c ON c.id = tm.chofer_id
     ORDER BY m.id ASC`,
    [turno.fecha, turno.tipo],
  );
  return ordenarMoviles(rows);
}

export async function crearMovil({ nombre }, operadorId) {
  const limpio = String(nombre || '').trim().slice(0, 100);
  if (!limpio) throw new ErrorNegocio('Falta el nombre o identificador del móvil');
  try {
    const { rows } = await query(
      `INSERT INTO moviles (nombre) VALUES ($1) RETURNING id, nombre, activo, creado_en`,
      [limpio],
    );
    return {
      ...rows[0],
      chofer_id: null,
      chofer: null,
      en_turno: false,
      asignado_en: null,
    };
  } catch (err) {
    if (err.code === '23505') {
      throw new ErrorNegocio(`Ya existe un móvil con el nombre "${limpio}"`);
    }
    throw err;
  }
}

export async function actualizarMovil(id, { nombre, activo }) {
  const limpio = String(nombre || '').trim().slice(0, 100);
  if (!limpio) throw new ErrorNegocio('Falta el nombre o identificador del móvil');
  const activoBool = activo !== false;
  return transaccion(async (client) => {
    let rows;
    try {
      const res = await client.query(
        `UPDATE moviles SET nombre = $1, activo = $2 WHERE id = $3 RETURNING id, nombre, activo, creado_en`,
        [limpio, activoBool, id],
      );
      rows = res.rows;
    } catch (err) {
      if (err.code === '23505') {
        throw new ErrorNegocio(`Ya existe otro móvil con el nombre "${limpio}"`);
      }
      throw err;
    }
    if (!rows[0]) throw new ErrorNegocio('Móvil inexistente', 404);
    if (!activoBool) {
      await client.query(
        `UPDATE movil_chofer_historial SET hasta = now() WHERE movil_id = $1 AND hasta IS NULL`,
        [id],
      );
    }
    return rows[0];
  });
}

export async function eliminarMovil(id) {
  if (!id) throw new ErrorNegocio('ID de móvil inválido');
  return transaccion(async (client) => {
    await client.query('UPDATE viajes SET movil_id = NULL WHERE movil_id = $1', [id]);
    const { rows } = await client.query('DELETE FROM moviles WHERE id = $1 RETURNING id, nombre', [id]);
    if (!rows[0]) throw new ErrorNegocio('Móvil inexistente', 404);
    return rows[0];
  });
}

/**
 * Lista los móviles activos en un turno específico (los que aparecen disponibles en Recepción).
 */
export async function listarMovilesTurno({ fecha, tipo }, db = { query }) {
  const { rows } = await db.query(
    `SELECT m.id, m.nombre, tm.chofer_id, c.nombre AS chofer, tm.asignado_en
     FROM turno_moviles tm
     JOIN moviles m ON m.id = tm.movil_id
     LEFT JOIN choferes c ON c.id = tm.chofer_id
     WHERE tm.fecha_turno = $1 AND tm.tipo_turno = $2 AND tm.activo = TRUE AND m.activo = TRUE
     ORDER BY m.id ASC`,
    [fecha, tipo],
  );
  return ordenarMoviles(rows);
}

/**
 * Asigna o desasigna un chofer a un móvil dentro de un turno específico,
 * manteniendo el historial temporal exacto en movil_chofer_historial.
 */
export async function asignarChoferAMovilEnTurno(
  turno,
  movilId,
  { choferId, activo } = {},
  operadorId,
  ahora = new Date(),
) {
  return transaccion(async (client) => {
    const { rows: movRows } = await client.query('SELECT id, nombre, activo FROM moviles WHERE id = $1', [movilId]);
    const movil = movRows[0];
    if (!movil) throw new ErrorNegocio('Móvil inexistente', 404);
    if (!movil.activo && (choferId || activo)) {
      throw new ErrorNegocio('No podés asignar un móvil inactivo');
    }

    const limpioChoferId = choferId ? Number(choferId) : null;
    let infoChofer = null;
    if (limpioChoferId) {
      infoChofer = await validarChofer(client, limpioChoferId);
    }

    const actual = await obtenerTurnoActual(client, ahora);
    const esTurnoActual = turno.fecha === actual.fecha && turno.tipo === actual.tipo;

    const { rows: prevRows } = await client.query(
      `SELECT chofer_id, activo FROM turno_moviles
       WHERE fecha_turno = $1 AND tipo_turno = $2 AND movil_id = $3`,
      [turno.fecha, turno.tipo, movilId],
    );
    const previo = prevRows[0] || null;

    let nuevoActivo;
    if (activo !== undefined) {
      nuevoActivo = Boolean(activo);
    } else {
      nuevoActivo = Boolean(limpioChoferId);
    }
    const choferFinal = nuevoActivo ? limpioChoferId : null;

    // Si el chofer ya estaba asignado a otro móvil en el mismo turno, liberamos el móvil anterior
    // para mantener la integridad física e histórica (un chofer no maneja 2 coches a la vez).
    let reasignadoDesde = null;
    if (choferFinal) {
      const { rows: otros } = await client.query(
        `SELECT tm.movil_id, m.nombre
         FROM turno_moviles tm
         JOIN moviles m ON m.id = tm.movil_id
         WHERE tm.fecha_turno = $1 AND tm.tipo_turno = $2
           AND tm.chofer_id = $3 AND tm.movil_id <> $4`,
        [turno.fecha, turno.tipo, choferFinal, movilId],
      );
      for (const otro of otros) {
        reasignadoDesde = otro.nombre;
        await client.query(
          `UPDATE turno_moviles
           SET chofer_id = NULL, activo = FALSE, asignado_en = $1, asignado_por = $2
           WHERE fecha_turno = $3 AND tipo_turno = $4 AND movil_id = $5`,
          [ahora, operadorId || null, turno.fecha, turno.tipo, otro.movil_id],
        );
        if (esTurnoActual) {
          await client.query(
            `UPDATE movil_chofer_historial
             SET hasta = $1
             WHERE movil_id = $2 AND hasta IS NULL`,
            [ahora, otro.movil_id],
          );
        }
      }
    }

    await client.query(
      `INSERT INTO turno_moviles (fecha_turno, tipo_turno, movil_id, chofer_id, activo, asignado_en, asignado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (fecha_turno, tipo_turno, movil_id)
       DO UPDATE SET chofer_id = EXCLUDED.chofer_id,
                     activo = EXCLUDED.activo,
                     asignado_en = EXCLUDED.asignado_en,
                     asignado_por = EXCLUDED.asignado_por`,
      [turno.fecha, turno.tipo, movilId, choferFinal, nuevoActivo, ahora, operadorId || null],
    );

    // Actualizar historial temporal cuando se modifica el turno activo
    if (esTurnoActual) {
      const prevChofer = previo?.activo ? (previo.chofer_id ?? null) : null;
      if (prevChofer !== choferFinal) {
        await client.query(
          `UPDATE movil_chofer_historial
           SET hasta = $1
           WHERE movil_id = $2 AND hasta IS NULL`,
          [ahora, movilId],
        );
        if (choferFinal) {
          await client.query(
            `INSERT INTO movil_chofer_historial (movil_id, chofer_id, fecha_turno, tipo_turno, desde, hasta, operador_id)
             VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
            [movilId, choferFinal, turno.fecha, turno.tipo, ahora, operadorId || null],
          );
        }
      }
    }

    return {
      movil: {
        id: movil.id,
        nombre: movil.nombre,
        activo: movil.activo,
        chofer_id: choferFinal,
        chofer: choferFinal ? infoChofer?.nombre || null : null,
        en_turno: nuevoActivo,
        asignado_en: ahora.toISOString(),
      },
      reasignadoDesde,
    };
  });
}

/**
 * Copia la asignación de móviles y choferes desde un turno origen hacia el turno destino.
 */
export async function copiarMovilesDeTurno(turnoDestino, turnoOrigen, operadorId, ahora = new Date()) {
  return transaccion(async (client) => {
    const { rows: origen } = await client.query(
      `SELECT tm.movil_id, tm.chofer_id, tm.activo
       FROM turno_moviles tm
       JOIN moviles m ON m.id = tm.movil_id
       LEFT JOIN choferes c ON c.id = tm.chofer_id
       WHERE tm.fecha_turno = $1 AND tm.tipo_turno = $2
         AND tm.activo = TRUE AND m.activo = TRUE`,
      [turnoOrigen.fecha, turnoOrigen.tipo],
    );

    const actual = await obtenerTurnoActual(client, ahora);
    const esTurnoActual = turnoDestino.fecha === actual.fecha && turnoDestino.tipo === actual.tipo;

    await client.query(
      `DELETE FROM turno_moviles WHERE fecha_turno = $1 AND tipo_turno = $2`,
      [turnoDestino.fecha, turnoDestino.tipo],
    );
    if (esTurnoActual) {
      await client.query(
        `UPDATE movil_chofer_historial
         SET hasta = $1
         WHERE fecha_turno = $2 AND tipo_turno = $3 AND hasta IS NULL`,
        [ahora, turnoDestino.fecha, turnoDestino.tipo],
      );
    }

    let copiados = 0;
    for (const item of origen) {
      let choferValido = null;
      if (item.chofer_id) {
        const { rows: ch } = await client.query('SELECT id FROM choferes WHERE id = $1 AND activo', [item.chofer_id]);
        if (ch[0]) choferValido = ch[0].id;
      }
      await client.query(
        `INSERT INTO turno_moviles (fecha_turno, tipo_turno, movil_id, chofer_id, activo, asignado_en, asignado_por)
         VALUES ($1, $2, $3, $4, TRUE, $5, $6)
         ON CONFLICT (fecha_turno, tipo_turno, movil_id)
         DO UPDATE SET chofer_id = EXCLUDED.chofer_id, activo = TRUE, asignado_en = EXCLUDED.asignado_en, asignado_por = EXCLUDED.asignado_por`,
        [turnoDestino.fecha, turnoDestino.tipo, item.movil_id, choferValido, ahora, operadorId || null],
      );
      if (esTurnoActual && choferValido) {
        await client.query(
          `UPDATE movil_chofer_historial SET hasta = $1 WHERE movil_id = $2 AND hasta IS NULL`,
          [ahora, item.movil_id],
        );
        await client.query(
          `INSERT INTO movil_chofer_historial (movil_id, chofer_id, fecha_turno, tipo_turno, desde, hasta, operador_id)
           VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
          [item.movil_id, choferValido, turnoDestino.fecha, turnoDestino.tipo, ahora, operadorId || null],
        );
      }
      copiados += 1;
    }

    return { copiados };
  });
}

/**
 * Consulta el historial temporal de qué chofer estuvo asignado a cada móvil en cada momento/turno.
 */
export async function obtenerHistorialMoviles({
  movilId,
  choferId,
  fecha,
  tipoTurno,
  desde,
  hasta,
  limite = 200,
} = {}) {
  const conds = [];
  const params = [];
  const addP = (v) => {
    params.push(v);
    return `$${params.length}`;
  };

  if (movilId) conds.push(`h.movil_id = ${addP(Number(movilId))}`);
  if (choferId) conds.push(`h.chofer_id = ${addP(Number(choferId))}`);
  if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) {
    conds.push(`h.fecha_turno = ${addP(String(fecha))}::date`);
  }
  if (tipoTurno === 'A' || tipoTurno === 'B') {
    conds.push(`h.tipo_turno = ${addP(tipoTurno)}`);
  }
  if (desde && /^\d{4}-\d{2}-\d{2}$/.test(String(desde))) {
    conds.push(`h.fecha_turno >= ${addP(String(desde))}::date`);
  }
  if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(hasta))) {
    conds.push(`h.fecha_turno <= ${addP(String(hasta))}::date`);
  }

  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const lim = Math.min(Math.max(Number(limite) || 200, 1), 1000);
  params.push(lim);

  const { rows } = await query(
    `SELECT h.id, h.movil_id, m.nombre AS movil,
            h.chofer_id, c.nombre AS chofer,
            h.fecha_turno, h.tipo_turno,
            h.desde, h.hasta,
            h.operador_id, o.nombre AS operador
     FROM movil_chofer_historial h
     JOIN moviles m ON m.id = h.movil_id
     LEFT JOIN choferes c ON c.id = h.chofer_id
     LEFT JOIN operadores o ON o.id = h.operador_id
     ${where}
     ORDER BY h.desde DESC, h.id DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows;
}

/**
 * Crea un viaje.
 *  - El móvil es opcional en todos los viajes ("Sin asignar" por defecto).
 *  - Al asignar un móvil, automáticamente guarda el chofer asignado a ese móvil en el turno activo.
 *  - Mantiene compatibilidad si se envía solo choferId.
 */
export async function crearViaje(
  { telefono, nombreCliente, nombre, direccion, movilId, choferId, horaProgramada },
  operadorId,
  ahora = new Date(),
) {
  const tel = normalizarTelefono(telefono);
  let nomCliente = limpiarNombreCliente(nombreCliente ?? nombre);
  const textoHora = String(horaProgramada ?? '').trim();
  let programada = null;
  if (textoHora) {
    const hm = parsearHora(textoHora);
    if (!hm) throw new ErrorNegocio('Hora programada inválida');
    programada = proximaOcurrencia(hm, ahora);
  }
  const movil = movilId ? Number(movilId) : null;
  const choferExplicit = choferId ? Number(choferId) : null;

  const id = await transaccion(async (client) => {
    const direccionId = await registrarDireccion(client, direccion);
    const infoMovil = movil ? await validarMovil(client, movil) : null;

    if (!nomCliente && tel) {
      nomCliente = await obtenerNombrePorTelefono(tel, client);
    }

    const activo = await obtenerTurnoActual(client, ahora);
    let turno;
    if (!programada) {
      turno = activo;
    } else {
      const rangoActivo = rangoTurno(activo);
      if (programada >= rangoActivo.inicio && programada < rangoActivo.fin) {
        turno = activo;
      } else {
        turno = turnoDe(programada);
      }
    }

    let infoChofer = null;
    if (infoMovil) {
      infoChofer =
        (await obtenerChoferActualDeMovil(client, infoMovil.id, activo)) ||
        (await obtenerChoferActualDeMovil(client, infoMovil.id, turno));
    } else if (choferExplicit) {
      infoChofer = await validarChofer(client, choferExplicit);
    }
    const choferFinal = infoChofer ? infoChofer.id : null;
    const tieneAsignacion = Boolean(infoMovil || choferFinal);

    const numero = programada ? null : await siguienteNumero(client, turno);
    const horaAsig = tieneAsignacion ? ahora : null;
    const horaAvisado = !programada && tieneAsignacion ? ahora : null;
    const avisadoPor = !programada && tieneAsignacion ? operadorId : null;
    const { rows } = await client.query(
      `INSERT INTO viajes (telefono, nombre_cliente, direccion_id, movil_id, chofer_id, operador_id, hora_toma,
                           programado, hora_programada, fecha_turno, tipo_turno,
                           numero, hora_ejecucion, hora_asignacion, asignado_por, hora_fin,
                           hora_avisado, avisado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING id`,
      [
        tel, nomCliente, direccionId, movil, choferFinal, operadorId, ahora,
        !!programada, programada, turno.fecha, turno.tipo,
        numero, programada ? null : ahora,
        horaAsig, tieneAsignacion ? operadorId : null, horaAsig,
        horaAvisado, avisadoPor,
      ],
    );
    const viajeId = rows[0].id;

    if (nomCliente && tel) {
      await client.query(
        `UPDATE viajes SET nombre_cliente = $1 WHERE telefono = $2 AND (nombre_cliente IS NULL OR nombre_cliente = '')`,
        [nomCliente, tel],
      );
    }

    const textoAsignacion = infoMovil
      ? `${programada ? 'Móvil preseleccionado' : 'Móvil asignado'}: ${infoMovil.nombre}${
          infoChofer ? ` (Chofer: ${infoChofer.nombre})` : ' (Sin chofer en móvil)'
        }${programada ? ' (pendiente de asignar)' : ' (avisado por defecto)'}`
      : infoChofer
        ? programada
          ? `Chofer preseleccionado: ${infoChofer.nombre} (pendiente de asignar)`
          : `Chofer asignado: ${infoChofer.nombre} (avisado por defecto)`
        : 'Móvil: Sin asignar';

    const resumenCreacion = [
      `Dirección: "${limpiarDireccion(direccion)}"`,
      tel ? `Tel: ${tel}` : 'Sin teléfono',
      nomCliente ? `Cliente: ${nomCliente}` : null,
      textoAsignacion,
      programada ? `Programado para ${textoHora}` : 'Viaje inmediato',
    ].filter(Boolean).join(' · ');
    await registrarHistorial(client, viajeId, operadorId, 'Creación de viaje', resumenCreacion);
    return viajeId;
  });
  return obtenerViaje(id);
}

/**
 * Genera instancias programadas para los viajes que tienen activada la repetición programática.
 */
export async function generarViajesRepetidos(ahora = new Date()) {
  // 1. Lectura liviana apoyada en idx_viajes_repetir_activo sin abrir transacción innecesaria
  const { rows: plantillas } = await query(
    `SELECT id, telefono, nombre_cliente, direccion_id, operador_id,
            repetir_modo, repetir_dias, repetir_hora
     FROM viajes
     WHERE repetir_activo = TRUE AND NOT cancelado`,
  );
  if (plantillas.length === 0) return [];

  // 2. Determinar qué plantillas corresponden a la próxima ocurrencia
  const candidatas = [];
  for (const p of plantillas) {
    const hm = parsearHora(p.repetir_hora);
    if (!hm) continue;
    const prox = proximaOcurrencia(hm, ahora);
    const diaSemana = prox.getDay(); // 0=Dom .. 6=Sáb
    const diasPermitidos =
      p.repetir_modo === 'diario'
        ? [0, 1, 2, 3, 4, 5, 6]
        : String(p.repetir_dias || '')
            .split(',')
            .map((x) => Number(x.trim()))
            .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);

    if (!diasPermitidos.includes(diaSemana)) continue;
    candidatas.push({ plantilla: p, prox });
  }
  if (candidatas.length === 0) return [];

  // 3. Pre-verificar en lectura si falta generar alguna ocurrencia (evita BEGIN/COMMIT ociosos)
  const pendientes = [];
  for (const c of candidatas) {
    const ventanaIni = new Date(c.prox.getTime() - 30 * 60_000);
    const ventanaFin = new Date(c.prox.getTime() + 30 * 60_000);
    const { rows: existentes } = await query(
      `SELECT id FROM viajes
       WHERE (id = $1 OR viaje_origen_id = $1)
         AND hora_programada BETWEEN $2 AND $3
       LIMIT 1`,
      [c.plantilla.id, ventanaIni, ventanaFin],
    );
    if (existentes.length === 0) pendientes.push(c);
  }
  if (pendientes.length === 0) return [];

  // 4. Solo abrir transacción cuando efectivamente hay viajes repetitivos nuevos por crear
  return transaccion(async (client) => {
    const creados = [];
    for (const { plantilla: p, prox } of pendientes) {
      const ventanaIni = new Date(prox.getTime() - 30 * 60_000);
      const ventanaFin = new Date(prox.getTime() + 30 * 60_000);
      const { rows: existentes } = await client.query(
        `SELECT id FROM viajes
         WHERE (id = $1 OR viaje_origen_id = $1)
           AND hora_programada BETWEEN $2 AND $3
         LIMIT 1`,
        [p.id, ventanaIni, ventanaFin],
      );
      if (existentes.length > 0) continue;

      const turno = turnoDe(prox);
      const { rows: nuevo } = await client.query(
        `INSERT INTO viajes (telefono, nombre_cliente, direccion_id, chofer_id, operador_id, hora_toma,
                             programado, hora_programada, fecha_turno, tipo_turno,
                             numero, hora_ejecucion, viaje_origen_id)
         VALUES ($1, $2, $3, NULL, $4, $5, TRUE, $6, $7, $8, NULL, NULL, $9)
         RETURNING id`,
        [p.telefono, p.nombre_cliente || '', p.direccion_id, p.operador_id, ahora, prox, turno.fecha, turno.tipo, p.id],
      );
      await registrarHistorial(
        client,
        nuevo[0].id,
        p.operador_id,
        'Repetición automática',
        `Generado automáticamente a partir de la programación repetitiva del viaje #${p.id} (${p.repetir_hora}).`,
      );
      creados.push(nuevo[0].id);
    }
    return creados;
  });
}

/**
 * Genera viajes repetidos cuando corresponde.
 * Los programados se mantienen en su posición sin asignarles número automáticamente
 * al llegar la hora o aviso previo, evitando que salten a la parte superior.
 */
export async function ejecutarProgramadosVencidos(ahora = new Date()) {
  const repetidos = await generarViajesRepetidos(ahora).catch(() => []);
  return repetidos;
}

export async function asignarMovil(viajeId, movilId, operadorId) {
  return transaccion(async (client) => {
    const previo = await obtenerViaje(viajeId, client);
    if (previo.cancelado) throw new ErrorNegocio('Viaje anulado', 400);

    const limpioId = movilId ? Number(movilId) : null;
    if (limpioId) {
      const infoMovil = await validarMovil(client, limpioId);
      const turnoActivo = await obtenerTurnoActual(client);
      const infoChofer = await obtenerChoferActualDeMovil(client, limpioId, turnoActivo);
      const choferIdResuelto = infoChofer ? infoChofer.id : null;

      await client.query(
        `UPDATE viajes
         SET movil_id = $1,
             chofer_id = $2,
             hora_asignacion = now(),
             hora_fin = now(),
             asignado_por = $3,
             hora_avisado = NULL,
             avisado_por = NULL
         WHERE id = $4 AND NOT cancelado`,
        [limpioId, choferIdResuelto, operadorId, viajeId],
      );

      const descNuevo = `${infoMovil.nombre}${infoChofer ? ` (Chofer: ${infoChofer.nombre})` : ' (Sin chofer)'}`;
      const descPrevio = previo.movil
        ? `${previo.movil}${previo.chofer ? ` (${previo.chofer})` : ''}`
        : previo.chofer || null;
      const detalle = descPrevio
        ? `Cambió móvil de "${descPrevio}" a "${descNuevo}" (se reinició el botón de Asignar).`
        : `Asignó móvil "${descNuevo}".`;
      await registrarHistorial(client, viajeId, operadorId, 'Asignación de móvil', detalle);
    } else {
      await client.query(
        `UPDATE viajes
         SET movil_id = NULL,
             chofer_id = NULL,
             movil_nombre = NULL,
             chofer_nombre = NULL,
             hora_asignacion = NULL,
             hora_fin = NULL,
             asignado_por = NULL,
             hora_avisado = NULL,
             avisado_por = NULL
         WHERE id = $1 AND NOT cancelado`,
        [viajeId],
      );
      if (previo.movil || previo.chofer) {
        const descPrevio = previo.movil
          ? `${previo.movil}${previo.chofer ? ` (${previo.chofer})` : ''}`
          : previo.chofer;
        await registrarHistorial(
          client,
          viajeId,
          operadorId,
          'Cambio de móvil',
          `Pasó móvil de "${descPrevio}" a "Sin asignar" (se reinició el estado de asignación).`,
        );
      }
    }
    return obtenerViaje(viajeId, client);
  });
}

export async function asignarChofer(viajeId, choferId, operadorId) {
  return transaccion(async (client) => {
    const previo = await obtenerViaje(viajeId, client);
    if (previo.cancelado) throw new ErrorNegocio('Viaje anulado', 400);

    const limpioId = choferId ? Number(choferId) : null;
    if (limpioId) {
      const infoChofer = await validarChofer(client, limpioId);
      await client.query(
        `UPDATE viajes
         SET chofer_id = $1,
             hora_asignacion = now(),
             hora_fin = now(),
             asignado_por = $2,
             hora_avisado = NULL,
             avisado_por = NULL
         WHERE id = $3 AND NOT cancelado`,
        [limpioId, operadorId, viajeId],
      );
      const detalle = previo.chofer
        ? `Cambió chofer de "${previo.chofer}" a "${infoChofer.nombre}" (se reinició el botón de Avisar).`
        : `Asignó chofer "${infoChofer.nombre}".`;
      await registrarHistorial(client, viajeId, operadorId, 'Asignación de chofer', detalle);
    } else {
      await client.query(
        `UPDATE viajes
         SET chofer_id = NULL,
             chofer_nombre = NULL,
             hora_asignacion = NULL,
             hora_fin = NULL,
             asignado_por = NULL,
             hora_avisado = NULL,
             avisado_por = NULL
         WHERE id = $1 AND NOT cancelado`,
        [viajeId],
      );
      if (previo.chofer) {
        await registrarHistorial(
          client,
          viajeId,
          operadorId,
          'Cambio de chofer',
          `Pasó chofer de "${previo.chofer}" a "Sin asignar" (se reinició el estado de aviso).`,
        );
      }
    }
    return obtenerViaje(viajeId, client);
  });
}

export function calcularHoraFin(texto, ahora = new Date()) {
  const s = String(texto ?? '').trim();
  if (!s) return ahora;
  const hm = parsearHora(s);
  if (!hm) throw new ErrorNegocio('Hora inválida');
  const d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), hm.h, hm.m);
  if (d.getTime() > ahora.getTime() + 10 * 60_000) d.setDate(d.getDate() - 1);
  return d;
}

export async function registrarFin(viajeId, { hora, borrar }) {
  const valor = borrar ? null : calcularHoraFin(hora);
  const { rowCount } = await query(
    'UPDATE viajes SET hora_asignacion = $1, hora_fin = $1 WHERE id = $2 AND NOT cancelado',
    [valor, viajeId],
  );
  if (!rowCount) throw new ErrorNegocio('Viaje inexistente o anulado');
  return obtenerViaje(viajeId);
}

export async function registrarAvisado(viajeId, { avisado = true, borrar }, operadorId) {
  return transaccion(async (client) => {
    const actual = await obtenerViaje(viajeId, client);
    if (actual.cancelado) throw new ErrorNegocio('No se puede avisar un viaje anulado', 400);
    if (!actual.movil_id && !actual.chofer_id) {
      throw new ErrorNegocio('Primero tenés que asignar un móvil antes de avisar');
    }
    const limpiar = borrar || avisado === false;
    const valor = limpiar ? null : new Date();
    let nuevoNumero = actual.numero;
    let fechaTurno = actual.fecha_turno;
    let tipoTurno = actual.tipo_turno;
    let choferFinalId = actual.chofer_id;
    let choferFinalNombre = actual.chofer;
    const eraPendienteNumero = nuevoNumero == null;
    if (!limpiar && eraPendienteNumero) {
      const activo = await obtenerTurnoActual(client);
      fechaTurno = activo.fecha;
      tipoTurno = activo.tipo;
      nuevoNumero = await siguienteNumero(client, activo);
      // Si el viaje programado tiene móvil preseleccionado, capturar el chofer que conduce ese móvil AHORA
      if (actual.movil_id) {
        const choferAhora = await obtenerChoferActualDeMovil(client, actual.movil_id, activo);
        if (choferAhora) {
          choferFinalId = choferAhora.id;
          choferFinalNombre = choferAhora.nombre;
        }
      }
    }
    if (!limpiar && eraPendienteNumero) {
      await client.query(
        `UPDATE viajes
         SET hora_avisado = $1,
             avisado_por = $2,
             hora_asignacion = $1,
             hora_fin = $1,
             asignado_por = COALESCE($2, asignado_por),
             hora_ejecucion = COALESCE(hora_ejecucion, $1),
             numero = COALESCE(numero, $3),
             fecha_turno = $4,
             tipo_turno = $5,
             chofer_id = $6
         WHERE id = $7`,
        [valor, operadorId, nuevoNumero, fechaTurno, tipoTurno, choferFinalId, viajeId],
      );
    } else {
      await client.query(
        'UPDATE viajes SET hora_avisado = $1, avisado_por = $2, numero = COALESCE(numero, $3), fecha_turno = $4, tipo_turno = $5 WHERE id = $6',
        [valor, limpiar ? null : operadorId, nuevoNumero, fechaTurno, tipoTurno, viajeId],
      );
    }
    const descObjetivo = actual.movil
      ? `móvil "${actual.movil}"${choferFinalNombre ? ` (Chofer: ${choferFinalNombre})` : ''}`
      : `chofer "${choferFinalNombre || '—'}"`;
    await registrarHistorial(
      client,
      viajeId,
      operadorId,
      limpiar ? 'Reinicio de aviso' : 'Móvil avisado',
      limpiar
        ? `Se desmarcó la asignación al ${descObjetivo}.`
        : `Se confirmó la asignación al ${descObjetivo}.`,
    );
    return obtenerViaje(viajeId, client);
  });
}

/**
 * Edita los datos permitidos en la Ficha de Viaje:
 * dirección, teléfono, chofer, reprogramación y configuración de repetición.
 * No permite editar los registros de tiempos ni los operadores que actuaron.
 */
export async function editarFichaViaje(viajeId, datos, operadorId, ahora = new Date()) {
  const resultado = await transaccion(async (client) => {
    const actual = await obtenerViaje(viajeId, client);
    const cambios = [];

    // 1. Teléfono
    let nuevoTel = actual.telefono;
    if (datos.telefono !== undefined) {
      nuevoTel = normalizarTelefono(datos.telefono);
      if (nuevoTel !== actual.telefono) {
        cambios.push(`Teléfono: "${actual.telefono || '—'}" → "${nuevoTel || '—'}"`);
      }
    }

    // 1.b Nombre del cliente (no obligatorio)
    let nuevoNombreCliente = actual.nombre_cliente || '';
    if (datos.nombreCliente !== undefined || datos.nombre !== undefined) {
      nuevoNombreCliente = limpiarNombreCliente(datos.nombreCliente ?? datos.nombre);
      if (nuevoNombreCliente !== (actual.nombre_cliente || '')) {
        cambios.push(`Nombre: "${actual.nombre_cliente || '—'}" → "${nuevoNombreCliente || '—'}"`);
      }
    }

    // 2. Dirección
    let nuevaDirId = actual.direccion_id;
    if (datos.direccion !== undefined) {
      const limpia = limpiarDireccion(datos.direccion);
      if (!limpia) throw new ErrorNegocio('Falta la dirección');
      if (limpia !== actual.direccion) {
        nuevaDirId = await registrarDireccion(client, limpia);
        cambios.push(`Dirección: "${actual.direccion}" → "${limpia}"`);
      }
    }

    // 3. Móvil y Chofer (si cambia el móvil, resuelve automáticamente el chofer del móvil y resetea hora_avisado)
    let nuevoMovilId = actual.movil_id;
    let nuevoChoferId = actual.chofer_id;
    let nuevaHoraAsig = actual.hora_asignacion;
    let nuevoAsigPor = actual.asignado_por;
    let nuevaHoraAvisado = actual.hora_avisado;
    let nuevoAvisadoPor = actual.avisado_por;

    let movilCambio = false;
    if (datos.movilId !== undefined) {
      const limpioMovil = datos.movilId ? Number(datos.movilId) : null;
      if (limpioMovil !== actual.movil_id) {
        movilCambio = true;
        if (limpioMovil) {
          const infoMovil = await validarMovil(client, limpioMovil);
          nuevoMovilId = limpioMovil;
          nuevaHoraAsig = ahora;
          nuevoAsigPor = operadorId;
          nuevaHoraAvisado = null;
          nuevoAvisadoPor = null;

          // Si no se especificó un chofer explícito distinto, resolver el chofer asignado a ese móvil
          const turnoActivo = await obtenerTurnoActual(client, ahora);
          const choferDelMovil =
            (await obtenerChoferActualDeMovil(client, limpioMovil, { fecha: actual.fecha_turno, tipo: actual.tipo_turno })) ||
            (await obtenerChoferActualDeMovil(client, limpioMovil, turnoActivo));
          if (datos.choferId === undefined) {
            nuevoChoferId = choferDelMovil ? choferDelMovil.id : null;
          }
          cambios.push(
            `Móvil: "${actual.movil || 'Sin asignar'}" → "${infoMovil.nombre}"${
              choferDelMovil ? ` (Chofer: ${choferDelMovil.nombre})` : ''
            } (se reinició el botón de Asignar)`,
          );
        } else {
          nuevoMovilId = null;
          if (datos.choferId === undefined) {
            nuevoChoferId = null;
          }
          nuevaHoraAsig = null;
          nuevoAsigPor = null;
          nuevaHoraAvisado = null;
          nuevoAvisadoPor = null;
          cambios.push(`Móvil: "${actual.movil}" → "Sin asignar" (se reinició el estado de asignación)`);
        }
      }
    }

    if (datos.choferId !== undefined) {
      const limpioChofer = datos.choferId ? Number(datos.choferId) : null;
      if (limpioChofer !== (movilCambio ? nuevoChoferId : actual.chofer_id)) {
        if (limpioChofer) {
          const infoChofer = await validarChofer(client, limpioChofer);
          nuevoChoferId = limpioChofer;
          if (!movilCambio) {
            nuevaHoraAsig = ahora;
            nuevoAsigPor = operadorId;
            nuevaHoraAvisado = null;
            nuevoAvisadoPor = null;
          }
          cambios.push(
            `Chofer: "${actual.chofer || 'Sin asignar'}" → "${infoChofer.nombre}"`,
          );
        } else {
          nuevoChoferId = null;
          if (!movilCambio && !nuevoMovilId) {
            nuevaHoraAsig = null;
            nuevoAsigPor = null;
            nuevaHoraAvisado = null;
            nuevoAvisadoPor = null;
          }
          if (actual.chofer) {
            cambios.push(`Chofer: "${actual.chofer}" → "Sin asignar"`);
          }
        }
      }
    }

    // 4. Reprogramación
    let nuevoProgramado = actual.programado;
    let nuevaHoraProg = actual.hora_programada;
    let nuevaFechaTurno = actual.fecha_turno;
    let nuevoTipoTurno = actual.tipo_turno;
    let nuevoNumero = actual.numero;
    let nuevaHoraEjec = actual.hora_ejecucion;

    if (datos.horaProgramada !== undefined) {
      const textoHora = String(datos.horaProgramada ?? '').trim();
      if (textoHora) {
        const hm = parsearHora(textoHora);
        if (!hm) throw new ErrorNegocio('Hora programada inválida (ej: 18:30)');
        const horaAntStr = actual.hora_programada
          ? new Date(actual.hora_programada).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })
          : '';
        if (!actual.programado || textoHora !== horaAntStr) {
          nuevaHoraProg = proximaOcurrencia(hm, ahora);
          nuevoProgramado = true;
          const t = turnoDe(nuevaHoraProg);
          nuevaFechaTurno = t.fecha;
          nuevoTipoTurno = t.tipo;
          const { minutosAvisoProgramado } = await obtenerConfiguracion(client);
          if (nuevaHoraProg.getTime() > ahora.getTime() + minutosAvisoProgramado * 60_000) {
            nuevoNumero = null;
            nuevaHoraEjec = null;
            nuevaHoraAvisado = null;
            nuevoAvisadoPor = null;
          }
          cambios.push(`Reprogramado para las ${ String(hm.h).padStart(2, '0') }:${ String(hm.m).padStart(2, '0') }`);
        }
      } else if (actual.programado && datos.programado === false) {
        nuevoProgramado = false;
        nuevaHoraProg = null;
        if (nuevoNumero == null) {
          const t = await obtenerTurnoActual(client);
          nuevaFechaTurno = t.fecha;
          nuevoTipoTurno = t.tipo;
          nuevoNumero = await siguienteNumero(client, t);
          nuevaHoraEjec = ahora;
        }
        cambios.push('Quitó la programación horaria (pasó a viaje inmediato)');
      }
    }

    // 5. Repetición programática ("cada día" o selección de días de la semana)
    let repActivo = actual.repetir_activo;
    let repModo = actual.repetir_modo || 'diario';
    let repDias = actual.repetir_dias || '';
    let repHora = actual.repetir_hora || '';

    if (datos.repetirActivo !== undefined) {
      repActivo = Boolean(datos.repetirActivo);
      if (repActivo) {
        repModo = datos.repetirModo === 'dias' ? 'dias' : 'diario';
        const listaDias = Array.isArray(datos.repetirDias)
          ? datos.repetirDias.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          : String(datos.repetirDias || '')
              .split(',')
              .filter((x) => x.trim() !== '')
              .map(Number)
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);

        if (repModo === 'dias' && listaDias.length === 0) {
          throw new ErrorNegocio('Seleccioná al menos un día de la semana para repetir el viaje');
        }
        repDias = repModo === 'diario' ? '0,1,2,3,4,5,6' : [...new Set(listaDias)].sort().join(',');

        const textoHoraRep = String(datos.repetirHora || datos.horaProgramada || '').trim();
        const hmRep = parsearHora(textoHoraRep);
        if (!hmRep && nuevaHoraProg) {
          const dProg = new Date(nuevaHoraProg);
          repHora = `${String(dProg.getHours()).padStart(2, '0')}:${String(dProg.getMinutes()).padStart(2, '0')}`;
        } else if (hmRep) {
          repHora = `${String(hmRep.h).padStart(2, '0')}:${String(hmRep.m).padStart(2, '0')}`;
        } else {
          const dToma = new Date(actual.hora_toma);
          repHora = `${String(dToma.getHours()).padStart(2, '0')}:${String(dToma.getMinutes()).padStart(2, '0')}`;
        }

        const descDias =
          repModo === 'diario'
            ? 'Cada día (todos los días)'
            : repDias
                .split(',')
                .map((d) => DIAS_NOMBRES[Number(d)])
                .join(', ');

        if (
          !actual.repetir_activo ||
          actual.repetir_modo !== repModo ||
          actual.repetir_dias !== repDias ||
          actual.repetir_hora !== repHora
        ) {
          cambios.push(`Repetición activada: ${descDias} a las ${repHora}`);
        }
      } else if (actual.repetir_activo) {
        repDias = '';
        cambios.push('Desactivó la repetición automática del viaje');
      }
    }

    await client.query(
      `UPDATE viajes
       SET telefono = $1,
           nombre_cliente = $2,
           direccion_id = $3,
           movil_id = $4,
           chofer_id = $5,
           movil_nombre = CASE WHEN $4::int IS NULL THEN NULL ELSE movil_nombre END,
           chofer_nombre = CASE WHEN $5::int IS NULL THEN NULL ELSE chofer_nombre END,
           hora_asignacion = $6,
           hora_fin = $6,
           asignado_por = $7,
           hora_avisado = $8,
           avisado_por = $9,
           programado = $10,
           hora_programada = $11,
           fecha_turno = $12,
           tipo_turno = $13,
           numero = $14,
           hora_ejecucion = $15,
           repetir_activo = $16,
           repetir_modo = $17,
           repetir_dias = $18,
           repetir_hora = $19
       WHERE id = $20`,
      [
        nuevoTel,
        nuevoNombreCliente,
        nuevaDirId,
        nuevoMovilId,
        nuevoChoferId,
        nuevaHoraAsig,
        nuevoAsigPor,
        nuevaHoraAvisado,
        nuevoAvisadoPor,
        nuevoProgramado,
        nuevaHoraProg,
        nuevaFechaTurno,
        nuevoTipoTurno,
        nuevoNumero,
        nuevaHoraEjec,
        repActivo,
        repModo,
        repDias,
        repHora,
        viajeId,
      ],
    );

    if (nuevoNombreCliente && nuevoTel) {
      await client.query(
        `UPDATE viajes SET nombre_cliente = $1
         WHERE telefono = $2 AND (nombre_cliente IS NULL OR nombre_cliente = '' OR nombre_cliente = $3)`,
        [nuevoNombreCliente, nuevoTel, actual.nombre_cliente || ''],
      );
    }

    if (cambios.length > 0) {
      await registrarHistorial(client, viajeId, operadorId, 'Edición en ficha de viaje', cambios.join(' · '));
    }

    return obtenerViaje(viajeId, client);
  });

  if (resultado.repetir_activo) {
    await generarViajesRepetidos(ahora).catch(() => {});
  }
  return obtenerFichaViaje(viajeId);
}

export async function cambiarCancelacion(viajeId, cancelado, operadorId) {
  return transaccion(async (client) => {
    const { rowCount } = await client.query(
      'UPDATE viajes SET cancelado = $1, cancelado_por = $2 WHERE id = $3',
      [!!cancelado, cancelado ? operadorId : null, viajeId],
    );
    if (!rowCount) throw new ErrorNegocio('Viaje inexistente', 404);
    await registrarHistorial(
      client,
      viajeId,
      operadorId,
      cancelado ? 'Viaje anulado' : 'Viaje restaurado',
      cancelado ? 'Se anuló el viaje.' : 'Se restauró el viaje anulado.',
    );
    return obtenerViaje(viajeId, client);
  });
}

/**
 * Puntúa qué tan bien coincide un fragmento escrito por el operador con una calle del catálogo curado.
 * Contempla prefijos, alias, palabras internas y errores de ortografía/tipeo (incluyendo múltiples palabras).
 */
function puntuarCalleCatalogo(calleRow, fragNorm, fragFon) {
  const nomNorm = calleRow.nombre_normalizado;
  const nomFon = claveFonetica(calleRow.nombre);
  const listaAlias = String(calleRow.alias || '')
    .split(',')
    .map((a) => normalizarDireccion(a))
    .filter(Boolean);

  if (nomNorm === fragNorm) return 120;
  if (nomNorm.startsWith(fragNorm)) return 100;
  if (listaAlias.some((a) => a === fragNorm)) return 98;
  if (listaAlias.some((a) => a.startsWith(fragNorm))) return 92;

  // Evaluación multicriterio palabra por palabra (ej: "camaino carreton" -> "Camino Carretón")
  let mejorPalabras = 0;
  for (const cand of [nomNorm, ...listaAlias]) {
    const ev = evaluarCoincidenciaPalabras(fragNorm, cand);
    if (ev.puntaje > mejorPalabras) mejorPalabras = ev.puntaje;
  }
  if (mejorPalabras >= 85) return mejorPalabras;

  const palabrasNom = nomNorm.split(' ').filter((p) => p.length > 1);
  if (palabrasNom.some((p) => p.startsWith(fragNorm))) return 88;

  const palabrasAlias = listaAlias.flatMap((a) => a.split(' ')).filter((p) => p.length > 1);
  if (palabrasAlias.some((p) => p.startsWith(fragNorm))) return 82;

  if (mejorPalabras > 0) return mejorPalabras;

  if (nomNorm.includes(fragNorm)) return 75;
  if (listaAlias.some((a) => a.includes(fragNorm))) return 70;

  // Coincidencia fonética (b/v, s/c/z, ll/y, h)
  if (fragFon.length >= 2) {
    if (nomFon.startsWith(fragFon)) return 68;
    if (nomFon.split(' ').some((p) => p.startsWith(fragFon))) return 64;
    if (listaAlias.some((a) => claveFonetica(a).startsWith(fragFon))) return 60;
    if (nomFon.includes(fragFon)) return 55;
  }

  // Tolerancia a errores de tipeo en una palabra individual (Levenshtein <= 1 o 2)
  if (fragNorm.length >= 4) {
    for (const p of [...palabrasNom, ...palabrasAlias]) {
      const recorte = p.slice(0, fragNorm.length);
      const dist = distanciaEdicion(fragNorm, recorte);
      if (dist <= 1) return 50;
      if (fragNorm.length >= 6 && dist <= 2) return 42;
    }
  }

  return 0;
}

function referenciasSugeridasParaSitio(nombreSitioNorm) {
  if (nombreSitioNorm === 'amsj' || nombreSitioNorm.includes('hospital') || nombreSitioNorm.includes('sanatorio')) {
    return ['Emergencia', 'Artigas', 'Policlínica', 'Entrada Principal'];
  }
  if (nombreSitioNorm === 'plaza 33' || nombreSitioNorm.includes('treinta y tres')) {
    return ['Asamblea', '18 de Julio', 'Artigas', 'Ciganda'];
  }
  if (nombreSitioNorm.startsWith('camino') || nombreSitioNorm.startsWith('ruta')) {
    return ['km '];
  }
  if (nombreSitioNorm.includes('parque rodo')) {
    return ['Kartódromo', 'Piscina', 'Entrada Principal'];
  }
  if (nombreSitioNorm.includes('terminal')) {
    return ['Boleterías', 'Parada'];
  }
  return ['Emergencia', 'Entrada Principal'];
}

/**
 * Sugerencias de direcciones mientras se escribe.
 * 1) Primero las direcciones ya existentes en la BD usadas por ese teléfono (por asiduidad) y luego por frecuencia general.
 * 2) A continuación, completa con el catálogo curado de calles de San José de Mayo:
 *    - Si comienza con número: respeta SIEMPRE <número> <calle> (ej: "450 art" -> "450 Artigas").
 *    - Si NO comienza con número: contempla tanto el sitio/calle base como la combinación
 *      <sitio> <referencia del punto> (ej: "Camaino carreton km 28" -> "Camino Carretón km 28",
 *      "amsj artigas" -> "AMSJ Artigas", "amsj emergencia" -> "AMSJ Emergencia", "plaza 33 asamblea" -> "Plaza 33 Asamblea").
 */
export async function sugerirDirecciones({ q, telefono, limite = 8 }) {
  const rawQ = String(q ?? '');
  const terminaEnEspacio = /\s$/.test(rawQ);
  const texto = normalizarDireccion(rawQ);
  const tel = normalizarTelefono(telefono);
  const patron = `%${texto.replace(/[%_\\]/g, '\\$&')}%`;
  const prefijo = `${texto.replace(/[%_\\]/g, '\\$&')}%`;

  const { rows: historicas } = await query(
    `WITH del_telefono AS (
       SELECT v.direccion_id, count(*) AS usos, max(v.hora_toma) AS ultimo
       FROM viajes v
       WHERE $1 <> '' AND v.telefono = $1 AND NOT v.cancelado
       GROUP BY v.direccion_id
     )
     SELECT d.id, d.texto, d.veces_usada,
            COALESCE(t.usos, 0)::int AS usos_telefono,
            FALSE AS es_catalogo,
            FALSE AS es_sitio_base,
            FALSE AS es_sitio_referencia,
            FALSE AS es_canonica_exacta
     FROM direcciones d
     LEFT JOIN del_telefono t ON t.direccion_id = d.id
     WHERE ($2 = '' AND t.direccion_id IS NOT NULL)
        OR ($2 <> '' AND d.texto_normalizado LIKE $3)
     ORDER BY COALESCE(t.usos, 0) DESC, t.ultimo DESC NULLS LAST,
              (d.texto_normalizado LIKE $4) DESC, d.veces_usada DESC, d.ultimo_uso DESC NULLS LAST
     LIMIT $5`,
    [tel, texto, patron, prefijo, limite],
  );

  if (!texto) return historicas;

  const { numero, calle } = desglosarNumeroYCalle(rawQ);
  const fragNorm = normalizarDireccion(calle);
  const fragFon = claveFonetica(calle);

  if (!fragNorm) return historicas;

  const callesActivas = await obtenerCallesActivas();

  const candidatos = [];
  const matchSitioDirecto = buscarSitioCompleto(calle, callesActivas);

  // A) Si el operador escribió un sitio sin número y agregó un espacio al final (ej: "AMSJ ", "Plaza 33 "),
  //    ofrecer sugerencias rápidas de referencia para ese sitio.
  if (!numero && terminaEnEspacio && matchSitioDirecto) {
    const refsRapidas = referenciasSugeridasParaSitio(matchSitioDirecto.nombre_normalizado);
    refsRapidas.forEach((r, idx) => {
      const textoSug = `${matchSitioDirecto.nombre} ${r}`;
      candidatos.push({
        id: `sitio-quick-${matchSitioDirecto.id}-${idx}`,
        texto: textoSug,
        textoNorm: normalizarDireccion(textoSug),
        veces_usada: 0,
        usos_telefono: 0,
        es_catalogo: true,
        es_sitio_base: r.endsWith(' '),
        es_sitio_referencia: true,
        es_canonica_exacta: false,
        calle_nombre: textoSug,
        puntaje: 160 - idx,
      });
    });
  }

  // B) Si escribió <sitio> + <referencia del punto> (ej: "Camaino carreton km 28", "amsj artigas",
  //    "amsj emergencia", "plaza 33 asamblea"), desglosar sitio y referencia.
  if (!matchSitioDirecto) {
    const desglose = desglosarSitioYReferencia(calle, callesActivas);
    if (desglose) {
      const { sitio, conector, restoRef } = desglose;
      const baseSitio = numero ? `${numero} ${sitio.nombre}` : sitio.nombre;
      const prefijoSitio = conector ? `${baseSitio} ${conector}` : baseSitio;
      const rNorm = normalizarDireccion(restoRef);
      const rFon = claveFonetica(restoRef);

      if (rNorm) {
        // 1. Coincidencias con referencias comunes de sitios (Emergencia, Policlínica, Entrada, etc.)
        for (const refItem of REFERENCIAS_PUNTO_COMUNES) {
          const pRef = puntuarCalleCatalogo(refItem, rNorm, rFon);
          if (pRef > 0) {
            const textoSug = `${prefijoSitio} ${refItem.nombre}`;
            const exacta = Boolean(buscarSitioCompleto(restoRef, [refItem]));
            candidatos.push({
              id: `sitio-${sitio.id}-${refItem.id}`,
              texto: textoSug,
              textoNorm: normalizarDireccion(textoSug),
              veces_usada: 0,
              usos_telefono: 0,
              es_catalogo: true,
              es_sitio_base: false,
              es_sitio_referencia: true,
              es_canonica_exacta: exacta,
              calle_nombre: textoSug,
              puntaje: 135 + pRef,
            });
          }
        }

        // 2. Coincidencias donde la referencia es una calle del catálogo (ej: "amsj artigas", "plaza 33 asamblea")
        for (const cRef of callesActivas) {
          if (cRef.id === sitio.id) continue;
          const pCalle = puntuarCalleCatalogo(cRef, rNorm, rFon);
          if (pCalle > 0) {
            const textoSug = `${prefijoSitio} ${cRef.nombre}`;
            const exacta = Boolean(buscarSitioCompleto(restoRef, [cRef]));
            candidatos.push({
              id: `sitio-${sitio.id}-calle-${cRef.id}`,
              texto: textoSug,
              textoNorm: normalizarDireccion(textoSug),
              veces_usada: 0,
              usos_telefono: 0,
              es_catalogo: true,
              es_sitio_base: false,
              es_sitio_referencia: true,
              es_canonica_exacta: exacta,
              calle_nombre: textoSug,
              puntaje: 130 + pCalle,
            });
          }
        }

        // 3. Referencia libre o kilométrica con el nombre del sitio ya corregido/canonizado
        //    (ej: "Camaino carreton km 28" -> "Camino Carretón km 28")
        const refFmt = formatearReferenciaPunto(restoRef, callesActivas);
        if (refFmt.texto) {
          const textoSug = `${prefijoSitio} ${refFmt.texto}`;
          candidatos.push({
            id: `sitio-${sitio.id}-libre`,
            texto: textoSug,
            textoNorm: normalizarDireccion(textoSug),
            veces_usada: 0,
            usos_telefono: 0,
            es_catalogo: true,
            es_sitio_base: false,
            es_sitio_referencia: true,
            es_canonica_exacta: true,
            calle_nombre: textoSug,
            puntaje: refFmt.esReconocida ? 255 : 150,
          });
        }
      }
    }
  }

  // C) Coincidencias directas de una calle o sitio del catálogo (con o sin número de puerta adelante)
  for (const c of callesActivas) {
    const puntaje = puntuarCalleCatalogo(c, fragNorm, fragFon);
    if (puntaje > 0) {
      const textoSugerido = numero ? `${numero} ${c.nombre}` : c.nombre;
      const esExacta = matchSitioDirecto?.id === c.id;
      candidatos.push({
        id: `calle-${c.id}`,
        texto: textoSugerido,
        textoNorm: normalizarDireccion(textoSugerido),
        veces_usada: 0,
        usos_telefono: 0,
        es_catalogo: true,
        es_sitio_base: !numero,
        es_sitio_referencia: false,
        es_canonica_exacta: esExacta,
        calle_nombre: c.nombre,
        puntaje,
      });
    }
  }

  candidatos.sort((a, b) => b.puntaje - a.puntaje || a.calle_nombre.localeCompare(b.calle_nombre, 'es'));

  const vistos = new Set(historicas.map((h) => normalizarDireccion(h.texto)));
  const combinadas = [...historicas];

  for (const cand of candidatos) {
    if (combinadas.length >= limite) break;
    if (vistos.has(cand.textoNorm)) continue;
    vistos.add(cand.textoNorm);
    combinadas.push({
      id: cand.id,
      texto: cand.texto,
      veces_usada: 0,
      usos_telefono: 0,
      es_catalogo: true,
      es_sitio_base: Boolean(cand.es_sitio_base),
      es_sitio_referencia: Boolean(cand.es_sitio_referencia),
      es_canonica_exacta: Boolean(cand.es_canonica_exacta),
    });
  }

  return combinadas;
}

/**
 * Búsqueda avanzada de viajes para el módulo Clientes y estadísticas por día, mes y año.
 */
export async function buscarViajesClientes(filtros = {}) {
  const condiciones = [];
  const params = [];
  const addParam = (val) => {
    params.push(val);
    return `$${params.length}`;
  };

  const tel = normalizarTelefono(filtros.telefono);
  if (tel) {
    const p = addParam(`%${tel}%`);
    condiciones.push(`v.telefono LIKE ${p}`);
  }

  if (filtros.nombre && String(filtros.nombre).trim()) {
    const nomEsc = String(filtros.nombre).trim().slice(0, 120).replace(/[%_\\]/g, '\\$&');
    const p = addParam(`%${nomEsc}%`);
    condiciones.push(`v.nombre_cliente ILIKE ${p}`);
  }

  const dest = normalizarDireccion(filtros.destino);
  if (dest) {
    const p = addParam(`%${dest.replace(/[%_\\]/g, '\\$&')}%`);
    condiciones.push(`d.texto_normalizado LIKE ${p}`);
  }

  if (filtros.movilId) {
    const p = addParam(Number(filtros.movilId));
    condiciones.push(`v.movil_id = ${p}`);
  } else if (filtros.movil && String(filtros.movil).trim()) {
    const mEsc = String(filtros.movil).trim().slice(0, 100).replace(/[%_\\]/g, '\\$&');
    const p = addParam(`%${mEsc}%`);
    condiciones.push(`COALESCE(v.movil_nombre, m.nombre) ILIKE ${p}`);
  }

  if (filtros.choferId) {
    const p = addParam(Number(filtros.choferId));
    condiciones.push(`v.chofer_id = ${p}`);
  } else if (filtros.chofer && String(filtros.chofer).trim()) {
    const chEsc = String(filtros.chofer).trim().slice(0, 100).replace(/[%_\\]/g, '\\$&');
    const p = addParam(`%${chEsc}%`);
    condiciones.push(`(COALESCE(v.chofer_nombre, c.nombre) ILIKE ${p} OR COALESCE(v.movil_nombre, m.nombre) ILIKE ${p})`);
  }

  if (filtros.operador && String(filtros.operador).trim()) {
    const opEsc = String(filtros.operador).trim().slice(0, 100).replace(/[%_\\]/g, '\\$&');
    const p = addParam(`%${opEsc}%`);
    condiciones.push(`o.nombre ILIKE ${p}`);
  }

  if (filtros.tipoTurno === 'A' || filtros.tipoTurno === 'B') {
    const p = addParam(filtros.tipoTurno);
    condiciones.push(`v.tipo_turno = ${p}`);
  }

  if (filtros.fechaDesde && /^\d{4}-\d{2}-\d{2}$/.test(filtros.fechaDesde)) {
    const p = addParam(filtros.fechaDesde);
    condiciones.push(`v.fecha_turno >= ${p}::date`);
  }

  if (filtros.fechaHasta && /^\d{4}-\d{2}-\d{2}$/.test(filtros.fechaHasta)) {
    const p = addParam(filtros.fechaHasta);
    condiciones.push(`v.fecha_turno <= ${p}::date`);
  }

  if (filtros.dia && /^\d{4}-\d{2}-\d{2}$/.test(filtros.dia)) {
    const p = addParam(filtros.dia);
    condiciones.push(`v.fecha_turno = ${p}::date`);
  }

  if (filtros.mes && /^\d{4}-\d{2}$/.test(filtros.mes)) {
    const p = addParam(filtros.mes);
    condiciones.push(`to_char(v.fecha_turno, 'YYYY-MM') = ${p}`);
  }

  if (filtros.anio && /^\d{4}$/.test(filtros.anio)) {
    const p = addParam(filtros.anio);
    condiciones.push(`to_char(v.fecha_turno, 'YYYY') = ${p}`);
  }

  // Condición base sin filtro de estado para calcular estadísticas de realizados vs anulados
  const whereBase = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

  const estado = filtros.estado || 'realizados';
  const condEstado = [...condiciones];
  if (estado === 'realizados') {
    condEstado.push('v.numero IS NOT NULL AND NOT v.cancelado');
  } else if (estado === 'anulados') {
    condEstado.push('v.cancelado = TRUE');
  } else if (estado === 'programados') {
    condEstado.push('v.programado = TRUE');
  }
  const whereListado = condEstado.length ? `WHERE ${condEstado.join(' AND ')}` : '';

  const limite = Math.min(Math.max(Number(filtros.limite) || 300, 1), 1000);
  const paramsListado = [...params, limite];

  const baseFrom = `
    FROM viajes v
    JOIN direcciones d ON d.id = v.direccion_id
    LEFT JOIN moviles m ON m.id = v.movil_id
    LEFT JOIN choferes c ON c.id = v.chofer_id
    LEFT JOIN operadores o ON o.id = v.operador_id
  `;

  const [
    resViajes,
    resResumen,
    resPorDia,
    resPorMes,
    resPorAnio,
    resTopClientes,
    resTopDestinos,
    resTopChoferes,
    resTopMoviles,
  ] = await Promise.all([
    query(
      `${SELECT_VIAJE}
       ${whereListado}
       ORDER BY COALESCE(v.hora_ejecucion, v.hora_programada, v.hora_toma) DESC, v.id DESC
       LIMIT $${paramsListado.length}`,
      paramsListado,
    ),
    query(
      `SELECT
         COUNT(*)::int AS total_filtrados,
         COUNT(*) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS realizados,
         COUNT(*) FILTER (WHERE v.cancelado)::int AS anulados,
         COUNT(*) FILTER (WHERE v.programado AND NOT v.cancelado)::int AS programados,
         COUNT(DISTINCT NULLIF(v.telefono, '')) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS clientes_unicos,
         COUNT(DISTINCT v.direccion_id) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS destinos_unicos,
         COUNT(DISTINCT v.chofer_id) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS choferes_unicos,
         COUNT(DISTINCT v.movil_id) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS moviles_unicos
       ${baseFrom}
       ${whereBase}`,
      params,
    ),
    query(
      `SELECT
         to_char(v.fecha_turno, 'YYYY-MM-DD') AS periodo,
         COUNT(*) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS realizados,
         COUNT(*) FILTER (WHERE v.cancelado)::int AS anulados,
         COUNT(*) FILTER (WHERE v.programado AND NOT v.cancelado)::int AS programados,
         COUNT(DISTINCT NULLIF(v.telefono, '')) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS clientes_unicos,
         COUNT(DISTINCT v.chofer_id) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS choferes_activos
       ${baseFrom}
       ${whereBase}
       GROUP BY 1
       ORDER BY 1 DESC
       LIMIT 90`,
      params,
    ),
    query(
      `SELECT
         to_char(v.fecha_turno, 'YYYY-MM') AS periodo,
         COUNT(*) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS realizados,
         COUNT(*) FILTER (WHERE v.cancelado)::int AS anulados,
         COUNT(*) FILTER (WHERE v.programado AND NOT v.cancelado)::int AS programados,
         COUNT(DISTINCT NULLIF(v.telefono, '')) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS clientes_unicos,
         COUNT(DISTINCT v.fecha_turno) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS dias_activos
       ${baseFrom}
       ${whereBase}
       GROUP BY 1
       ORDER BY 1 DESC
       LIMIT 36`,
      params,
    ),
    query(
      `SELECT
         to_char(v.fecha_turno, 'YYYY') AS periodo,
         COUNT(*) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS realizados,
         COUNT(*) FILTER (WHERE v.cancelado)::int AS anulados,
         COUNT(*) FILTER (WHERE v.programado AND NOT v.cancelado)::int AS programados,
         COUNT(DISTINCT NULLIF(v.telefono, '')) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS clientes_unicos,
         COUNT(DISTINCT to_char(v.fecha_turno, 'YYYY-MM')) FILTER (WHERE v.numero IS NOT NULL AND NOT v.cancelado)::int AS meses_activos
       ${baseFrom}
       ${whereBase}
       GROUP BY 1
       ORDER BY 1 DESC`,
      params,
    ),
    query(
      `SELECT
         v.telefono,
         COUNT(*)::int AS realizados,
         MAX(COALESCE(v.hora_ejecucion, v.hora_toma)) AS ultimo_viaje,
         (ARRAY_AGG(v.nombre_cliente ORDER BY COALESCE(v.hora_ejecucion, v.hora_toma) DESC) FILTER (WHERE v.nombre_cliente <> ''))[1] AS nombre_cliente,
         (ARRAY_AGG(d.texto ORDER BY COALESCE(v.hora_ejecucion, v.hora_toma) DESC))[1] AS ultimo_destino,
         MODE() WITHIN GROUP (ORDER BY d.texto) AS destino_frecuente,
         MODE() WITHIN GROUP (ORDER BY c.nombre) AS chofer_frecuente
       ${baseFrom}
       ${whereBase ? `${whereBase} AND` : 'WHERE'} v.telefono <> '' AND v.numero IS NOT NULL AND NOT v.cancelado
       GROUP BY v.telefono
       ORDER BY realizados DESC, ultimo_viaje DESC
       LIMIT 20`,
      params,
    ),
    query(
      `SELECT
         d.texto AS direccion,
         COUNT(*)::int AS realizados,
         COUNT(DISTINCT NULLIF(v.telefono, ''))::int AS clientes_unicos
       ${baseFrom}
       ${whereBase ? `${whereBase} AND` : 'WHERE'} v.numero IS NOT NULL AND NOT v.cancelado
       GROUP BY d.id, d.texto
       ORDER BY realizados DESC
       LIMIT 20`,
      params,
    ),
    query(
      `SELECT
         v.chofer_id,
         COALESCE(c.nombre, 'Sin chofer') AS chofer,
         COUNT(*)::int AS realizados,
         COUNT(DISTINCT NULLIF(v.telefono, ''))::int AS clientes_unicos
       ${baseFrom}
       ${whereBase ? `${whereBase} AND` : 'WHERE'} v.numero IS NOT NULL AND NOT v.cancelado
       GROUP BY v.chofer_id, c.nombre
       ORDER BY realizados DESC
       LIMIT 20`,
      params,
    ),
    query(
      `SELECT
         v.movil_id,
         COALESCE(m.nombre, 'Sin móvil') AS movil,
         COUNT(*)::int AS realizados,
         COUNT(DISTINCT NULLIF(v.telefono, ''))::int AS clientes_unicos
       ${baseFrom}
       ${whereBase ? `${whereBase} AND` : 'WHERE'} v.numero IS NOT NULL AND NOT v.cancelado
       GROUP BY v.movil_id, m.nombre
       ORDER BY realizados DESC
       LIMIT 20`,
      params,
    ),
  ]);

  return {
    viajes: resViajes.rows,
    resumen: resResumen.rows[0] || {
      total_filtrados: 0,
      realizados: 0,
      anulados: 0,
      programados: 0,
      clientes_unicos: 0,
      destinos_unicos: 0,
      choferes_unicos: 0,
      moviles_unicos: 0,
    },
    estadisticas: {
      porDia: resPorDia.rows,
      porMes: resPorMes.rows,
      porAnio: resPorAnio.rows,
      topClientes: resTopClientes.rows,
      topDestinos: resTopDestinos.rows,
      topChoferes: resTopChoferes.rows,
      topMoviles: [...resTopMoviles.rows].sort(
        (a, b) => (b.realizados - a.realizados) || compararMoviles(a, b),
      ),
    },
  };
}

/**
 * Catálogo curado de calles de San José de Mayo (Administración).
 */
export async function listarCalles({ q = '' } = {}) {
  const filtro = normalizarDireccion(q);
  if (!filtro) {
    const { rows } = await query(
      `SELECT id, nombre, alias, activa, creado_en
       FROM calles
       ORDER BY nombre ASC`,
    );
    return rows;
  }
  const patron = `%${filtro.replace(/[%_\\]/g, '\\$&')}%`;
  const { rows } = await query(
    `SELECT id, nombre, alias, activa, creado_en
     FROM calles
     WHERE nombre_normalizado LIKE $1 OR alias_normalizado LIKE $1
     ORDER BY (nombre_normalizado LIKE $2) DESC, nombre ASC`,
    [patron, `${filtro.replace(/[%_\\]/g, '\\$&')}%`],
  );
  return rows;
}

export async function crearCalle({ nombre, alias = '' }) {
  const limpioNombre = limpiarDireccion(nombre);
  const normNombre = normalizarDireccion(limpioNombre);
  if (!normNombre) throw new ErrorNegocio('El nombre de la calle es obligatorio');
  const limpioAlias = limpiarDireccion(alias);
  const normAlias = normalizarDireccion(limpioAlias);

  try {
    const { rows } = await query(
      `INSERT INTO calles (nombre, nombre_normalizado, alias, alias_normalizado, activa)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING id, nombre, alias, activa, creado_en`,
      [limpioNombre, normNombre, limpioAlias, normAlias],
    );
    cacheCallesActivas = null;
    return rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw new ErrorNegocio(`Ya existe una calle con el nombre "${limpioNombre}"`);
    }
    throw err;
  }
}

export async function actualizarCalle(id, { nombre, alias, activa }) {
  const resultado = await transaccion(async (client) => {
    const { rows: actuales } = await client.query('SELECT * FROM calles WHERE id = $1 FOR UPDATE', [id]);
    const actual = actuales[0];
    if (!actual) throw new ErrorNegocio('Calle inexistente', 404);

    const nuevoNombre = nombre !== undefined ? limpiarDireccion(nombre) : actual.nombre;
    const normNombre = normalizarDireccion(nuevoNombre);
    if (!normNombre) throw new ErrorNegocio('El nombre de la calle no puede quedar vacío');

    let nuevoAlias = alias !== undefined ? limpiarDireccion(alias) : actual.alias;
    // Si el administrador renombró la calle (ej: "José Batlle y Ordóñez" -> "Batlle y Ordóñez"),
    // conservamos automáticamente el nombre anterior dentro de los alias para que siga reconociéndose.
    if (actual.nombre_normalizado !== normNombre) {
      const listaAlias = String(nuevoAlias || '')
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      const yaEstaEnAlias = listaAlias.some((a) => normalizarDireccion(a) === actual.nombre_normalizado);
      if (!yaEstaEnAlias && actual.nombre) {
        listaAlias.unshift(actual.nombre);
        nuevoAlias = listaAlias.join(', ');
      }
    }

    const normAlias = normalizarDireccion(nuevoAlias);
    const nuevaActiva = activa !== undefined ? Boolean(activa) : actual.activa;

    let actualizada;
    try {
      const { rows } = await client.query(
        `UPDATE calles
         SET nombre = $1,
             nombre_normalizado = $2,
             alias = $3,
             alias_normalizado = $4,
             activa = $5
         WHERE id = $6
         RETURNING id, nombre, alias, activa, creado_en`,
        [nuevoNombre, normNombre, nuevoAlias, normAlias, nuevaActiva, id],
      );
      actualizada = rows[0];
    } catch (err) {
      if (err.code === '23505') {
        throw new ErrorNegocio(`Ya existe otra calle con el nombre "${nuevoNombre}"`);
      }
      throw err;
    }

    // Si cambió el nombre principal de la calle, actualizamos también las direcciones históricas
    // que usaban el nombre anterior (ej: "450 José Batlle y Ordóñez" -> "450 Batlle y Ordóñez")
    if (actual.nombre_normalizado !== normNombre) {
      const { rows: dirs } = await client.query(
        `SELECT id, texto, veces_usada FROM direcciones WHERE texto_normalizado LIKE $1`,
        [`%${actual.nombre_normalizado.replace(/[%_\\]/g, '\\$&')}%`],
      );
      for (const d of dirs) {
        const { numero, calle } = desglosarNumeroYCalle(d.texto);
        if (normalizarDireccion(calle) === actual.nombre_normalizado) {
          const nuevoTextoDir = numero ? `${numero} ${nuevoNombre}` : nuevoNombre;
          const nuevoNormDir = normalizarDireccion(nuevoTextoDir);
          if (nuevoNormDir === normalizarDireccion(d.texto)) continue;

          const { rows: existente } = await client.query(
            'SELECT id FROM direcciones WHERE texto_normalizado = $1 AND id <> $2',
            [nuevoNormDir, d.id],
          );
          if (existente[0]) {
            await client.query('UPDATE viajes SET direccion_id = $1 WHERE direccion_id = $2', [
              existente[0].id,
              d.id,
            ]);
            await client.query(
              'UPDATE direcciones SET veces_usada = veces_usada + $1 WHERE id = $2',
              [d.veces_usada, existente[0].id],
            );
            await client.query('DELETE FROM direcciones WHERE id = $1', [d.id]);
          } else {
            await client.query(
              'UPDATE direcciones SET texto = $1, texto_normalizado = $2 WHERE id = $3',
              [nuevoTextoDir, nuevoNormDir, d.id],
            );
          }
        }
      }
    }

    return actualizada;
  });
  cacheCallesActivas = null;
  return resultado;
}

export async function eliminarCalle(id) {
  const { rows } = await query('DELETE FROM calles WHERE id = $1 RETURNING id, nombre', [id]);
  if (!rows[0]) throw new ErrorNegocio('Calle inexistente', 404);
  cacheCallesActivas = null;
  return rows[0];
}

export async function restaurarCatalogoCalles() {
  const agregadas = await sembrarCallesIniciales();
  cacheCallesActivas = null;
  const total = await listarCalles();
  return { agregadas, total: total.length };
}

export async function obtenerEstadisticas({
  desde,
  hasta,
  dias,
  horaDesde,
  horaHasta,
  tipoTurno,
  movilId,
  choferId,
  cliente,
} = {}) {
  const condiciones = ['v.numero IS NOT NULL', 'NOT v.cancelado'];
  const params = [];
  let paramIdx = 1;

  if (desde && /^\d{4}-\d{2}-\d{2}$/.test(String(desde))) {
    condiciones.push(`v.fecha_turno >= $${paramIdx++}::date`);
    params.push(String(desde));
  }
  if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(hasta))) {
    condiciones.push(`v.fecha_turno <= $${paramIdx++}::date`);
    params.push(String(hasta));
  }
  if (dias) {
    const arrDias = (Array.isArray(dias) ? dias : String(dias).split(','))
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    if (arrDias.length > 0 && arrDias.length < 7) {
      condiciones.push(`EXTRACT(DOW FROM v.hora_toma)::int = ANY($${paramIdx++}::int[])`);
      params.push(arrDias);
    }
  }
  if (horaDesde != null && horaHasta != null) {
    const hD = Number(horaDesde);
    const hH = Number(horaHasta);
    if (Number.isInteger(hD) && Number.isInteger(hH) && hD >= 0 && hD <= 23 && hH >= 0 && hH <= 23) {
      if (hD <= hH) {
        condiciones.push(`EXTRACT(HOUR FROM v.hora_toma)::int BETWEEN $${paramIdx++} AND $${paramIdx++}`);
        params.push(hD, hH);
      } else {
        condiciones.push(`(EXTRACT(HOUR FROM v.hora_toma)::int >= $${paramIdx++} OR EXTRACT(HOUR FROM v.hora_toma)::int <= $${paramIdx++})`);
        params.push(hD, hH);
      }
    }
  }
  if (tipoTurno && (tipoTurno === 'A' || tipoTurno === 'B')) {
    condiciones.push(`v.tipo_turno = $${paramIdx++}`);
    params.push(tipoTurno);
  }
  if (movilId) {
    condiciones.push(`v.movil_id = $${paramIdx++}`);
    params.push(Number(movilId));
  }
  if (choferId) {
    condiciones.push(`v.chofer_id = $${paramIdx++}`);
    params.push(Number(choferId));
  }
  if (cliente && String(cliente).trim()) {
    const cEsc = String(cliente).trim().slice(0, 120).toLowerCase().replace(/[%_\\]/g, '\\$&');
    const c = `%${cEsc}%`;
    condiciones.push(`(LOWER(v.telefono) LIKE $${paramIdx} OR LOWER(v.nombre_cliente) LIKE $${paramIdx})`);
    paramIdx++;
    params.push(c);
  }

  const whereClause = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

  const qTotales = `
    SELECT
      COUNT(v.id)::int AS total_viajes,
      COUNT(DISTINCT v.telefono) FILTER (WHERE COALESCE(v.telefono, '') <> '')::int AS total_clientes,
      COUNT(DISTINCT v.movil_id) FILTER (WHERE v.movil_id IS NOT NULL)::int AS total_moviles,
      COUNT(DISTINCT v.chofer_id) FILTER (WHERE v.chofer_id IS NOT NULL)::int AS total_choferes,
      COUNT(DISTINCT v.fecha_turno)::int AS dias_activos
    FROM viajes v
    ${whereClause}
  `;

  const qPorHora = `
    SELECT EXTRACT(HOUR FROM v.hora_toma)::int AS hora, COUNT(v.id)::int AS cantidad
    FROM viajes v
    ${whereClause}
    GROUP BY EXTRACT(HOUR FROM v.hora_toma)
    ORDER BY hora ASC
  `;

  const qPorDiaSemana = `
    SELECT EXTRACT(DOW FROM v.hora_toma)::int AS dia, COUNT(v.id)::int AS cantidad
    FROM viajes v
    ${whereClause}
    GROUP BY EXTRACT(DOW FROM v.hora_toma)
    ORDER BY dia ASC
  `;

  const qPorFecha = `
    SELECT to_char(v.fecha_turno, 'YYYY-MM-DD') AS fecha, COUNT(v.id)::int AS cantidad
    FROM viajes v
    ${whereClause}
    GROUP BY v.fecha_turno
    ORDER BY v.fecha_turno ASC
    LIMIT 60
  `;

  const qPorTurno = `
    SELECT v.tipo_turno AS tipo, COUNT(v.id)::int AS cantidad
    FROM viajes v
    ${whereClause}
    GROUP BY v.tipo_turno
    ORDER BY v.tipo_turno ASC
  `;

  const qTopDestinos = `
    SELECT d.id, d.texto AS direccion, COUNT(v.id)::int AS cantidad
    FROM viajes v
    JOIN direcciones d ON d.id = v.direccion_id
    ${whereClause}
    GROUP BY d.id, d.texto
    ORDER BY cantidad DESC, d.texto ASC
    LIMIT 15
  `;

  const condTopClientes = [...condiciones, "(COALESCE(v.telefono, '') <> '' OR COALESCE(v.nombre_cliente, '') <> '')"];
  const whereTopClientes = `WHERE ${condTopClientes.join(' AND ')}`;

  const qTopClientes = `
    SELECT
      CASE WHEN COALESCE(v.telefono, '') <> '' THEN v.telefono ELSE v.nombre_cliente END AS telefono,
      MAX(v.nombre_cliente) AS nombre,
      COUNT(v.id)::int AS cantidad,
      to_char(MAX(v.hora_toma), 'YYYY-MM-DD HH24:MI') AS ultimo_viaje
    FROM viajes v
    ${whereTopClientes}
    GROUP BY CASE WHEN COALESCE(v.telefono, '') <> '' THEN v.telefono ELSE v.nombre_cliente END
    ORDER BY cantidad DESC
    LIMIT 15
  `;

  const qPorChofer = `
    SELECT c.id, c.nombre, COUNT(v.id)::int AS cantidad
    FROM viajes v
    JOIN choferes c ON c.id = v.chofer_id
    ${whereClause}
    GROUP BY c.id, c.nombre
    ORDER BY cantidad DESC
  `;

  const qPorMovil = `
    SELECT m.id, m.nombre, COUNT(v.id)::int AS cantidad
    FROM viajes v
    JOIN moviles m ON m.id = v.movil_id
    ${whereClause}
    GROUP BY m.id, m.nombre
    ORDER BY cantidad DESC
  `;

  const qDestinosMapa = `
    SELECT
      d.id,
      d.texto AS direccion,
      COUNT(v.id)::int AS cantidad,
      to_char(MAX(v.hora_toma), 'YYYY-MM-DD HH24:MI') AS ultimo_viaje,
      (array_agg(v.nombre_cliente) FILTER (WHERE COALESCE(v.nombre_cliente, '') <> ''))[1] AS cliente_frecuente
    FROM viajes v
    JOIN direcciones d ON d.id = v.direccion_id
    ${whereClause}
    GROUP BY d.id, d.texto
    ORDER BY cantidad DESC
    LIMIT 1000
  `;

  const [
    resTotales,
    resPorHora,
    resPorDiaSemana,
    resPorFecha,
    resPorTurno,
    resTopDestinos,
    resTopClientes,
    resPorChofer,
    resPorMovil,
    resDestinosMapa,
  ] = await Promise.all([
    query(qTotales, params),
    query(qPorHora, params),
    query(qPorDiaSemana, params),
    query(qPorFecha, params),
    query(qPorTurno, params),
    query(qTopDestinos, params),
    query(qTopClientes, params),
    query(qPorChofer, params),
    query(qPorMovil, params),
    query(qDestinosMapa, params),
  ]);

  const totales = resTotales.rows[0] || { total_viajes: 0, total_clientes: 0, total_moviles: 0, total_choferes: 0, dias_activos: 0 };
  const totalViajes = Number(totales.total_viajes || 0);
  const diasActivos = Number(totales.dias_activos || 0);

  const mapaHoras = Object.fromEntries(resPorHora.rows.map((r) => [r.hora, r.cantidad]));
  const porHora = Array.from({ length: 24 }, (_, h) => ({
    hora: h,
    etiqueta: `${String(h).padStart(2, '0')}:00`,
    cantidad: mapaHoras[h] || 0,
  }));

  const NOMBRES_DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const NOMBRES_DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const mapaDias = Object.fromEntries(resPorDiaSemana.rows.map((r) => [r.dia, r.cantidad]));
  const ordenDias = [1, 2, 3, 4, 5, 6, 0];
  const porDiaSemana = ordenDias.map((d) => ({
    dia: d,
    nombre: NOMBRES_DIAS[d],
    nombreCorto: NOMBRES_DIAS_CORTOS[d],
    cantidad: mapaDias[d] || 0,
  }));

  const destinosMapa = resDestinosMapa.rows.map((r) => {
    const coords = geocodificarDireccion(r.direccion);
    return {
      id: r.id,
      direccion: r.direccion,
      cantidad: r.cantidad,
      ultimoViaje: r.ultimo_viaje,
      cliente: r.cliente_frecuente || '',
      lat: coords.lat,
      lng: coords.lng,
    };
  });

  const topDestinos = resTopDestinos.rows.map((r) => {
    const coords = geocodificarDireccion(r.direccion);
    return {
      id: r.id,
      direccion: r.direccion,
      cantidad: r.cantidad,
      porcentaje: totalViajes > 0 ? Number(((r.cantidad / totalViajes) * 100).toFixed(1)) : 0,
      lat: coords.lat,
      lng: coords.lng,
    };
  });

  return {
    totales: {
      totalViajes,
      totalClientes: Number(totales.total_clientes || 0),
      totalMoviles: Number(totales.total_moviles || 0),
      totalChoferes: Number(totales.total_choferes || 0),
      diasActivos,
      promedioDiario: diasActivos > 0 ? Number((totalViajes / diasActivos).toFixed(1)) : 0,
    },
    porHora,
    porDiaSemana,
    porFecha: resPorFecha.rows,
    porTurno: resPorTurno.rows.map((r) => ({
      tipo: r.tipo,
      nombre: r.tipo === 'A' ? 'Turno A (06 a 18)' : 'Turno B (18 a 06)',
      cantidad: r.cantidad,
      porcentaje: totalViajes > 0 ? Number(((r.cantidad / totalViajes) * 100).toFixed(1)) : 0,
    })),
    topDestinos,
    topClientes: resTopClientes.rows.map((r) => ({
      ...r,
      porcentaje: totalViajes > 0 ? Number(((r.cantidad / totalViajes) * 100).toFixed(1)) : 0,
    })),
    porChofer: resPorChofer.rows.map((r) => ({
      ...r,
      porcentaje: totalViajes > 0 ? Number(((r.cantidad / totalViajes) * 100).toFixed(1)) : 0,
    })),
    porMovil: [...resPorMovil.rows]
      .sort((a, b) => (b.cantidad - a.cantidad) || compararMoviles(a, b))
      .map((r) => ({
        ...r,
        porcentaje: totalViajes > 0 ? Number(((r.cantidad / totalViajes) * 100).toFixed(1)) : 0,
      })),
    destinosMapa,
  };
}
