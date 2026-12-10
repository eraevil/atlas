# Security

Please do not open a public issue for security problems.

Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability) and include:

- affected version or commit
- reproduction steps
- impact
- any suggested fix

Atlas is a single-user, self-hosted app protected by an optional `ATLAS_PASSWORD` gate. The expert API uses per-expert Bearer keys. Do not expose the admin UI or `/api` directly to the public internet without TLS and an additional access layer.

Never include real API keys, private knowledge bases, or `data/` contents in a report.
