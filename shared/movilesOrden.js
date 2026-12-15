/**
 * Utilidad compartida para ordenar coches / móviles siempre de menor a mayor
 * (orden numérico natural) en el backend y en todas las pantallas del cliente.
 */

/**
 * Extrae el número principal del nombre de un coche/móvil.
 * Ej.: "Móvil 1" -> 1, "MOVIL_02" -> 2, "Coche 10" -> 10, "25" -> 25.
 * Devuelve null si el nombre no contiene dígitos.
 */
export function extraerNumeroMovil(item) {
  const texto = typeof item === 'string'
    ? item
    : String(item?.nombre ?? item?.movil ?? '');
  const match = texto.match(/\d+/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

/**
 * Comparador ascendente (menor a mayor) para coches/móviles.
 * 1. Si ambos tienen número y difieren, ordena numéricamente de menor a mayor.
 * 2. Los coches con número van antes que los que no tienen número.
 * 3. Empates se resuelven con orden natural ascendente en español y luego por id.
 */
export function compararMoviles(a, b) {
  const nombreA = (typeof a === 'string' ? a : String(a?.nombre ?? a?.movil ?? '')).trim();
  const nombreB = (typeof b === 'string' ? b : String(b?.nombre ?? b?.movil ?? '')).trim();

  const numA = extraerNumeroMovil(nombreA);
  const numB = extraerNumeroMovil(nombreB);

  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;

  const cmpBase = nombreA.localeCompare(nombreB, 'es', { numeric: true, sensitivity: 'base' });
  if (cmpBase !== 0) return cmpBase;

  const cmpExacto = nombreA.localeCompare(nombreB, 'es', { numeric: true });
  if (cmpExacto !== 0) return cmpExacto;

  const idA = Number(a?.id ?? a?.movil_id ?? 0);
  const idB = Number(b?.id ?? b?.movil_id ?? 0);
  return idA - idB;
}

/**
 * Devuelve una nueva copia del listado de coches/móviles ordenada siempre de menor a mayor.
 */
export function ordenarMoviles(lista) {
  if (!Array.isArray(lista)) return [];
  return [...lista].sort(compararMoviles);
}
