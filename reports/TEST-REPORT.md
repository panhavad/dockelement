# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-13T14:50:35.671Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 79/79 tests passed in 48.08s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 1.6s |
| auth.test.js | 13 | 13 | 0 | 3.0s |
| docker.test.js | 9 | 9 | 0 | 1.9s |
| edge.test.js | 10 | 10 | 0 | 5.5s |
| http.test.js | 6 | 6 | 0 | 1.3s |
| integrations.test.js | 5 | 5 | 0 | 2.7s |
| migrate.test.js | 5 | 5 | 0 | 19.7s |
| stacks.test.js | 9 | 9 | 0 | 11.3s |
| unit.test.js | 13 | 13 | 0 | 1.1s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (494 ms)
- [PASS] pending users become active after approval (70 ms)
- [PASS] non-admins cannot use administration endpoints (72 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (7 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (78 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (90 ms)
- [PASS] license keys and secrets are not stored in plain text (11 ms)
- [PASS] settings: landing page toggle and trial period for new users (73 ms)
- [PASS] admin actions are recorded in the activity log (2 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (128 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (89 ms)
- [PASS] a second user cannot become admin through registration (69 ms)
- [PASS] registration validation and duplicate usernames (5 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (128 ms)
- [PASS] login is rate limited per address and username (653 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (3 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (67 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (274 ms)
- [PASS] changing the password signs out other sessions (427 ms)
- [PASS] onboarding tour completion is stored per user (171 ms)
- [PASS] registration can be closed by the administrator (31 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (203 ms)

## docker.test.js

- [PASS] own container ID is detected from the mount table, also with network_mode host (195 ms)
- [PASS] DockElement refuses to stop or remove its own container, by ID or by name (72 ms)
- [PASS] engine status and info are available to active users (10 ms)
- [PASS] containers can be listed, stopped, started and inspected (40 ms)
- [PASS] container logs are demultiplexed into plain text (14 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (23 ms)
- [PASS] images can be pulled as a background job and removed (23 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (15 ms)
- [PASS] networks and volumes can be created and removed (29 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (383 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (64 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (21 ms)
- [PASS] Docker resources are managed on the environment selected by the client (288 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (3555 ms)
- [PASS] a cloudflared connector can be started on the edge host (72 ms)
- [PASS] Tunnels, connectors and GitHub data are system-wide: identical from every environment, from Cloudflare (86 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (35 ms)
- [PASS] key rotation and offline agents are reported clearly (42 ms)
- [PASS] stacks created before environments existed keep working on the local environment (3 ms)

## http.test.js

- [PASS] security headers are sent on every response (84 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (32 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (45 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (138 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (161 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (120 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (198 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (56 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (46 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (106 ms)
- [PASS] Cloudflare: missing token permissions are detected, explained on deploy and fixed by replacing the token in place (1350 ms)

## migrate.test.js

- [PASS] each environment gets its own Cloudflare tunnel; new stacks default to it (319 ms)
- [PASS] a stack moves to another environment with all data verified and its tunnel route switched (6953 ms)
- [PASS] a failed or corrupted copy rolls back and leaves the stack running on the source (6619 ms)
- [PASS] without a tunnel assigned to the target the user must pick one, and can remember it (2583 ms)
- [PASS] stacks without a tunnel move too, and busy or duplicate targets are refused (2515 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (2814 ms)
- [PASS] a failed deployment reports the error in status and log (858 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (2006 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (1768 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (1065 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (9 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (153 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (536 ms)
- [PASS] compose projects deployed outside DockElement can be imported, managed and released (1384 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (285 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (2 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (1 ms)
- [PASS] license keys have the documented format and are unique (2 ms)
- [PASS] rate limiter blocks after the limit and resets (0 ms)
- [PASS] docker multiplexed log frames are demuxed (0 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (1 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (13 ms)
- [PASS] compose validation rejects invalid documents (2 ms)
- [PASS] path, git and hostname validators block injection and traversal (1 ms)
- [PASS] image references are split into name and tag (0 ms)
- [PASS] compose rebuilt from inspect data keeps host networking, shared network namespaces and health dependencies (27 ms)
- [PASS] Cloudflare tunnel connections are grouped per connector (1 ms)
