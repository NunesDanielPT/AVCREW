-- Dados base: pessoas, clientes (+ contactos), locais, viaturas

CREATE TABLE people (
  id                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
  type               ENUM('funcionario','freelancer','prestador') NOT NULL DEFAULT 'funcionario',
  first_name         VARCHAR(80)  NOT NULL,
  last_name          VARCHAR(80)  NOT NULL DEFAULT '',
  company_name       VARCHAR(150) NULL,
  employee_number    VARCHAR(20)  NULL,
  email              VARCHAR(190) NULL,
  phone              VARCHAR(25)  NULL,
  birth_date         DATE         NULL,
  address            VARCHAR(255) NULL,
  postal_code        VARCHAR(12)  NULL,
  city               VARCHAR(80)  NULL,
  country            VARCHAR(60)  NULL,
  nif_enc            VARCHAR(255) NULL,   -- cifrado (AES-256-GCM)
  iban_enc           VARCHAR(255) NULL,   -- cifrado (AES-256-GCM)
  emergency_contact  VARCHAR(150) NULL,
  emergency_phone    VARCHAR(25)  NULL,
  notes              TEXT         NULL,
  is_active          TINYINT(1)   NOT NULL DEFAULT 1,
  user_id            INT UNSIGNED NULL,
  created_by         INT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_people_user (user_id),
  KEY ix_people_type (type),
  KEY ix_people_name (last_name, first_name),
  CONSTRAINT fk_people_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE person_departments (
  person_id      INT UNSIGNED NOT NULL,
  department_id  SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (person_id, department_id),
  CONSTRAINT fk_pd_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE,
  CONSTRAINT fk_pd_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE clients (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind         ENUM('empresa','particular') NOT NULL DEFAULT 'empresa',
  name         VARCHAR(150) NOT NULL,
  nif          VARCHAR(20)  NULL,
  email        VARCHAR(190) NULL,
  phone        VARCHAR(25)  NULL,
  website      VARCHAR(190) NULL,
  address      VARCHAR(255) NULL,
  postal_code  VARCHAR(12)  NULL,
  city         VARCHAR(80)  NULL,
  country      VARCHAR(60)  NULL,
  notes        TEXT         NULL,
  is_active    TINYINT(1)   NOT NULL DEFAULT 1,
  created_by   INT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_clients_name (name),
  KEY ix_clients_nif (nif)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE client_contacts (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id   INT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  role        VARCHAR(80)  NULL,
  email       VARCHAR(190) NULL,
  phone       VARCHAR(25)  NULL,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_cc_client (client_id),
  CONSTRAINT fk_cc_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE locations (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name           VARCHAR(150) NOT NULL,
  client_id      INT UNSIGNED NULL,
  address        VARCHAR(255) NULL,
  postal_code    VARCHAR(12)  NULL,
  city           VARCHAR(80)  NULL,
  country        VARCHAR(60)  NULL,
  contact_name   VARCHAR(150) NULL,
  contact_phone  VARCHAR(25)  NULL,
  access_info    TEXT         NULL,
  notes          TEXT         NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_by     INT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_locations_name (name),
  CONSTRAINT fk_locations_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE vehicles (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name              VARCHAR(80)  NOT NULL,
  plate             VARCHAR(15)  NULL,
  kind              ENUM('ligeiro','carrinha','camiao','reboque','outro') NOT NULL DEFAULT 'carrinha',
  brand_model       VARCHAR(100) NULL,
  seats             TINYINT UNSIGNED NULL,
  payload_kg        INT UNSIGNED NULL,
  license_required  VARCHAR(10)  NULL,
  inspection_due    DATE         NULL,
  insurance_due     DATE         NULL,
  notes             TEXT         NULL,
  is_active         TINYINT(1)   NOT NULL DEFAULT 1,
  created_by        INT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_vehicles_plate (plate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
