-- Tables behind sign-in security. The app creates them by itself when it starts.
-- Run this file by hand only if the app's database user may not create tables.
-- No existing table is changed. Times are Unix milliseconds.

CREATE TABLE IF NOT EXISTS admin_security (
  admin_id       BIGINT       NOT NULL PRIMARY KEY,
  totp_secret    VARCHAR(255) NULL,
  totp_pending   VARCHAR(255) NULL,
  totp_last_step BIGINT       NOT NULL DEFAULT 0,
  fails          INT          NOT NULL DEFAULT 0,
  locked_until   BIGINT       NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_recovery_codes (
  admin_id  BIGINT   NOT NULL,
  code_hash CHAR(64) NOT NULL,
  used_at   BIGINT   NULL,
  PRIMARY KEY (admin_id, code_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_sessions (
  id_hash     CHAR(64)    NOT NULL PRIMARY KEY,
  admin_id    BIGINT      NOT NULL,
  created_at  BIGINT      NOT NULL,
  last_seen   BIGINT      NOT NULL,
  expires_at  BIGINT      NOT NULL,
  mfa         TINYINT     NOT NULL DEFAULT 0,
  enrol_until BIGINT      NOT NULL DEFAULT 0,
  locked      TINYINT     NOT NULL DEFAULT 0,
  lock_fails  INT         NOT NULL DEFAULT 0,
  ip          VARCHAR(45) NULL,
  INDEX idx_admin (admin_id),
  INDEX idx_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS member_security (
  member_id  BIGINT NOT NULL PRIMARY KEY,
  changed_at BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS security_codes (
  kind         VARCHAR(20) NOT NULL,
  subject_id   BIGINT      NOT NULL,
  code_hash    CHAR(64)    NULL,
  expires_at   BIGINT      NOT NULL DEFAULT 0,
  sent_at      BIGINT      NOT NULL DEFAULT 0,
  tries        INT         NOT NULL DEFAULT 0,
  window_start BIGINT      NOT NULL DEFAULT 0,
  window_sent  INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id         BIGINT       NOT NULL PRIMARY KEY,
  at         VARCHAR(30)  NOT NULL,
  actor      VARCHAR(120) NOT NULL,
  actor_role VARCHAR(50)  NULL,
  ip         VARCHAR(45)  NULL,
  action     VARCHAR(150) NOT NULL,
  target     VARCHAR(300) NULL,
  status     SMALLINT     NULL,
  detail     TEXT         NULL,
  prev_hash  CHAR(64)     NOT NULL,
  hash       CHAR(64)     NOT NULL,
  INDEX idx_at (at),
  INDEX idx_actor (actor)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
