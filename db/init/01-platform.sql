-- =====================================================================
-- AVCREW — Base da PLATAFORMA (só Super Admin)
-- Cada empresa tem a sua própria base de dados (avcrew_emp_XXXX),
-- criada automaticamente pelo painel do Super Admin.
-- =====================================================================
SET NAMES utf8mb4;

CREATE TABLE platform_admins (
  id                    INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username              VARCHAR(64)  NOT NULL,
  email                 VARCHAR(190) NULL,
  full_name             VARCHAR(150) NOT NULL,
  password_hash         VARCHAR(255) NOT NULL,
  is_active             TINYINT(1)   NOT NULL DEFAULT 1,
  must_change_password  TINYINT(1)   NOT NULL DEFAULT 1,
  failed_attempts       SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until          DATETIME     NULL,
  last_login_at         DATETIME     NULL,
  last_login_ip         VARCHAR(45)  NULL,
  password_changed_at   DATETIME     NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pa_username (username),
  UNIQUE KEY uq_pa_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tenants (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug             VARCHAR(80)  NOT NULL,
  name             VARCHAR(150) NOT NULL,
  nif              VARCHAR(20)  NULL,
  contact_email    VARCHAR(190) NULL,
  status           ENUM('provisioning','active','suspended','deleted') NOT NULL DEFAULT 'provisioning',
  db_name          VARCHAR(64)  NOT NULL DEFAULT '',
  db_user          VARCHAR(32)  NOT NULL DEFAULT '',
  db_password_enc  VARCHAR(255) NULL,          -- cifrada com AES-256-GCM (DATA_ENCRYPTION_KEY)
  created_by       INT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  suspended_at     DATETIME     NULL,
  deleted_at       DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tenants_slug (slug),
  KEY ix_tenants_status (status),
  CONSTRAINT fk_tenants_created_by FOREIGN KEY (created_by) REFERENCES platform_admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
  session_id  VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  expires     INT UNSIGNED NOT NULL,
  data        MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin,
  PRIMARY KEY (session_id),
  KEY ix_sessions_expires (expires)
) ENGINE=InnoDB;

CREATE TABLE platform_audit (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  admin_id    INT UNSIGNED NULL,
  username    VARCHAR(64)  NULL,
  tenant_id   INT UNSIGNED NULL,
  action      VARCHAR(64)  NOT NULL,
  ip          VARCHAR(45)  NULL,
  user_agent  VARCHAR(255) NULL,
  details     JSON         NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_paudit_admin (admin_id),
  KEY ix_paudit_tenant (tenant_id),
  KEY ix_paudit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
