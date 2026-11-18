-- Notificações no telemóvel (Web Push): uma linha por dispositivo/browser de cada utilizador
CREATE TABLE push_subscriptions (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NOT NULL,
  endpoint_hash CHAR(64) NOT NULL,
  endpoint      VARCHAR(1000) NOT NULL,
  p256dh        VARCHAR(200) NOT NULL,
  auth          VARCHAR(64) NOT NULL,
  device        VARCHAR(120) NULL,
  fail_count    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_ok_at    DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_push_endpoint (endpoint_hash),
  KEY ix_push_user (user_id),
  CONSTRAINT fk_push_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
