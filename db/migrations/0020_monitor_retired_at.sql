-- Retired monitors (D-056): a monitor with retired_at set is no longer checked, alerted or shown
-- publicly; its checks, incidents, alerts and roll-ups stay. NULL means the monitor is live.

ALTER TABLE monitors
  ADD COLUMN retired_at DATETIME(3) NULL AFTER latency_threshold_ms;
