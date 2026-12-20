-- Esquema de la base de datos. Idempotente: se ejecuta en cada arranque.

CREATE TABLE IF NOT EXISTS operadores (
  id            SERIAL PRIMARY KEY,
  usuario       TEXT NOT NULL UNIQUE,
  nombre        TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  rol           TEXT NOT NULL DEFAULT 'operador' CHECK (rol IN ('operador', 'admin')),
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  permisos      JSONB DEFAULT NULL,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE operadores ADD COLUMN IF NOT EXISTS permisos JSONB DEFAULT NULL;

CREATE TABLE IF NOT EXISTS choferes (
  id        SERIAL PRIMARY KEY,
  nombre    TEXT NOT NULL,
  activo    BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Móviles (coches) de la flota.
CREATE TABLE IF NOT EXISTS moviles (
  id        SERIAL PRIMARY KEY,
  nombre    TEXT NOT NULL UNIQUE,
  activo    BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Asignación de móviles y choferes por turno ('A' = 06 a 18, 'B' = 18 a 06 del día siguiente).
CREATE TABLE IF NOT EXISTS turno_moviles (
  fecha_turno  DATE NOT NULL,
  tipo_turno   CHAR(1) NOT NULL CHECK (tipo_turno IN ('A', 'B')),
  movil_id     INTEGER NOT NULL REFERENCES moviles(id) ON DELETE CASCADE,
  chofer_id    INTEGER REFERENCES choferes(id) ON DELETE SET NULL,
  activo       BOOLEAN NOT NULL DEFAULT TRUE,
  asignado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  asignado_por INTEGER REFERENCES operadores(id),
  PRIMARY KEY (fecha_turno, tipo_turno, movil_id)
);
CREATE INDEX IF NOT EXISTS idx_turno_moviles_turno ON turno_moviles (fecha_turno, tipo_turno);

-- Historial temporal completo: qué chofer estuvo asignado a cada móvil en cada intervalo [desde, hasta).
CREATE TABLE IF NOT EXISTS movil_chofer_historial (
  id          SERIAL PRIMARY KEY,
  movil_id    INTEGER NOT NULL REFERENCES moviles(id) ON DELETE CASCADE,
  chofer_id   INTEGER REFERENCES choferes(id) ON DELETE SET NULL,
  fecha_turno DATE NOT NULL,
  tipo_turno  CHAR(1) NOT NULL CHECK (tipo_turno IN ('A', 'B')),
  desde       TIMESTAMPTZ NOT NULL DEFAULT now(),
  hasta       TIMESTAMPTZ,
  operador_id INTEGER REFERENCES operadores(id)
);
CREATE INDEX IF NOT EXISTS idx_movil_chofer_hist_movil ON movil_chofer_historial (movil_id, desde DESC);
CREATE INDEX IF NOT EXISTS idx_movil_chofer_hist_turno ON movil_chofer_historial (fecha_turno, tipo_turno, movil_id);
CREATE INDEX IF NOT EXISTS idx_movil_chofer_hist_chofer ON movil_chofer_historial (chofer_id, desde DESC);

-- Choferes que trabajan en cada turno (conservado por compatibilidad histórica).
CREATE TABLE IF NOT EXISTS turno_choferes (
  fecha_turno DATE NOT NULL,
  tipo_turno  CHAR(1) NOT NULL CHECK (tipo_turno IN ('A', 'B')),
  chofer_id   INTEGER NOT NULL REFERENCES choferes(id),
  PRIMARY KEY (fecha_turno, tipo_turno, chofer_id)
);

CREATE TABLE IF NOT EXISTS direcciones (
  id                SERIAL PRIMARY KEY,
  texto             TEXT NOT NULL,
  texto_normalizado TEXT NOT NULL UNIQUE,
  veces_usada       INTEGER NOT NULL DEFAULT 0,
  ultimo_uso        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_direcciones_frecuencia ON direcciones (veces_usada DESC);

CREATE TABLE IF NOT EXISTS viajes (
  id              SERIAL PRIMARY KEY,
  telefono        TEXT NOT NULL DEFAULT '',
  nombre_cliente  TEXT NOT NULL DEFAULT '',
  direccion_id    INTEGER NOT NULL REFERENCES direcciones(id),
  movil_id        INTEGER REFERENCES moviles(id) ON DELETE SET NULL,
  chofer_id       INTEGER REFERENCES choferes(id),
  operador_id     INTEGER REFERENCES operadores(id),      -- quién tomó el llamado
  hora_toma       TIMESTAMPTZ NOT NULL DEFAULT now(),     -- cuándo se tomó el llamado
  programado      BOOLEAN NOT NULL DEFAULT FALSE,
  hora_programada TIMESTAMPTZ,
  -- Turno al que pertenece (el de ejecución: hora_toma o hora_programada)
  fecha_turno     DATE NOT NULL,
  tipo_turno      CHAR(1) NOT NULL CHECK (tipo_turno IN ('A', 'B')),
  -- Se completan al ejecutarse (inmediato: al guardar; programado: al llegar la hora)
  numero          INTEGER,
  hora_ejecucion  TIMESTAMPTZ,
  -- Despacho: cuándo y quién asignó el chofer
  hora_asignacion TIMESTAMPTZ,
  asignado_por    INTEGER REFERENCES operadores(id),
  hora_avisado    TIMESTAMPTZ,
  avisado_por     INTEGER REFERENCES operadores(id),
  hora_fin        TIMESTAMPTZ,
  cancelado       BOOLEAN NOT NULL DEFAULT FALSE,
  cancelado_por   INTEGER REFERENCES operadores(id),
  repetir_activo  BOOLEAN NOT NULL DEFAULT FALSE,
  repetir_modo    TEXT NOT NULL DEFAULT 'diario',
  repetir_dias    TEXT NOT NULL DEFAULT '',
  repetir_hora    TEXT NOT NULL DEFAULT '',
  viaje_origen_id INTEGER REFERENCES viajes(id) ON DELETE SET NULL,
  CONSTRAINT chk_programado CHECK (NOT programado OR hora_programada IS NOT NULL)
);
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS movil_id INTEGER REFERENCES moviles(id) ON DELETE SET NULL;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS nombre_cliente TEXT NOT NULL DEFAULT '';
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS hora_avisado TIMESTAMPTZ;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS avisado_por INTEGER REFERENCES operadores(id);
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS repetir_activo BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS repetir_modo TEXT NOT NULL DEFAULT 'diario';
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS repetir_dias TEXT NOT NULL DEFAULT '';
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS repetir_hora TEXT NOT NULL DEFAULT '';
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS viaje_origen_id INTEGER REFERENCES viajes(id) ON DELETE SET NULL;

-- Registro inmutable de la unidad que hizo cada viaje: además de los ids, cada viaje guarda el NOMBRE
-- del móvil y del chofer vigentes en el momento de la asignación. Así el historial no cambia si luego
-- el coche pasa a otro chofer (relevo), se renombra o se elimina el móvil/chofer.
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS movil_nombre TEXT;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS chofer_nombre TEXT;

CREATE OR REPLACE FUNCTION fn_viajes_snapshot_unidad() RETURNS trigger AS $$
BEGIN
  -- Solo se (re)captura el nombre cuando se asigna/cambia el id; nunca por cambios posteriores en choferes/moviles.
  IF NEW.chofer_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.chofer_id IS DISTINCT FROM OLD.chofer_id OR NEW.chofer_nombre IS NULL) THEN
    SELECT nombre INTO NEW.chofer_nombre FROM choferes WHERE id = NEW.chofer_id;
  END IF;
  IF NEW.movil_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.movil_id IS DISTINCT FROM OLD.movil_id OR NEW.movil_nombre IS NULL) THEN
    SELECT nombre INTO NEW.movil_nombre FROM moviles WHERE id = NEW.movil_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_viajes_snapshot_unidad ON viajes;
CREATE TRIGGER trg_viajes_snapshot_unidad
  BEFORE INSERT OR UPDATE OF movil_id, chofer_id ON viajes
  FOR EACH ROW EXECUTE FUNCTION fn_viajes_snapshot_unidad();

-- Completa los viajes anteriores a este cambio con los nombres actuales (mejor dato disponible).
UPDATE viajes v SET chofer_nombre = c.nombre FROM choferes c WHERE c.id = v.chofer_id AND v.chofer_nombre IS NULL;
UPDATE viajes v SET movil_nombre = m.nombre FROM moviles m WHERE m.id = v.movil_id AND v.movil_nombre IS NULL;

CREATE INDEX IF NOT EXISTS idx_viajes_turno ON viajes (fecha_turno, tipo_turno);
CREATE INDEX IF NOT EXISTS idx_viajes_movil ON viajes (movil_id);
CREATE INDEX IF NOT EXISTS idx_viajes_chofer ON viajes (chofer_id) WHERE chofer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_viajes_telefono ON viajes (telefono);
CREATE INDEX IF NOT EXISTS idx_viajes_telefono_id ON viajes (telefono, id DESC) WHERE telefono <> '';
CREATE INDEX IF NOT EXISTS idx_viajes_hora_toma ON viajes (hora_toma DESC);
CREATE INDEX IF NOT EXISTS idx_viajes_pendientes ON viajes (hora_programada) WHERE numero IS NULL;
CREATE INDEX IF NOT EXISTS idx_viajes_prog_sin_avisar ON viajes (hora_programada) WHERE programado AND NOT cancelado AND hora_avisado IS NULL;
CREATE INDEX IF NOT EXISTS idx_viajes_prog_hora ON viajes (hora_programada DESC) WHERE programado;
CREATE INDEX IF NOT EXISTS idx_viajes_repetir_activo ON viajes (id) WHERE repetir_activo = TRUE AND NOT cancelado;
CREATE INDEX IF NOT EXISTS idx_viajes_origen ON viajes (viaje_origen_id) WHERE viaje_origen_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_viajes_numero ON viajes (fecha_turno, tipo_turno, numero);

CREATE TABLE IF NOT EXISTS viaje_historial (
  id          SERIAL PRIMARY KEY,
  viaje_id    INTEGER NOT NULL REFERENCES viajes(id) ON DELETE CASCADE,
  operador_id INTEGER REFERENCES operadores(id),
  fecha       TIMESTAMPTZ NOT NULL DEFAULT now(),
  accion      TEXT NOT NULL,
  detalle     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_viaje_historial_viaje ON viaje_historial (viaje_id, fecha DESC);

CREATE TABLE IF NOT EXISTS configuracion (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
INSERT INTO configuracion (clave, valor)
VALUES
  ('minutos_aviso_programado', '5'),
  ('mostrar_nombre_recepcion', 'true')
ON CONFLICT (clave) DO NOTHING;

CREATE TABLE IF NOT EXISTS calles (
  id                SERIAL PRIMARY KEY,
  nombre            TEXT NOT NULL,
  nombre_normalizado TEXT NOT NULL UNIQUE,
  alias             TEXT NOT NULL DEFAULT '',
  alias_normalizado TEXT NOT NULL DEFAULT '',
  activa            BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_calles_nombre_norm ON calles (nombre_normalizado);
