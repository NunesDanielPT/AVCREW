-- Eventos (projectos), serviços, escalas e viaturas por evento.
-- As datas/horas são guardadas como hora local (o que o utilizador escreve).

CREATE TABLE events (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code         VARCHAR(20)  NOT NULL,
  title        VARCHAR(200) NOT NULL,
  status       ENUM('proposta','confirmado','concluido','cancelado') NOT NULL DEFAULT 'proposta',
  event_type   VARCHAR(60)  NULL,
  client_id    INT UNSIGNED NULL,
  location_id  INT UNSIGNED NULL,
  start_at     DATETIME     NOT NULL,
  end_at       DATETIME     NOT NULL,
  planner_id   INT UNSIGNED NULL,
  manager_id   INT UNSIGNED NULL,
  notes        TEXT         NULL,
  created_by   INT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_events_code (code),
  KEY ix_events_dates (start_at, end_at),
  KEY ix_events_status (status),
  CONSTRAINT fk_events_client   FOREIGN KEY (client_id)   REFERENCES clients (id)   ON DELETE SET NULL,
  CONSTRAINT fk_events_location FOREIGN KEY (location_id) REFERENCES locations (id) ON DELETE SET NULL,
  CONSTRAINT fk_events_planner  FOREIGN KEY (planner_id)  REFERENCES users (id)     ON DELETE SET NULL,
  CONSTRAINT fk_events_manager  FOREIGN KEY (manager_id)  REFERENCES users (id)     ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Serviços: parent_id NULL = serviço principal; com parent_id = subserviço
CREATE TABLE services (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_id       INT UNSIGNED NOT NULL,
  parent_id      INT UNSIGNED NULL,
  kind           ENUM('montagem','ensaio','evento','desmontagem','transporte','outro') NOT NULL DEFAULT 'evento',
  title          VARCHAR(150) NULL,
  department_id  SMALLINT UNSIGNED NULL,
  start_at       DATETIME     NOT NULL,
  end_at         DATETIME     NOT NULL,
  needed         SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  notes          TEXT         NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_services_event (event_id),
  KEY ix_services_dates (start_at, end_at),
  CONSTRAINT fk_services_event  FOREIGN KEY (event_id)      REFERENCES events (id)      ON DELETE CASCADE,
  CONSTRAINT fk_services_parent FOREIGN KEY (parent_id)     REFERENCES services (id)    ON DELETE CASCADE,
  CONSTRAINT fk_services_dept   FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Escalas (serviço individual de cada pessoa)
CREATE TABLE assignments (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id    INT UNSIGNED NOT NULL,
  person_id     INT UNSIGNED NOT NULL,
  status        ENUM('solicitado','marcado','rejeitado','cancelado') NOT NULL DEFAULT 'solicitado',
  role          VARCHAR(80)  NULL,
  notes         VARCHAR(500) NULL,
  response_note VARCHAR(500) NULL,
  responded_at  DATETIME     NULL,
  created_by    INT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_assign (service_id, person_id),
  KEY ix_assign_person (person_id, status),
  CONSTRAINT fk_assign_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE,
  CONSTRAINT fk_assign_person  FOREIGN KEY (person_id)  REFERENCES people (id)   ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE event_vehicles (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_id         INT UNSIGNED NOT NULL,
  vehicle_id       INT UNSIGNED NOT NULL,
  driver_person_id INT UNSIGNED NULL,
  notes            VARCHAR(500) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ev_vehicle (event_id, vehicle_id),
  KEY ix_ev_vehicle (vehicle_id),
  CONSTRAINT fk_ev_event   FOREIGN KEY (event_id)         REFERENCES events (id)   ON DELETE CASCADE,
  CONSTRAINT fk_ev_vehicle FOREIGN KEY (vehicle_id)       REFERENCES vehicles (id) ON DELETE CASCADE,
  CONSTRAINT fk_ev_driver  FOREIGN KEY (driver_person_id) REFERENCES people (id)   ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
