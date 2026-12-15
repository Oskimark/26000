import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filtrarViajesHistorial,
  ordenarViajesHistorial,
  ordenarHistorialMoviles,
} from './historialOrden.js';

const VIAJES_MUESTRA = [
  {
    id: 1,
    numero: 1,
    tipo_turno: 'B',
    direccion: 'Artigas 450',
    hora_toma: '2026-12-14T21:00:00Z',
    hora_asignacion: '2026-12-14T21:02:00Z',
    hora_avisado: '2026-12-14T21:03:00Z',
    movil: 'Movil 12',
    chofer: 'Ulises Romero',
    telefono: '099111222',
    nombre_cliente: 'Ana',
    programado: false,
    hora_programada: null,
    operador: 'Peca',
    cancelado: false,
  },
  {
    id: 2,
    numero: 10,
    tipo_turno: 'B',
    direccion: 'Hospital San José',
    hora_toma: '2026-12-14T22:10:00Z',
    hora_asignacion: '2026-12-14T22:11:00Z',
    hora_avisado: null,
    movil: 'Movil 04',
    chofer: 'Federico Veintimiglia',
    telefono: '098555666',
    nombre_cliente: 'Carlos',
    programado: true,
    hora_programada: '2026-12-14T22:30:00Z',
    operador: 'Daniel',
    cancelado: false,
  },
  {
    id: 3,
    numero: 2,
    tipo_turno: 'B',
    direccion: '25 de Mayo 120',
    hora_toma: '2026-12-14T21:30:00Z',
    hora_asignacion: null,
    hora_avisado: null,
    movil: null,
    chofer: null,
    telefono: '',
    nombre_cliente: '',
    programado: false,
    hora_programada: null,
    operador: 'Peca',
    cancelado: true,
  },
];

test('filtrarViajesHistorial busca por dirección sin distinguir tildes ni mayúsculas', () => {
  const res = filtrarViajesHistorial(VIAJES_MUESTRA, 'hospital san jose');
  assert.deepEqual(res.map((v) => v.id), [2]);

  const res2 = filtrarViajesHistorial(VIAJES_MUESTRA, 'artigas 450');
  assert.deepEqual(res2.map((v) => v.id), [1]);

  const res3 = filtrarViajesHistorial(VIAJES_MUESTRA, 'mayo 120');
  assert.deepEqual(res3.map((v) => v.id), [3]);
});

test('filtrarViajesHistorial también permite buscar por móvil, chofer, teléfono o número', () => {
  assert.deepEqual(filtrarViajesHistorial(VIAJES_MUESTRA, 'movil 12').map((v) => v.id), [1]);
  assert.deepEqual(filtrarViajesHistorial(VIAJES_MUESTRA, 'federico').map((v) => v.id), [2]);
  assert.deepEqual(filtrarViajesHistorial(VIAJES_MUESTRA, '099111').map((v) => v.id), [1]);
  assert.deepEqual(filtrarViajesHistorial(VIAJES_MUESTRA, 'B010').map((v) => v.id), [2]);
  assert.equal(filtrarViajesHistorial(VIAJES_MUESTRA, '   ').length, 3);
});

test('ordenarViajesHistorial ordena por dirección ascendente y descendente', () => {
  const asc = ordenarViajesHistorial(VIAJES_MUESTRA, 'direccion', 'asc');
  assert.deepEqual(asc.map((v) => v.direccion), ['25 de Mayo 120', 'Artigas 450', 'Hospital San José']);

  const desc = ordenarViajesHistorial(VIAJES_MUESTRA, 'direccion', 'desc');
  assert.deepEqual(desc.map((v) => v.direccion), ['Hospital San José', 'Artigas 450', '25 de Mayo 120']);
});

test('ordenarViajesHistorial ordena por móvil numéricamente ascendente y descendente dejando nulos al final', () => {
  const asc = ordenarViajesHistorial(VIAJES_MUESTRA, 'movil', 'asc');
  assert.deepEqual(asc.map((v) => v.movil), ['Movil 04', 'Movil 12', null]);

  const desc = ordenarViajesHistorial(VIAJES_MUESTRA, 'movil', 'desc');
  assert.deepEqual(desc.map((v) => v.movil), ['Movil 12', 'Movil 04', null]);
});

test('ordenarViajesHistorial ordena por número y hora de inicio ascendente y descendente', () => {
  const numAsc = ordenarViajesHistorial(VIAJES_MUESTRA, 'numero', 'asc');
  assert.deepEqual(numAsc.map((v) => v.numero), [1, 2, 10]);

  const numDesc = ordenarViajesHistorial(VIAJES_MUESTRA, 'numero', 'desc');
  assert.deepEqual(numDesc.map((v) => v.numero), [10, 2, 1]);

  const horaAsc = ordenarViajesHistorial(VIAJES_MUESTRA, 'hora_toma', 'asc');
  assert.deepEqual(horaAsc.map((v) => v.id), [1, 3, 2]);
});

test('ordenarHistorialMoviles ordena por móvil menor a mayor por defecto y soporta asc/desc en todas las columnas', () => {
  const hist = [
    { id: 1, movil: 'Movil 12', chofer: 'Ulises Romero', desde: '2026-12-14T03:20:00Z', hasta: '2026-12-14T06:03:00Z', operador: 'Daniel' },
    { id: 2, movil: 'Movil 04', chofer: 'Federico Veintimiglia', desde: '2026-12-14T03:19:00Z', hasta: '2026-12-14T06:03:00Z', operador: 'Ana' },
    { id: 3, movil: 'Movil 08', chofer: 'Deledon Diego', desde: '2026-12-14T03:20:00Z', hasta: null, operador: 'Daniel' },
  ];

  assert.deepEqual(
    ordenarHistorialMoviles(hist).map((h) => h.movil),
    ['Movil 04', 'Movil 08', 'Movil 12'],
  );

  assert.deepEqual(
    ordenarHistorialMoviles(hist, 'movil', 'desc').map((h) => h.movil),
    ['Movil 12', 'Movil 08', 'Movil 04'],
  );

  assert.deepEqual(
    ordenarHistorialMoviles(hist, 'chofer', 'asc').map((h) => h.chofer),
    ['Deledon Diego', 'Federico Veintimiglia', 'Ulises Romero'],
  );

  assert.deepEqual(
    ordenarHistorialMoviles(hist, 'operador', 'asc').map((h) => h.operador),
    ['Ana', 'Daniel', 'Daniel'],
  );
});

test('ordenarViajesHistorial soporta ordenar por fecha_turno ascendente y descendente', () => {
  const variosDias = [
    { id: 1, fecha_turno: '2026-12-15', tipo_turno: 'A', numero: 1 },
    { id: 2, fecha_turno: '2026-12-13', tipo_turno: 'B', numero: 2 },
    { id: 3, fecha_turno: '2026-12-15', tipo_turno: 'B', numero: 3 },
  ];
  assert.deepEqual(
    ordenarViajesHistorial(variosDias, 'fecha_turno', 'asc').map((v) => v.id),
    [2, 1, 3],
  );
  assert.deepEqual(
    ordenarViajesHistorial(variosDias, 'fecha_turno', 'desc').map((v) => v.id),
    [3, 1, 2],
  );
});
