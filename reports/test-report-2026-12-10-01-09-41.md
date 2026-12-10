# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-10T01:09:41.637Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 71/71 tests passed in 45.355s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 3.8s |
| auth.test.js | 13 | 13 | 0 | 6.0s |
| docker.test.js | 9 | 9 | 0 | 2.3s |
| edge.test.js | 9 | 9 | 0 | 10.8s |
| http.test.js | 6 | 6 | 0 | 1.7s |
| integrations.test.js | 4 | 4 | 0 | 2.4s |
| stacks.test.js | 9 | 9 | 0 | 16.9s |
| unit.test.js | 12 | 12 | 0 | 1.5s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (1118 ms)
- [PASS] pending users become active after approval (171 ms)
- [PASS] non-admins cannot use administration endpoints (196 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (25 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (207 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (221 ms)
- [PASS] license keys and secrets are not stored in plain text (31 ms)
- [PASS] settings: landing page toggle and trial period for new users (158 ms)
- [PASS] admin actions are recorded in the activity log (5 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (391 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (262 ms)
- [PASS] a second user cannot become admin through registration (202 ms)
- [PASS] registration validation and duplicate usernames (31 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (295 ms)
- [PASS] login is rate limited per address and username (1228 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (5 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (110 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (591 ms)
- [PASS] changing the password signs out other sessions (821 ms)
- [PASS] onboarding tour completion is stored per user (186 ms)
- [PASS] registration can be closed by the administrator (23 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (249 ms)

## docker.test.js

- [PASS] own container ID is detected from the mount table, also with network_mode host (301 ms)
- [PASS] DockElement refuses to stop or remove its own container, by ID or by name (102 ms)
- [PASS] engine status and info are available to active users (16 ms)
- [PASS] containers can be listed, stopped, started and inspected (47 ms)
- [PASS] container logs are demultiplexed into plain text (11 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (40 ms)
- [PASS] images can be pulled as a background job and removed (25 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (28 ms)
- [PASS] networks and volumes can be created and removed (61 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (873 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (263 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (42 ms)
- [PASS] Docker resources are managed on the environment selected by the client (573 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (6100 ms)
- [PASS] a cloudflared connector can be started on the edge host (40 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (33 ms)
- [PASS] key rotation and offline agents are reported clearly (52 ms)
- [PASS] stacks created before environments existed keep working on the local environment (3 ms)

## http.test.js

- [PASS] security headers are sent on every response (86 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (37 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (62 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (135 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (155 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (135 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (305 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (58 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (83 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (125 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (7256 ms)
- [PASS] a failed deployment reports the error in status and log (1171 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (2491 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (1892 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (1082 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (9 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (137 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (384 ms)
- [PASS] compose projects deployed outside DockElement can be imported, managed and released (1065 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (418 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (3 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (2 ms)
- [PASS] license keys have the documented format and are unique (4 ms)
- [PASS] rate limiter blocks after the limit and resets (1 ms)
- [PASS] docker multiplexed log frames are demuxed (1 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (2 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (20 ms)
- [PASS] compose validation rejects invalid documents (2 ms)
- [PASS] path, git and hostname validators block injection and traversal (2 ms)
- [PASS] image references are split into name and tag (0 ms)
- [PASS] compose rebuilt from inspect data keeps host networking, shared network namespaces and health dependencies (33 ms)
