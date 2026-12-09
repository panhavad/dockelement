# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-09T17:26:54.092Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 69/69 tests passed in 25.631s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 2.8s |
| auth.test.js | 13 | 13 | 0 | 3.0s |
| docker.test.js | 9 | 9 | 0 | 0.9s |
| edge.test.js | 9 | 9 | 0 | 4.7s |
| http.test.js | 6 | 6 | 0 | 1.0s |
| integrations.test.js | 4 | 4 | 0 | 0.9s |
| stacks.test.js | 8 | 8 | 0 | 11.6s |
| unit.test.js | 11 | 11 | 0 | 0.7s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (725 ms)
- [PASS] pending users become active after approval (105 ms)
- [PASS] non-admins cannot use administration endpoints (143 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (27 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (132 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (145 ms)
- [PASS] license keys and secrets are not stored in plain text (19 ms)
- [PASS] settings: landing page toggle and trial period for new users (102 ms)
- [PASS] admin actions are recorded in the activity log (2 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (183 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (122 ms)
- [PASS] a second user cannot become admin through registration (78 ms)
- [PASS] registration validation and duplicate usernames (7 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (158 ms)
- [PASS] login is rate limited per address and username (731 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (3 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (71 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (295 ms)
- [PASS] changing the password signs out other sessions (347 ms)
- [PASS] onboarding tour completion is stored per user (73 ms)
- [PASS] registration can be closed by the administrator (4 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (79 ms)

## docker.test.js

- [PASS] own container ID is detected from the mount table, also with network_mode host (107 ms)
- [PASS] DockElement refuses to stop or remove its own container, by ID or by name (37 ms)
- [PASS] engine status and info are available to active users (9 ms)
- [PASS] containers can be listed, stopped, started and inspected (19 ms)
- [PASS] container logs are demultiplexed into plain text (7 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (15 ms)
- [PASS] images can be pulled as a background job and removed (14 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (11 ms)
- [PASS] networks and volumes can be created and removed (18 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (297 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (51 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (14 ms)
- [PASS] Docker resources are managed on the environment selected by the client (201 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (3341 ms)
- [PASS] a cloudflared connector can be started on the edge host (17 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (19 ms)
- [PASS] key rotation and offline agents are reported clearly (36 ms)
- [PASS] stacks created before environments existed keep working on the local environment (2 ms)

## http.test.js

- [PASS] security headers are sent on every response (56 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (28 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (37 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (74 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (85 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (65 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (144 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (24 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (29 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (38 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (2311 ms)
- [PASS] a failed deployment reports the error in status and log (1805 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (3361 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (1917 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (1091 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (8 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (119 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (398 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (236 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (1 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (1 ms)
- [PASS] license keys have the documented format and are unique (2 ms)
- [PASS] rate limiter blocks after the limit and resets (0 ms)
- [PASS] docker multiplexed log frames are demuxed (0 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (1 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (9 ms)
- [PASS] compose validation rejects invalid documents (1 ms)
- [PASS] path, git and hostname validators block injection and traversal (1 ms)
- [PASS] image references are split into name and tag (0 ms)
