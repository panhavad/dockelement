# DockElement security report

- Date: 2026-12-10T01:10:12.297Z
- Result: **PASS** (24/24 checks passed)

| Area | Check | Result | Detail |
| --- | --- | --- | --- |
| Dependencies | npm audit - production dependencies | PASS | critical 0, high 0, moderate 0, low 0 |
| Dependencies | npm audit - all dependencies (incl. build tools) | PASS | critical 0, high 0, moderate 0, low 0 |
| Static analysis | No eval / new Function | PASS | 52 files scanned |
| Static analysis | No shell execution (exec/execSync/shell:true) | PASS | 52 files scanned |
| Static analysis | No raw HTML injection in the UI | PASS | 52 files scanned |
| Static analysis | No hard-coded credentials | PASS | 52 files scanned |
| Static analysis | No disabled TLS verification | PASS | 52 files scanned |
| Static analysis | Child processes use argument arrays (spawn) only | PASS | server\lib\proc.js |
| Deployment | docker-compose.yml exposes no host ports | PASS |  |
| Deployment | docker-compose.yml: tunnel_net is an external network | PASS |  |
| Deployment | docker-compose.yml: DockElement image is built locally (pull_policy: build) | PASS |  |
| Deployment | docker-compose.edge.yml exposes no host ports | PASS |  |
| Deployment | docker-compose.edge.yml: tunnel_net is an external network | PASS |  |
| Deployment | docker-compose.edge.yml: DockElement image is built locally (pull_policy: build) | PASS |  |
| Deployment | No auto-updater services or scripts | PASS |  |
| Deployment | Edge agent requires EDGE_KEY | PASS |  |
| Deployment | docker-compose.nas.yml uses the published GHCR image | PASS |  |
| Deployment | docker-compose.nas.yml: data path identical on host and in container | PASS |  |
| Deployment | docker-compose.nas.yml: client IP headers not trusted by default (port open on LAN) | PASS |  |
| Deployment | docker-compose.nas.yml: no ${VAR} substitution (UGOS project editor compatible) | PASS |  |
| Deployment | Healthchecks follow the configured PORT | PASS |  |
| Deployment | App listens on port 80 inside the container | PASS |  |
| Deployment | Production image installs runtime dependencies only | PASS |  |
| Security tests | Authentication, authorization, CSRF, rate limiting, 2FA, session, headers, cache, traversal, Docker allow-list, edge request signing | PASS | 58 passed, 0 failed |

## Built-in protections verified by the tests

- Passwords hashed with scrypt (random salt); constant-time comparison; generic login errors.
- Login, registration and license redemption are rate limited per client address.
- Sessions: random 256-bit tokens stored as SHA-256 hashes, `HttpOnly` + `SameSite=Lax` cookies, `Secure` behind HTTPS proxies, revoked on password change/reset.
- CSRF: every state-changing API call requires the `X-Requested-With: DockElement` header and a JSON body.
- TOTP 2FA (RFC 6238) with replay protection and single-use recovery codes; optional enforcement for all users.
- GitHub/Cloudflare tokens, the Google client secret, stack environment variables and license keys are encrypted with AES-256-GCM at rest.
- Docker Engine access goes through an allow-list proxy (no exec, no raw container create, no swarm, no image create outside the pull job).
- Git URLs, branches, repository names, compose paths and hostnames are validated to stop command, argument and path injection.
- Strict Content-Security-Policy, X-Frame-Options DENY, nosniff, Referrer-Policy and Permissions-Policy headers.
- Pending, expired and 2FA-required accounts can sign in but every feature endpoint returns 403.
- Edge agents only accept requests signed with HMAC-SHA256 over timestamp, method, path and body hash using a per-environment key (5 minute window); invalid signatures are rate limited. Git tokens and stack variables inside edge jobs are additionally AES-GCM encrypted. Agents enforce their own Docker allow-list.

## Operational notes

- Any approved user can deploy arbitrary compose files, which is equivalent to root on the Docker host (same model as Portainer). Approve users carefully.
- Set `APP_SECRET` to keep encrypted data portable; otherwise a random key is stored in the data directory (`secret.key`). Back it up together with `db.json`.