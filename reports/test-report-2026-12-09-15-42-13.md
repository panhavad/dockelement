# DockElement test report

- Version: **v0.1.0**
- Date: 2026-12-09T15:42:13.237Z
- Node.js: v26.13.0 on win32
- Result: **PASS** - 67/67 tests passed in 35.955s
- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)

| Suite | Tests | Passed | Failed | Duration |
| --- | ---: | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 | 2.7s |
| auth.test.js | 13 | 13 | 0 | 4.6s |
| docker.test.js | 7 | 7 | 0 | 1.4s |
| edge.test.js | 9 | 9 | 0 | 5.5s |
| http.test.js | 6 | 6 | 0 | 1.2s |
| integrations.test.js | 4 | 4 | 0 | 1.1s |
| stacks.test.js | 8 | 8 | 0 | 17.7s |
| unit.test.js | 11 | 11 | 0 | 1.7s |

## admin.test.js

- [PASS] admin can add, approve, edit, reset password for and remove users (722 ms)
- [PASS] pending users become active after approval (96 ms)
- [PASS] non-admins cannot use administration endpoints (102 ms)
- [PASS] the last administrator cannot be removed or demoted, and admins cannot remove themselves (10 ms)
- [PASS] expired users can sign in but every feature is disabled until renewed (155 ms)
- [PASS] license keys: generate with custom duration, redeem once, revoke (155 ms)
- [PASS] license keys and secrets are not stored in plain text (17 ms)
- [PASS] settings: landing page toggle and trial period for new users (106 ms)
- [PASS] admin actions are recorded in the activity log (4 ms)

## auth.test.js

- [PASS] the very first registered user becomes an approved administrator (186 ms)
- [PASS] later registrations are pending: they can sign in but cannot perform any action (134 ms)
- [PASS] a second user cannot become admin through registration (94 ms)
- [PASS] registration validation and duplicate usernames (10 ms)
- [PASS] login rejects bad credentials and unknown users with the same message (232 ms)
- [PASS] login is rate limited per address and username (1170 ms)
- [PASS] mutating requests without the anti-CSRF header are rejected (7 ms)
- [PASS] session cookie is HttpOnly + SameSite and logout invalidates it (120 ms)
- [PASS] two-factor authentication: setup, login challenge, replay protection and recovery codes (535 ms)
- [PASS] changing the password signs out other sessions (659 ms)
- [PASS] onboarding tour completion is stored per user (227 ms)
- [PASS] registration can be closed by the administrator (18 ms)
- [PASS] require2fa locks accounts without an authenticator until they enable it (175 ms)

## docker.test.js

- [PASS] engine status and info are available to active users (186 ms)
- [PASS] containers can be listed, stopped, started and inspected (50 ms)
- [PASS] container logs are demultiplexed into plain text (12 ms)
- [PASS] only allow-listed Docker endpoints can be reached through the proxy (22 ms)
- [PASS] images can be pulled as a background job and removed (20 ms)
- [PASS] quick-run creates and starts a container with ports, env and named volumes (19 ms)
- [PASS] networks and volumes can be created and removed (31 ms)

## edge.test.js

- [PASS] only administrators can add environments; the local environment is always listed (392 ms)
- [PASS] adding an edge environment returns a key and setup instructions; the agent connects (49 ms)
- [PASS] the edge agent rejects unsigned, forged and stale requests (13 ms)
- [PASS] Docker resources are managed on the environment selected by the client (189 ms)
- [PASS] stacks deploy on the edge host through the agent, including Git sources and tunnel publishing (3917 ms)
- [PASS] a cloudflared connector can be started on the edge host (33 ms)
- [PASS] Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent (23 ms)
- [PASS] key rotation and offline agents are reported clearly (32 ms)
- [PASS] stacks created before environments existed keep working on the local environment (2 ms)

## http.test.js

- [PASS] security headers are sent on every response (59 ms)
- [PASS] cache policy: index.html is never cached, hashed assets are immutable, API is no-store (31 ms)
- [PASS] API error handling: unknown routes, bad JSON, large bodies (41 ms)
- [PASS] unreachable Docker engine is reported, not crashed on (77 ms)
- [PASS] Google SSO: configurable from settings; state is verified; existing and new users sign in (111 ms)
- [PASS] cookies are marked Secure behind an HTTPS proxy (74 ms)

## integrations.test.js

- [PASS] GitHub accounts: token is verified, several accounts can be connected, tokens are never returned (152 ms)
- [PASS] GitHub browsing: repositories, branches, tree and file content (26 ms)
- [PASS] Cloudflare: connect, list tunnels and zones, create and delete tunnels (32 ms)
- [PASS] Cloudflare: manual public hostname routes and connector container (44 ms)

## stacks.test.js

- [PASS] editor stacks are validated, deployed with env vars and managed (4510 ms)
- [PASS] a failed deployment reports the error in status and log (2591 ms)
- [PASS] git stacks from GitHub publish through a Cloudflare tunnel with DNS (4084 ms)
- [PASS] polling redeploys automatically when a new commit is pushed (2362 ms)
- [PASS] webhook URL triggers a redeploy and unknown tokens are rejected (2272 ms)
- [PASS] git stack inputs reject traversal and credential-bearing URLs (31 ms)
- [PASS] users cannot use GitHub/Cloudflare connections that belong to someone else (333 ms)
- [PASS] deleting a published stack removes its containers, tunnel route and DNS record (717 ms)

## unit.test.js

- [PASS] passwords are salted scrypt hashes that verify correctly (641 ms)
- [PASS] TOTP matches the RFC 6238 SHA-1 test vector and blocks replays (2 ms)
- [PASS] secrets are sealed with AES-GCM and tampering is detected (3 ms)
- [PASS] license keys have the documented format and are unique (5 ms)
- [PASS] rate limiter blocks after the limit and resets (1 ms)
- [PASS] docker multiplexed log frames are demuxed (1 ms)
- [PASS] docker host strings are parsed for unix, npipe and tcp (2 ms)
- [PASS] tunnel override keeps the default network and adds the external tunnel network (25 ms)
- [PASS] compose validation rejects invalid documents (4 ms)
- [PASS] path, git and hostname validators block injection and traversal (3 ms)
- [PASS] image references are split into name and tag (1 ms)
