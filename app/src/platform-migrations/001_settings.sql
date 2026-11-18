-- Definições da plataforma (SMTP, retenção de registos…) — geridas pelo Super Admin
CREATE TABLE IF NOT EXISTS platform_settings (
  k           VARCHAR(64) NOT NULL,
  v           MEDIUMTEXT  NULL,
  updated_by  INT UNSIGNED NULL,
  updated_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

GRANT SELECT, INSERT, UPDATE, DELETE ON `{{DB}}`.platform_settings TO '{{APP_USER}}'@'%';
