-- Saldo de férias: dias por ano (por omissão 22 dias úteis, Código do Trabalho art.º 238.º)
ALTER TABLE people
  ADD COLUMN vacation_days DECIMAL(4,1) NULL AFTER weekly_hours;

-- Ajuste por ano: dias atribuídos e dias transitados do ano anterior
CREATE TABLE vacation_allowances (
  person_id   INT UNSIGNED NOT NULL,
  year        SMALLINT UNSIGNED NOT NULL,
  days        DECIMAL(4,1) NULL,
  carried     DECIMAL(4,1) NOT NULL DEFAULT 0,
  note        VARCHAR(300) NULL,
  updated_by  INT UNSIGNED NULL,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (person_id, year),
  CONSTRAINT fk_vac_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Meio dia de férias/folga
ALTER TABLE absences
  ADD COLUMN half_day TINYINT(1) NOT NULL DEFAULT 0 AFTER end_date;
