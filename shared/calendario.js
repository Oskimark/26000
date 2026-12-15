/**
 * Utilidades puras para el calendario interactivo y selección de rangos de fechas
 * (fecha exacta, semana completa lun-dom, mes completo y rangos personalizados).
 */

export const NOMBRES_MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export const DIAS_SEMANA_CORTOS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export function aFechaISO(d) {
  const fecha = d instanceof Date ? d : new Date(d);
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const day = String(fecha.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parsearFechaISO(iso) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, y, m, d] = match;
  return new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0, 0);
}

export function formatearFechaES(iso) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '—';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function sumarDiasISO(iso, delta) {
  const d = parsearFechaISO(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + delta);
  return aFechaISO(d);
}

/**
 * Devuelve el rango Lunes..Domingo que contiene la fecha dada.
 */
export function obtenerRangoSemana(iso) {
  const d = parsearFechaISO(iso) || new Date();
  const dow = d.getDay(); // 0 = Dom, 1 = Lun, ..., 6 = Sáb
  const diffALunes = dow === 0 ? -6 : 1 - dow;
  const lunes = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffALunes, 12);
  const domingo = new Date(lunes.getFullYear(), lunes.getMonth(), lunes.getDate() + 6, 12);
  return {
    desde: aFechaISO(lunes),
    hasta: aFechaISO(domingo),
  };
}

/**
 * Devuelve el rango completo (1° al último día) del mes indicado (mes0: 0..11).
 */
export function obtenerRangoMes(anio, mes0) {
  const inicio = new Date(anio, mes0, 1, 12);
  const fin = new Date(anio, mes0 + 1, 0, 12);
  return {
    desde: aFechaISO(inicio),
    hasta: aFechaISO(fin),
  };
}

/**
 * Devuelve los últimos N días terminando en isoRef (inclusive).
 */
export function obtenerUltimosDias(isoRef, cantidad = 7) {
  const dias = Math.max(1, Number(cantidad) || 1);
  return {
    desde: sumarDiasISO(isoRef, -(dias - 1)),
    hasta: isoRef,
  };
}

/**
 * Devuelve la cantidad inclusiva de días entre desde y hasta.
 */
export function contarDiasRango(desde, hasta) {
  const d1 = parsearFechaISO(desde);
  const d2 = parsearFechaISO(hasta || desde);
  if (!d1 || !d2) return 0;
  const ms = Math.abs(d2.getTime() - d1.getTime());
  return Math.round(ms / 86_400_000) + 1;
}

/**
 * Normaliza un par (desde, hasta) asegurando que desde <= hasta.
 */
export function normalizarRango(desde, hasta) {
  if (!desde && !hasta) return { desde: '', hasta: '' };
  const a = desde || hasta;
  const b = hasta || desde;
  return a <= b ? { desde: a, hasta: b } : { desde: b, hasta: a };
}

/**
 * Indica si un rango coincide exactamente con un mes calendario completo.
 */
export function esMesCompleto(desde, hasta) {
  const d1 = parsearFechaISO(desde);
  const d2 = parsearFechaISO(hasta);
  if (!d1 || !d2) return false;
  if (d1.getFullYear() !== d2.getFullYear() || d1.getMonth() !== d2.getMonth()) return false;
  const r = obtenerRangoMes(d1.getFullYear(), d1.getMonth());
  return r.desde === desde && r.hasta === hasta;
}

/**
 * Genera las celdas de un mes calendario (semanas completas de Lunes a Domingo).
 */
export function obtenerGrillaMes(anio, mes0) {
  const primero = new Date(anio, mes0, 1, 12);
  const ultimo = new Date(anio, mes0 + 1, 0, 12);
  const dowPrimero = primero.getDay(); // 0=Dom .. 6=Sab
  const offsetInicio = dowPrimero === 0 ? 6 : dowPrimero - 1; // cuántos días previos mostrar

  const inicioGrilla = new Date(anio, mes0, 1 - offsetInicio, 12);
  const totalDiasMes = ultimo.getDate();
  const totalCeldas = Math.ceil((offsetInicio + totalDiasMes) / 7) * 7;

  const celdas = [];
  for (let i = 0; i < totalCeldas; i += 1) {
    const fecha = new Date(
      inicioGrilla.getFullYear(),
      inicioGrilla.getMonth(),
      inicioGrilla.getDate() + i,
      12,
    );
    celdas.push({
      iso: aFechaISO(fecha),
      dia: fecha.getDate(),
      esMesActual: fecha.getMonth() === mes0 && fecha.getFullYear() === anio,
    });
  }
  return celdas;
}

/**
 * Genera una etiqueta legible para mostrar en el botón del selector de calendario.
 */
export function formatearResumenRango(desde, hasta) {
  if (!desde) return 'Seleccionar fecha';
  if (!hasta || desde === hasta) {
    return formatearFechaES(desde);
  }
  if (esMesCompleto(desde, hasta)) {
    const d = parsearFechaISO(desde);
    return `${NOMBRES_MESES[d.getMonth()]} ${d.getFullYear()}`;
  }
  return `${formatearFechaES(desde)} → ${formatearFechaES(hasta)}`;
}
