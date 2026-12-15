import test from 'node:test';
import assert from 'node:assert/strict';
import { extraerNumeroMovil, compararMoviles, ordenarMoviles } from './movilesOrden.js';

test('extraerNumeroMovil obtiene el número principal en distintos formatos', () => {
  assert.equal(extraerNumeroMovil('1'), 1);
  assert.equal(extraerNumeroMovil('007'), 7);
  assert.equal(extraerNumeroMovil('Móvil 14'), 14);
  assert.equal(extraerNumeroMovil('MOVIL_03'), 3);
  assert.equal(extraerNumeroMovil({ id: 5, nombre: 'Coche 25' }), 25);
  assert.equal(extraerNumeroMovil({ movil_id: 9, movil: 'Unidad #102' }), 102);
  assert.equal(extraerNumeroMovil('Camioneta'), null);
  assert.equal(extraerNumeroMovil(''), null);
});

test('ordenarMoviles ordena coches de menor a mayor numéricamente y no alfabéticamente', () => {
  const entrada = [
    { id: 1, nombre: 'Móvil 10' },
    { id: 2, nombre: 'Móvil 2' },
    { id: 3, nombre: 'Móvil 1' },
    { id: 4, nombre: 'Móvil 20' },
    { id: 5, nombre: 'Móvil 3' },
    { id: 6, nombre: 'Móvil 11' },
    { id: 7, nombre: 'Móvil 100' },
  ];

  const ordenados = ordenarMoviles(entrada);
  assert.deepEqual(
    ordenados.map((m) => m.nombre),
    ['Móvil 1', 'Móvil 2', 'Móvil 3', 'Móvil 10', 'Móvil 11', 'Móvil 20', 'Móvil 100'],
  );
  // No muta el array original
  assert.equal(entrada[0].nombre, 'Móvil 10');
});

test('ordenarMoviles ordena de menor a mayor incluso con prefijos o formatos mezclados e inactivos', () => {
  const entrada = [
    { id: 1, nombre: 'MOVIL_12', activo: true },
    { id: 2, nombre: 'Coche 3', activo: false },
    { id: 3, nombre: '1', activo: true },
    { id: 4, nombre: 'MOVIL_02', activo: true },
    { id: 5, nombre: 'Móvil 10', activo: false },
    { id: 6, nombre: '25', activo: true },
    { id: 7, nombre: 'Reserva', activo: true },
    { id: 8, nombre: 'Auxilio', activo: true },
  ];

  const ordenados = ordenarMoviles(entrada);
  assert.deepEqual(
    ordenados.map((m) => m.nombre),
    ['1', 'MOVIL_02', 'Coche 3', 'Móvil 10', 'MOVIL_12', '25', 'Auxilio', 'Reserva'],
  );
});

test('compararMoviles desempata correctamente números iguales con sufijos o subnúmeros', () => {
  const entrada = [
    { id: 1, nombre: 'Móvil 5B' },
    { id: 2, nombre: 'Móvil 5' },
    { id: 3, nombre: 'Móvil 5A' },
    { id: 4, nombre: 'Móvil 5 - 10' },
    { id: 5, nombre: 'Móvil 5 - 2' },
  ];

  const ordenados = [...entrada].sort(compararMoviles);
  assert.deepEqual(
    ordenados.map((m) => m.nombre),
    ['Móvil 5', 'Móvil 5 - 2', 'Móvil 5 - 10', 'Móvil 5A', 'Móvil 5B'],
  );
});

test('ordenarMoviles tolera entradas vacías o nulas', () => {
  assert.deepEqual(ordenarMoviles([]), []);
  assert.deepEqual(ordenarMoviles(null), []);
  assert.deepEqual(ordenarMoviles(undefined), []);
});
