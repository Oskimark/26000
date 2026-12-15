import { compararMoviles } from './movilesOrden.js';
import { normalizarTexto } from './viajesOrden.js';

function formatearNumeroPlano(numero, tipoTurno = 'A') {
  if (numero == null) return '';
  if (typeof numero === 'string' && /^[AB]\d+$/i.test(numero)) return numero.toUpperCase();
  const letra = String(tipoTurno || 'A').toUpperCase();
  const n = Number(numero);
  if (Number.isNaN(n)) return String(numero);
  return `${letra}${String(n).padStart(3, '0')}`;
}

function limpiarNombreChofer(nombre) {
  const texto = String(nombre ?? '').trim();
  if (!texto) return '';
  const limpio = texto
    .replace(/\s*[-–—·(/]*\s*\b(?:m[oó]vil|coche)\s*[_#º°.-]?\s*\d+\s*\)?\s*$/i, '')
    .replace(/\s*[-–—·(]+\s*$/, '')
    .trim();
  return limpio || texto;
}

/**
 * Filtra los viajes de un turno según el texto ingresado en el buscador de Historial.
 * Busca todas las palabras (sin distinguir mayúsculas ni acentos) dentro de la dirección
 * y demás datos del viaje (teléfono, cliente, móvil, chofer, operador y número de viaje).
 */
export function filtrarViajesHistorial(viajes, consulta) {
  if (!Array.isArray(viajes)) return [];
  const q = normalizarTexto(consulta);
  if (!q) return viajes;
  const palabras = q.split(' ').filter(Boolean);
  if (!palabras.length) return viajes;

  return viajes.filter((v) => {
    const numeroTexto = v.numero_formateado || formatearNumeroPlano(v.numero, v.tipo_turno);
    const bolsa = normalizarTexto([
      v.direccion,
      v.telefono,
      v.nombre_cliente,
      v.movil,
      v.chofer,
      v.operador,
      numeroTexto,
    ].filter(Boolean).join(' '));

    return palabras.every((p) => bolsa.includes(p));
  });
}

function compararTexto(a, b) {
  const sa = String(a ?? '').trim();
  const sb = String(b ?? '').trim();
  return sa.localeCompare(sb, 'es', { numeric: true, sensitivity: 'base' });
}

function aTimestamp(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function compararConNulosAlFinal(valA, valB, cmpValores, dir) {
  const vacioA = valA === null || valA === undefined || valA === '';
  const vacioB = valB === null || valB === undefined || valB === '';
  if (vacioA && vacioB) return 0;
  if (vacioA) return 1;
  if (vacioB) return -1;
  const res = cmpValores(valA, valB);
  return dir === 'desc' ? -res : res;
}

function condicionViajeOrden(v) {
  if (v.cancelado) return 2; // Anulado
  if (v.numero != null) return 0; // Completado
  return 1; // Pendiente
}

/**
 * Ordena los viajes del turno en el módulo Historial por cualquier columna,
 * en sentido ascendente ('asc') o descendente ('desc').
 * Los valores vacíos/nulos se ubican siempre al final para facilitar la lectura.
 */
export function ordenarViajesHistorial(viajes, campo = 'numero', dir = 'desc') {
  if (!Array.isArray(viajes)) return [];
  const direccion = dir === 'asc' ? 'asc' : 'desc';

  return [...viajes].sort((a, b) => {
    let cmp = 0;

    switch (campo) {
      case 'fecha_turno': {
        const keyA = a.fecha_turno ? `${a.fecha_turno}_${a.tipo_turno || ''}` : null;
        const keyB = b.fecha_turno ? `${b.fecha_turno}_${b.tipo_turno || ''}` : null;
        cmp = compararConNulosAlFinal(keyA, keyB, compararTexto, direccion);
        break;
      }
      case 'numero':
        cmp = compararConNulosAlFinal(
          a.numero != null ? Number(a.numero) : null,
          b.numero != null ? Number(b.numero) : null,
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'direccion':
        cmp = compararConNulosAlFinal(a.direccion, b.direccion, compararTexto, direccion);
        break;
      case 'hora_toma':
        cmp = compararConNulosAlFinal(
          aTimestamp(a.hora_toma),
          aTimestamp(b.hora_toma),
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'hora_asignacion':
        cmp = compararConNulosAlFinal(
          aTimestamp(a.hora_asignacion || a.hora_fin),
          aTimestamp(b.hora_asignacion || b.hora_fin),
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'movil':
        cmp = compararConNulosAlFinal(
          a.movil || null,
          b.movil || null,
          (x, y) => compararMoviles(x, y),
          direccion,
        );
        break;
      case 'chofer':
        cmp = compararConNulosAlFinal(
          limpiarNombreChofer(a.chofer) || null,
          limpiarNombreChofer(b.chofer) || null,
          compararTexto,
          direccion,
        );
        break;
      case 'hora_avisado':
        cmp = compararConNulosAlFinal(
          aTimestamp(a.hora_avisado),
          aTimestamp(b.hora_avisado),
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'telefono': {
        const telA = String(a.telefono || a.nombre_cliente || '').trim() || null;
        const telB = String(b.telefono || b.nombre_cliente || '').trim() || null;
        cmp = compararConNulosAlFinal(telA, telB, compararTexto, direccion);
        break;
      }
      case 'hora_programada':
        cmp = compararConNulosAlFinal(
          a.programado ? aTimestamp(a.hora_programada) : null,
          b.programado ? aTimestamp(b.hora_programada) : null,
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'operador':
        cmp = compararConNulosAlFinal(a.operador || null, b.operador || null, compararTexto, direccion);
        break;
      case 'condicion': {
        const res = condicionViajeOrden(a) - condicionViajeOrden(b);
        cmp = direccion === 'desc' ? -res : res;
        break;
      }
      default:
        cmp = 0;
    }

    if (cmp !== 0) return cmp;
    // Desempate estable por número descendente e id descendente
    const numA = a.numero != null ? Number(a.numero) : -1;
    const numB = b.numero != null ? Number(b.numero) : -1;
    if (numA !== numB) return numB - numA;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
}

/**
 * Ordena la tabla "Móviles y choferes en este turno" por cualquier columna
 * en sentido ascendente ('asc') o descendente ('desc').
 * Por defecto ordena por móvil de menor a mayor (orden numérico natural).
 */
export function ordenarHistorialMoviles(lista, campo = 'movil', dir = 'asc') {
  if (!Array.isArray(lista)) return [];
  const direccion = dir === 'desc' ? 'desc' : 'asc';

  return [...lista].sort((a, b) => {
    let cmp = 0;

    switch (campo) {
      case 'fecha_turno': {
        const keyA = a.fecha_turno ? `${a.fecha_turno}_${a.tipo_turno || ''}` : null;
        const keyB = b.fecha_turno ? `${b.fecha_turno}_${b.tipo_turno || ''}` : null;
        cmp = compararConNulosAlFinal(keyA, keyB, compararTexto, direccion);
        break;
      }
      case 'movil':
        cmp = compararConNulosAlFinal(
          a.movil || null,
          b.movil || null,
          (x, y) => compararMoviles(x, y),
          direccion,
        );
        break;
      case 'chofer':
        cmp = compararConNulosAlFinal(
          limpiarNombreChofer(a.chofer) || null,
          limpiarNombreChofer(b.chofer) || null,
          compararTexto,
          direccion,
        );
        break;
      case 'desde':
        cmp = compararConNulosAlFinal(
          aTimestamp(a.desde),
          aTimestamp(b.desde),
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'hasta':
        cmp = compararConNulosAlFinal(
          aTimestamp(a.hasta),
          aTimestamp(b.hasta),
          (x, y) => x - y,
          direccion,
        );
        break;
      case 'operador':
        cmp = compararConNulosAlFinal(
          a.operador || 'Sistema',
          b.operador || 'Sistema',
          compararTexto,
          direccion,
        );
        break;
      default:
        cmp = 0;
    }

    if (cmp !== 0) return cmp;
    const cmpMovil = compararMoviles(a, b);
    if (cmpMovil !== 0) return cmpMovil;
    return (aTimestamp(a.desde) || 0) - (aTimestamp(b.desde) || 0);
  });
}
