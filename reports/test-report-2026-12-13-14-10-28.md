# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-13T14:10:28.617Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 78/78 tests passed in 61.046s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 2.1s |
| auth.test.js | 13 | 13 | 0 | 2.8s |
| docker.test.js | 9 | 9 | 0 | 1.3s |
| edge.test.js | 10 | 10 | 0 | 5.8s |
| http.test.js | 6 | 6 | 0 | 1.6s |
| integrations.test.js | 5 | 5 | 0 | 2.3s |
| migrate.test.js | 5 | 5 | 0 | 27.5s |
| stacks.test.js | 9 | 9 | 0 | 15.1s |
| unit.test.js | 12 | 12 | 0 | 2.6s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (535 ms)
- [PASS] pending users become active after approval (75 ms)
- [PASS] non-admins cannot use administration endpoints (74 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (8 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (83 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (92 ms)
- [PASS] license keys and secrets are not stored in plain text (15 ms)
- [PASS] settings: landing page toggle and trial period for new users (79 ms)
- [PASS] admin actions are recorded in the activity log (2 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (125 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (84 ms)
- [PASS] a second user cannot become admin through registration (85 ms)
- [PASS] registration validation and duplicate usernames (8 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (144 ms)
- [PASS] login is rate limited per address and username (708 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (3 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (65 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (282 ms)
- [PASS] changing the password signs out other sessions (355 ms)
- [PASS] onboarding tour completion is stored per user (70 ms)
- [PASS] registration can be closed by the administrator (7 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (87 ms)

## docker.test.js

- [PASS] own container ID is detected from the mount table, also with network_mode host (160 ms)
- [PASS] DockElement refuses to stop or remove its own container, by ID or by name (64 ms)
- [PASS] engine status and info are available to active users (10 ms)
- [PASS] containers can be listed, stopped, started and inspected (35 ms)
- [PASS] container logs are demultiplexed into plain text (18 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (27 ms)
- [PASS] images can be pulled as a background job and removed (18 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (25 ms)
- [PASS] networks and volumes can be created and removed (26 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (399 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (96 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (22 ms)
- [PASS] Docker resources are managed on the environment selected by the client (279 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (3757 ms)
- [PASS] a cloudflared connector can be started on the edge host (58 ms)
- [PASS] GitHub and Cloudflare data and tunnel connectors are the same from every environment (49 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (74 ms)
- [PASS] key rotation and offline agents are reported clearly (94 ms)
- [PASS] stacks created before environments existed keep working on the local environment (5 ms)

## http.test.js

- [PASS] security headers are sent on every response (84 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (36 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (46 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (89 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (101 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (75 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (176 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (48 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (58 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (49 ms)
- [PASS] Cloudflare: missing token permissions are detected, explained on deploy and fixed by replacing the token in place (1161 ms)

## migrate.test.js

- [PASS] each environment gets its own Cloudflare tunnel; new stacks default to it (538 ms)
- [PASS] a stack moves to another environment with all data verified and its tunnel route switched (10555 ms)
- [PASS] a failed or corrupted copy rolls back and leaves the stack running on the source (7984 ms)
- [PASS] without a tunnel assigned to the target the user must pick one, and can remember it (3651 ms)
- [PASS] stacks without a tunnel move too, and busy or duplicate targets are refused (3894 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (4045 ms)
- [PASS] a failed deployment reports the error in status and log (1231 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (2212 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (2793 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (1794 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (14 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (182 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (596 ms)
- [PASS] compose projects deployed outside DockElement can be imported, managed and released (1351 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (635 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (4 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (3 ms)
- [PASS] license keys have the documented format and are unique (7 ms)
- [PASS] rate limiter blocks after the limit and resets (1 ms)
- [PASS] docker multiplexed log frames are demuxed (1 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (3 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (32 ms)
- [PASS] compose validation rejects invalid documents (4 ms)
- [PASS] path, git and hostname validators block injection and traversal (7 ms)
- [PASS] image references are split into name and tag (1 ms)
- [PASS] compose rebuilt from inspect data keeps host networking, shared network namespaces and health dependencies (83 ms)
