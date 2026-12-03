# Admin questions

## Q-008 · How do users sign in to the admin interface?
- **Status:** answered 2026-11-26
- **Blocks:** Credential columns on `users` and the admin login.
- **Who answers:** user
- **Answer:** Email and password, as drawn on DS-p26-login: wrong credentials get one message that does not say which field was wrong. Passwords are bcrypt hashes, accounts come from `npm run user:create`, sessions live in MySQL for 8 h idle and 7 days at most. Password reset is not part of it.
- **Recorded as:** D-034, D-035, D-036

## Q-019 · Where and how does the admin panel show worker_fault episodes?
- **Status:** open
- **Blocks:** Surfacing `worker_faults` (D-015) to operators; there is no admin panel yet.
- **Who answers:** user

## Q-025 · May an org admin schedule a one-off window or a rule that starts in the past?
- **Status:** open
- **Blocks:** A check on the start of a new window or rule; today the page accepts any start (D-051), so a window placed over a past outage leaves it out of uptime and of a report not yet made.
- **Who answers:** user

## Q-026 · Do Delete and End rule on the maintenance page ask for confirmation first?
- **Status:** open
- **Blocks:** A confirmation page for the two actions; DESIGN.md asks destructive actions to confirm or offer undo, while the approved mock of DS-p26-admin-maintenance posts them at once (as built).
- **Who answers:** user
