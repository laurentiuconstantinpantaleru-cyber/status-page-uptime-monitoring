-- Roll-ups of raw checks (D-011, D-045): per monitor and UTC hour, and per monitor and UTC day,
-- of scheduled checks only (a confirmation repeats the other worker's failure, D-027).
-- A mean latency is latency_sum_ms / latency_count, so it can be summed again over any period
-- (Q-023). Hourly rows are kept 60 days, daily rows always; raw checks go after 7 days, and only
-- once their day is rolled.

CREATE TABLE check_rollups_hourly (
  monitor_id BIGINT UNSIGNED NOT NULL,
  hour_start DATETIME NOT NULL,
  checks INT UNSIGNED NOT NULL,
  failed INT UNSIGNED NOT NULL,
  -- Checks that got a response, so have a latency.
  latency_count INT UNSIGNED NOT NULL,
  latency_sum_ms BIGINT UNSIGNED NOT NULL,
  latency_max_ms INT UNSIGNED NULL,
  first_checked_at DATETIME(3) NOT NULL,
  PRIMARY KEY (monitor_id, hour_start),
  -- Removing hourly rows older than 60 days.
  KEY idx_check_rollups_hourly_hour (hour_start),
  CONSTRAINT fk_check_rollups_hourly_monitor FOREIGN KEY (monitor_id) REFERENCES monitors (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE check_rollups_daily (
  monitor_id BIGINT UNSIGNED NOT NULL,
  day DATE NOT NULL,
  checks INT UNSIGNED NOT NULL,
  failed INT UNSIGNED NOT NULL,
  latency_count INT UNSIGNED NOT NULL,
  latency_sum_ms BIGINT UNSIGNED NOT NULL,
  latency_max_ms INT UNSIGNED NULL,
  first_checked_at DATETIME(3) NOT NULL,
  PRIMARY KEY (monitor_id, day),
  CONSTRAINT fk_check_rollups_daily_monitor FOREIGN KEY (monitor_id) REFERENCES monitors (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- How far the job got: hours before hourly_until and days before daily_until are rolled.
-- NULL until the first run, which starts at the UTC day of the first check. One row only.
CREATE TABLE rollup_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  hourly_until DATETIME NULL,
  daily_until DATETIME NULL,
  CONSTRAINT chk_rollup_state_single_row CHECK (id = 1)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

INSERT INTO rollup_state (id, hourly_until, daily_until) VALUES (1, NULL, NULL);
