-- Preferências de cada utilizador (ex.: widgets do painel)
CREATE TABLE user_prefs (
  user_id     INT UNSIGNED NOT NULL,
  k           VARCHAR(40)  NOT NULL,
  v           TEXT         NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, k),
  CONSTRAINT fk_prefs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
