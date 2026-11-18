-- Folha de quilómetros: leitura do conta-quilómetros no fim de cada dia (motoristas)
CREATE TABLE vehicle_km_logs (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  vehicle_id     INT UNSIGNED NOT NULL,
  person_id      INT UNSIGNED NOT NULL,
  department_id  SMALLINT UNSIGNED NULL,
  event_id       INT UNSIGNED NULL,
  log_date       DATE NOT NULL,
  odometer_start INT UNSIGNED NULL,
  odometer_end   INT UNSIGNED NOT NULL,
  distance       INT UNSIGNED NULL,
  note           VARCHAR(300) NULL,
  created_by     INT UNSIGNED NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_km_vehicle (vehicle_id, log_date, odometer_end),
  KEY ix_km_person (person_id, log_date),
  KEY ix_km_date (log_date),
  CONSTRAINT fk_km_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE CASCADE,
  CONSTRAINT fk_km_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE,
  CONSTRAINT fk_km_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL,
  CONSTRAINT fk_km_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
