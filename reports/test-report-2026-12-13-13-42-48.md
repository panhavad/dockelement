# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-13T13:42:48.106Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 77/77 tests passed in 208.591s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 12.8s |
| auth.test.js | 13 | 13 | 0 | 16.0s |
| docker.test.js | 9 | 9 | 0 | 5.7s |
| edge.test.js | 9 | 9 | 0 | 27.4s |
| http.test.js | 6 | 6 | 0 | 6.9s |
| integrations.test.js | 5 | 5 | 0 | 13.0s |
| migrate.test.js | 5 | 5 | 0 | 87.1s |
| stacks.test.js | 9 | 9 | 0 | 36.9s |
| unit.test.js | 12 | 12 | 0 | 2.7s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (2999 ms)
- [PASS] pending users become active after approval (459 ms)
- [PASS] non-admins cannot use administration endpoints (818 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (169 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (510 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (609 ms)
- [PASS] license keys and secrets are not stored in plain text (95 ms)
- [PASS] settings: landing page toggle and trial period for new users (420 ms)
- [PASS] admin actions are recorded in the activity log (13 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (895 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (533 ms)
- [PASS] a second user cannot become admin through registration (331 ms)
- [PASS] registration validation and duplicate usernames (53 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (708 ms)
- [PASS] login is rate limited per address and username (3652 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (24 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (495 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (1566 ms)
- [PASS] changing the password signs out other sessions (1971 ms)
- [PASS] onboarding tour completion is stored per user (430 ms)
- [PASS] registration can be closed by the administrator (49 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (569 ms)

## docker.test.js

- [PASS] own container ID is detected from the mount table, also with network_mode host (543 ms)
- [PASS] DockElement refuses to stop or remove its own container, by ID or by name (241 ms)
- [PASS] engine status and info are available to active users (53 ms)
- [PASS] containers can be listed, stopped, started and inspected (144 ms)
- [PASS] container logs are demultiplexed into plain text (39 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (102 ms)
- [PASS] images can be pulled as a background job and removed (138 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (140 ms)
- [PASS] networks and volumes can be created and removed (215 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (2059 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (515 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (119 ms)
- [PASS] Docker resources are managed on the environment selected by the client (925 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (18935 ms)
- [PASS] a cloudflared connector can be started on the edge host (133 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (235 ms)
- [PASS] key rotation and offline agents are reported clearly (448 ms)
- [PASS] stacks created before environments existed keep working on the local environment (16 ms)

## http.test.js

- [PASS] security headers are sent on every response (506 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (177 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (235 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (497 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (411 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (332 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (1076 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (229 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (293 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (315 ms)
- [PASS] Cloudflare: missing token permissions are detected, explained on deploy and fixed by replacing the token in place (6453 ms)

## migrate.test.js

- [PASS] each environment gets its own Cloudflare tunnel; new stacks default to it (2099 ms)
- [PASS] a stack moves to another environment with all data verified and its tunnel route switched (30240 ms)
- [PASS] a failed or corrupted copy rolls back and leaves the stack running on the source (30911 ms)
- [PASS] without a tunnel assigned to the target the user must pick one, and can remember it (10380 ms)
- [PASS] stacks without a tunnel move too, and busy or duplicate targets are refused (9440 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (9382 ms)
- [PASS] a failed deployment reports the error in status and log (2988 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (7473 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (5836 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (3291 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (38 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (406 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (1437 ms)
- [PASS] compose projects deployed outside DockElement can be imported, managed and released (2840 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (753 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (4 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (3 ms)
- [PASS] license keys have the documented format and are unique (7 ms)
- [PASS] rate limiter blocks after the limit and resets (1 ms)
- [PASS] docker multiplexed log frames are demuxed (1 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (3 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (32 ms)
- [PASS] compose validation rejects invalid documents (6 ms)
- [PASS] path, git and hostname validators block injection and traversal (4 ms)
- [PASS] image references are split into name and tag (1 ms)
- [PASS] compose rebuilt from inspect data keeps host networking, shared network namespaces and health dependencies (74 ms)
