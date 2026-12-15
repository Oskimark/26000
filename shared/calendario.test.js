import test from 'node:test';
import assert from 'node:assert/strict';
import {
  obtenerRangoSemana,
  obtenerRangoMes,
  obtenerUltimosDias,
  contarDiasRango,
  normalizarRango,
  esMesCompleto,
  obtenerGrillaMes,
  formatearResumenRango,
} from './calendario.js';

test('obtenerRangoSemana devuelve lunes a domingo para cualquier día de la semana', () => {
  // 2026-12-15 es martes
  assert.deepEqual(obtenerRangoSemana('2026-12-15'), {
    desde: '2026-12-14',
    hasta: '2026-12-20',
  });
  // 2026-12-20 es domingo -> sigue perteneciendo a la semana del lunes 14
  assert.deepEqual(obtenerRangoSemana('2026-12-20'), {
    desde: '2026-12-14',
    hasta: '2026-12-20',
  });
  // 2026-12-14 es lunes
  assert.deepEqual(obtenerRangoSemana('2026-12-14'), {
    desde: '2026-12-14',
    hasta: '2026-12-20',
  });
});

test('obtenerRangoMes devuelve el mes completo incluyendo años bisiestos', () => {
  assert.deepEqual(obtenerRangoMes(2026, 11), {
    desde: '2026-12-01',
    hasta: '2026-12-31',
  });
  assert.deepEqual(obtenerRangoMes(2024, 1), {
    desde: '2024-02-01',
    hasta: '2024-02-29',
  });
  assert.deepEqual(obtenerRangoMes(2026, 1), {
    desde: '2026-02-01',
    hasta: '2026-02-28',
  });
});

test('obtenerUltimosDias, contarDiasRango y normalizarRango funcionan correctamente', () => {
  assert.deepEqual(obtenerUltimosDias('2026-12-15', 7), {
    desde: '2026-12-09',
    hasta: '2026-12-15',
  });
  assert.equal(contarDiasRango('2026-12-14', '2026-12-14'), 1);
  assert.equal(contarDiasRango('2026-12-14', '2026-12-20'), 7);
  assert.deepEqual(normalizarRango('2026-12-20', '2026-12-10'), {
    desde: '2026-12-10',
    hasta: '2026-12-20',
  });
});

test('esMesCompleto y formatearResumenRango muestran etiquetas claras', () => {
  assert.equal(esMesCompleto('2026-12-01', '2026-12-31'), true);
  assert.equal(esMesCompleto('2026-12-01', '2026-12-30'), false);
  assert.equal(formatearResumenRango('2026-12-14', '2026-12-14'), '14/12/2026');
  assert.equal(formatearResumenRango('2026-12-01', '2026-12-31'), 'Diciembre 2026');
  assert.equal(formatearResumenRango('2026-12-14', '2026-12-20'), '14/12/2026 → 20/12/2026');
});

test('obtenerGrillaMes construye semanas completas de lunes a domingo', () => {
  const grilla = obtenerGrillaMes(2026, 11); // Diciembre 2026 empieza un martes
  assert.equal(grilla.length % 7, 0);
  assert.equal(grilla[0].iso, '2026-11-30');
  assert.equal(grilla[0].esMesActual, false);
  assert.equal(grilla[1].iso, '2026-12-01');
  assert.equal(grilla[1].esMesActual, true);
  assert.ok(grilla.some((c) => c.iso === '2026-12-31' && c.esMesActual));
});
