-- Faturas/recibos verdes enviados pelos próprios freelancers e prestadores (podem referir-se a vários eventos)
CREATE TABLE freelancer_invoices (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id     INT UNSIGNED NOT NULL,
  number        VARCHAR(60)  NOT NULL,
  issue_date    DATE NOT NULL,
  amount        DECIMAL(10,2) NOT NULL,
  notes         VARCHAR(500) NULL,
  file_id       INT UNSIGNED NULL,
  status        ENUM('em_analise','paga','recusada') NOT NULL DEFAULT 'em_analise',
  status_note   VARCHAR(500) NULL,
  paid_at       DATE NULL,
  decided_by    INT UNSIGNED NULL,
  decided_at    DATETIME NULL,
  created_by    INT UNSIGNED NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_fi_person (person_id, issue_date),
  KEY ix_fi_status (status),
  CONSTRAINT fk_fi_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE,
  CONSTRAINT fk_fi_file FOREIGN KEY (file_id) REFERENCES files (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE freelancer_invoice_events (
  invoice_id  INT UNSIGNED NOT NULL,
  event_id    INT UNSIGNED NOT NULL,
  PRIMARY KEY (invoice_id, event_id),
  KEY ix_fie_event (event_id),
  CONSTRAINT fk_fie_invoice FOREIGN KEY (invoice_id) REFERENCES freelancer_invoices (id) ON DELETE CASCADE,
  CONSTRAINT fk_fie_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
