-- Fase 2: ficheiros, ausências, tarefas, certificados, equipamento, instruções de serviço

-- Ficheiros (guardados em disco; aqui só os metadados)
CREATE TABLE files (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid           CHAR(36)     NOT NULL,
  scope          ENUM('event','record','instruction') NOT NULL,
  scope_id       INT UNSIGNED NULL,
  title          VARCHAR(200) NULL,
  category       VARCHAR(40)  NULL,
  department_id  SMALLINT UNSIGNED NULL,
  visibility     ENUM('equipa','responsaveis') NOT NULL DEFAULT 'equipa',
  original_name  VARCHAR(255) NOT NULL,
  ext            VARCHAR(10)  NOT NULL,
  mime           VARCHAR(100) NOT NULL,
  size           INT UNSIGNED NOT NULL,
  uploaded_by    INT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_files_uuid (uuid),
  KEY ix_files_scope (scope, scope_id),
  CONSTRAINT fk_files_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Férias e ausências
CREATE TABLE absences (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id      INT UNSIGNED NOT NULL,
  kind           ENUM('ferias','folga','baixa','formacao','indisponivel','outro') NOT NULL DEFAULT 'ferias',
  start_date     DATE NOT NULL,
  end_date       DATE NOT NULL,
  status         ENUM('pedido','aprovado','rejeitado','cancelado') NOT NULL DEFAULT 'pedido',
  note           VARCHAR(500) NULL,
  decision_note  VARCHAR(500) NULL,
  decided_by     INT UNSIGNED NULL,
  decided_at     DATETIME NULL,
  created_by     INT UNSIGNED NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_abs_person (person_id, start_date, end_date),
  KEY ix_abs_dates (start_date, end_date, status),
  CONSTRAINT fk_abs_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tarefas
CREATE TABLE tasks (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  title          VARCHAR(200) NOT NULL,
  description    TEXT NULL,
  status         ENUM('aberta','em_curso','concluida') NOT NULL DEFAULT 'aberta',
  priority       ENUM('baixa','normal','alta') NOT NULL DEFAULT 'normal',
  due_date       DATE NULL,
  assignee_id    INT UNSIGNED NULL,
  event_id       INT UNSIGNED NULL,
  created_by     INT UNSIGNED NULL,
  completed_at   DATETIME NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_tasks_assignee (assignee_id, status),
  KEY ix_tasks_event (event_id),
  CONSTRAINT fk_tasks_assignee FOREIGN KEY (assignee_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_tasks_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Certificados e formações (por pessoa)
CREATE TABLE certificates (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id   INT UNSIGNED NOT NULL,
  kind        ENUM('certificado','formacao','carta','medicina','outro') NOT NULL DEFAULT 'certificado',
  name        VARCHAR(150) NOT NULL,
  issuer      VARCHAR(150) NULL,
  issued_at   DATE NULL,
  expires_at  DATE NULL,
  file_id     INT UNSIGNED NULL,
  notes       TEXT NULL,
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_by  INT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_cert_person (person_id),
  KEY ix_cert_expires (expires_at),
  CONSTRAINT fk_cert_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE,
  CONSTRAINT fk_cert_file FOREIGN KEY (file_id) REFERENCES files (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Equipamento atribuído a pessoas (rádios, EPI, portáteis…)
CREATE TABLE equipment (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name         VARCHAR(150) NOT NULL,
  category     VARCHAR(60)  NULL,
  serial       VARCHAR(80)  NULL,
  status       ENUM('disponivel','atribuido','reparacao','abatido') NOT NULL DEFAULT 'disponivel',
  person_id    INT UNSIGNED NULL,
  assigned_at  DATE NULL,
  notes        TEXT NULL,
  is_active    TINYINT(1) NOT NULL DEFAULT 1,
  created_by   INT UNSIGNED NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_equip_person (person_id),
  CONSTRAINT fk_equip_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Instruções de serviço (ler e confirmar)
CREATE TABLE instructions (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  title          VARCHAR(200) NOT NULL,
  body           TEXT NULL,
  department_id  SMALLINT UNSIGNED NULL,
  is_active      TINYINT(1) NOT NULL DEFAULT 1,
  created_by     INT UNSIGNED NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_instr_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE instruction_acks (
  instruction_id  INT UNSIGNED NOT NULL,
  user_id         INT UNSIGNED NOT NULL,
  acked_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (instruction_id, user_id),
  CONSTRAINT fk_ack_instr FOREIGN KEY (instruction_id) REFERENCES instructions (id) ON DELETE CASCADE,
  CONSTRAINT fk_ack_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
