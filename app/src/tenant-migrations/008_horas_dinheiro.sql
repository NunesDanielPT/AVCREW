-- Fase 3: valores por pessoa, faturação, registo de horas e despesas

ALTER TABLE people
  ADD COLUMN rate_type     ENUM('hora','dia') NOT NULL DEFAULT 'hora' AFTER iban_enc,
  ADD COLUMN hourly_rate   DECIMAL(8,2) NULL AFTER rate_type,
  ADD COLUMN daily_rate    DECIMAL(8,2) NULL AFTER hourly_rate,
  ADD COLUMN km_rate       DECIMAL(6,3) NULL AFTER daily_rate,
  ADD COLUMN weekly_hours  DECIMAL(5,2) NULL AFTER km_rate;

-- Documento de faturação de um freelancer/prestador para um período
CREATE TABLE invoices (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code             VARCHAR(20)  NOT NULL,
  person_id        INT UNSIGNED NOT NULL,
  period_from      DATE NOT NULL,
  period_to        DATE NOT NULL,
  hours            DECIMAL(8,2) NOT NULL DEFAULT 0,
  days             DECIMAL(6,1) NOT NULL DEFAULT 0,
  amount_work      DECIMAL(10,2) NOT NULL DEFAULT 0,
  amount_expenses  DECIMAL(10,2) NOT NULL DEFAULT 0,
  total            DECIMAL(10,2) NOT NULL DEFAULT 0,
  status           ENUM('rascunho','emitida','paga','anulada') NOT NULL DEFAULT 'rascunho',
  external_number  VARCHAR(60)  NULL,
  file_id          INT UNSIGNED NULL,
  notes            TEXT NULL,
  paid_at          DATE NULL,
  created_by       INT UNSIGNED NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_invoices_code (code),
  KEY ix_inv_person (person_id),
  CONSTRAINT fk_inv_person FOREIGN KEY (person_id) REFERENCES people (id),
  CONSTRAINT fk_inv_file FOREIGN KEY (file_id) REFERENCES files (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Registo de horas (ponto, por serviço ou manual)
CREATE TABLE time_entries (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id       INT UNSIGNED NOT NULL,
  kind            ENUM('ponto','servico','manual') NOT NULL DEFAULT 'manual',
  assignment_id   INT UNSIGNED NULL,
  event_id        INT UNSIGNED NULL,
  start_at        DATETIME NOT NULL,
  end_at          DATETIME NULL,
  break_minutes   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  note            VARCHAR(500) NULL,
  status          ENUM('registado','aprovado','rejeitado') NOT NULL DEFAULT 'registado',
  decision_note   VARCHAR(500) NULL,
  decided_by      INT UNSIGNED NULL,
  decided_at      DATETIME NULL,
  invoice_id      INT UNSIGNED NULL,
  created_by      INT UNSIGNED NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_te_person (person_id, start_at),
  KEY ix_te_status (status),
  KEY ix_te_assignment (assignment_id),
  KEY ix_te_event (event_id),
  CONSTRAINT fk_te_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE,
  CONSTRAINT fk_te_assignment FOREIGN KEY (assignment_id) REFERENCES assignments (id) ON DELETE SET NULL,
  CONSTRAINT fk_te_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE SET NULL,
  CONSTRAINT fk_te_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Despesas (com recibo)
CREATE TABLE expenses (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id      INT UNSIGNED NOT NULL,
  event_id       INT UNSIGNED NULL,
  spent_on       DATE NOT NULL,
  category       ENUM('combustivel','portagens','km','refeicao','alojamento','transporte','estacionamento','material','outro') NOT NULL DEFAULT 'outro',
  description    VARCHAR(300) NULL,
  km             DECIMAL(8,1) NULL,
  amount         DECIMAL(10,2) NOT NULL,
  file_id        INT UNSIGNED NULL,
  status         ENUM('pendente','aprovada','rejeitada','paga') NOT NULL DEFAULT 'pendente',
  decision_note  VARCHAR(500) NULL,
  decided_by     INT UNSIGNED NULL,
  decided_at     DATETIME NULL,
  invoice_id     INT UNSIGNED NULL,
  created_by     INT UNSIGNED NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_exp_person (person_id, spent_on),
  KEY ix_exp_status (status),
  KEY ix_exp_event (event_id),
  CONSTRAINT fk_exp_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE,
  CONSTRAINT fk_exp_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE SET NULL,
  CONSTRAINT fk_exp_file FOREIGN KEY (file_id) REFERENCES files (id) ON DELETE SET NULL,
  CONSTRAINT fk_exp_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ficheiros podem também ser recibos de despesas e faturas
ALTER TABLE files MODIFY scope ENUM('event','record','instruction','expense','invoice') NOT NULL;
