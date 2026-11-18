-- Viaturas: dados do seguro
ALTER TABLE vehicles
  ADD COLUMN insurer_name   VARCHAR(120) NULL AFTER license_required,
  ADD COLUMN policy_number  VARCHAR(60)  NULL AFTER insurer_name,
  ADD COLUMN insurer_phone  VARCHAR(25)  NULL AFTER policy_number,
  ADD COLUMN insurer_email  VARCHAR(190) NULL AFTER insurer_phone;

-- Capacidades das pessoas (ex.: "Editor de imagem" ★★★★☆)
CREATE TABLE person_skills (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id   INT UNSIGNED NOT NULL,
  skill       VARCHAR(80)  NOT NULL,
  rating      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_ps_person (person_id),
  KEY ix_ps_skill (skill),
  CONSTRAINT fk_ps_person FOREIGN KEY (person_id) REFERENCES people (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notificações por utilizador (ref_key evita duplicados do mesmo alerta)
CREATE TABLE notifications (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  kind        VARCHAR(40)  NOT NULL,
  ref_key     VARCHAR(160) NOT NULL,
  title       VARCHAR(200) NOT NULL,
  body        VARCHAR(500) NULL,
  link        VARCHAR(200) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at     DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_notif_user_ref (user_id, ref_key),
  KEY ix_notif_user_unread (user_id, read_at),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
