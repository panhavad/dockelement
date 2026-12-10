# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-10T00:50:51.849Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 69/69 tests passed in 43.736s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 5.0s |
| auth.test.js | 13 | 13 | 0 | 4.0s |
| docker.test.js | 9 | 9 | 0 | 1.1s |
| edge.test.js | 9 | 9 | 0 | 10.6s |
| http.test.js | 6 | 6 | 0 | 3.1s |
| integrations.test.js | 4 | 4 | 0 | 4.1s |
| stacks.test.js | 8 | 8 | 0 | 15.0s |
| unit.test.js | 11 | 11 | 0 | 0.8s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (1412 ms)
- [PASS] pending users become active after approval (247 ms)
- [PASS] non-admins cannot use administration endpoints (222 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (29 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (333 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (336 ms)
- [PASS] license keys and secrets are not stored in plain text (28 ms)
- [PASS] settings: landing page toggle and trial period for new users (188 ms)
- [PASS] admin actions are recorded in the activity log (26 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (191 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (157 ms)
- [PASS] a second user cannot become admin through registration (92 ms)
- [PASS] registration validation and duplicate usernames (9 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (197 ms)
- [PASS] login is rate limited per address and username (900 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (4 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (87 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (335 ms)
- [PASS] changing the password signs out other sessions (411 ms)
- [PASS] onboarding tour completion is stored per user (83 ms)
- [PASS] registration can be closed by the administrator (6 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (103 ms)

## docker.test.js

- [PASS] own container ID is detected from the mount table, also with network_mode host (130 ms)
- [PASS] DockElement refuses to stop or remove its own container, by ID or by name (51 ms)
- [PASS] engine status and info are available to active users (7 ms)
- [PASS] containers can be listed, stopped, started and inspected (21 ms)
- [PASS] container logs are demultiplexed into plain text (9 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (15 ms)
- [PASS] images can be pulled as a background job and removed (16 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (10 ms)
- [PASS] networks and volumes can be created and removed (21 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (294 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (52 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (15 ms)
- [PASS] Docker resources are managed on the environment selected by the client (192 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (8355 ms)
- [PASS] a cloudflared connector can be started on the edge host (168 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (136 ms)
- [PASS] key rotation and offline agents are reported clearly (420 ms)
- [PASS] stacks created before environments existed keep working on the local environment (9 ms)

## http.test.js

- [PASS] security headers are sent on every response (132 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (94 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (104 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (154 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (132 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (116 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (417 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (74 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (85 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (93 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (5319 ms)
- [PASS] a failed deployment reports the error in status and log (1755 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (2504 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (1784 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (1101 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (7 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (148 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (426 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (270 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (3 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (3 ms)
- [PASS] license keys have the documented format and are unique (2 ms)
- [PASS] rate limiter blocks after the limit and resets (0 ms)
- [PASS] docker multiplexed log frames are demuxed (0 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (1 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (10 ms)
- [PASS] compose validation rejects invalid documents (1 ms)
- [PASS] path, git and hostname validators block injection and traversal (1 ms)
- [PASS] image references are split into name and tag (0 ms)
