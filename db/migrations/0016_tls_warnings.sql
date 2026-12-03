-- TLS expiry warnings (D-010, D-050). Times come from the Clock (PATTERN-004).
-- One row per warning to one contact. A certificate is known by its expiry date, so a renewed
-- certificate (a new date) is warned about again. (monitor, expiry, threshold, contact) is
-- unique, so a re-run, a restart or a second process sends nothing twice. sending_at claims a
-- send, sent_at is set once it went out, next_try_at holds a retry back, last_error keeps no address.

CREATE TABLE tls_warnings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  monitor_id BIGINT UNSIGNED NOT NULL,
  tls_expires_at DATETIME(3) NOT NULL,
  threshold_days TINYINT UNSIGNED NOT NULL,
  contact_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  sending_at DATETIME(3) NULL,
  sent_at DATETIME(3) NULL,
  next_try_at DATETIME(3) NULL,
  last_error VARCHAR(1024) NULL,
  UNIQUE KEY uq_tls_warnings (monitor_id, tls_expires_at, threshold_days, contact_id),
  KEY idx_tls_warnings_contact (contact_id),
  CONSTRAINT chk_tls_warnings_threshold CHECK (threshold_days IN (30, 7)),
  CONSTRAINT fk_tls_warnings_monitor FOREIGN KEY (monitor_id) REFERENCES monitors (id) ON DELETE CASCADE,
  CONSTRAINT fk_tls_warnings_contact FOREIGN KEY (contact_id) REFERENCES alert_contacts (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;
