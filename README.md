# DockElement

A fast, lightweight Docker control panel inspired by [Portainer](https://www.portainer.io/). The Node.js server is tiny (one runtime dependency) and mostly proxies an allow-listed subset of the Docker Engine API. Sorting, filtering, compose validation, stats charts and other work happen in the browser.

![Stack editor](docs/screenshots/stack-deployed.png)

## Features

| Area | What you get |
| --- | --- |
| Stacks | Docker Compose stacks from a web editor (with live YAML validation) or a Git repository. Deploy, redeploy, pull and redeploy, stop, start, restart, delete (optionally with volumes). Encrypted environment variables. Live deployment log. |
| Import / migrate | **Compose projects that DockElement did not create** (CLI, NAS Docker apps, Portainer, ...) are listed under *Unmanaged compose projects* on every environment. **Import** rebuilds the compose file from the running containers (image, ports, env, bind mounts, volumes, networks, restart, devices, healthcheck, labels, ...), lets you review it, and adopts the project under the same name without touching the containers - or redeploys from the rebuilt file. **Stop managing** hands a stack back without stopping anything. |
| Move between environments | **Move a stack to another Docker host with its data, configuration and public hostname.** DockElement stops the stack, creates it on the target without starting it, copies every named volume, anonymous volume and bind mount, and **verifies each file (size, owner, permissions, SHA-256)** before starting it there. The Cloudflare route and DNS record switch to the target environment's tunnel and the route is removed from the previous tunnel. If any step fails, everything is rolled back and the stack restarts on the source. Source data is kept as a backup unless you choose to delete it. |
| Sources | Connect **multiple GitHub accounts** (shared by all environments) with username and personal access token. Browse repositories, branches and files, then deploy a compose file with one click. Public HTTPS Git URLs work without an account. |
| Polling mode | Per stack: check the branch every 1 minute to 6 hours and redeploy automatically on a new commit. Optional webhook URL for push-based redeploys. |
| Cloudflare Tunnels | Connect Cloudflare with an API token, list, create and delete tunnels, run a `cloudflared` connector container (`tunnel --no-autoupdate --protocol http2 --edge-ip-version 4 run --token <TOKEN>` on `tunnel_net`, restart `unless-stopped` - HTTP/2 over IPv4 also works where QUIC/UDP or IPv6 is blocked), and manage public hostnames. **Tunnel information is system-wide** - connections, tunnels, hostnames and connector status (origin IP, Cloudflare data centers, cloudflared version, as reported by Cloudflare) look the same whichever environment is selected and do not depend on any environment being online. **Run connector** asks on which environment to start it. **Each environment has its own assigned tunnel** (the one whose connector runs on that host): new stacks there publish through it by default, and moved stacks switch to it automatically. Edge environments created with a Cloudflare tunnel use it, and starting a connector on an environment without one assigns it. **On a stack you pick the tunnel, service, port and hostname.** On deploy DockElement attaches the service to `tunnel_net`, writes the ingress rule and creates the proxied DNS record, so the site is live as soon as the deploy finishes. |
| Edge environments | **One management UI for many Docker hosts.** Every other machine runs the small DockElement **edge agent** (`docker-compose.edge.yml`), published at its own URL - DockElement can create the Cloudflare Tunnel, hostname and DNS record for it in one click. Switch environments from the sidebar; containers, images, networks, volumes, stacks (including Git + polling + tunnel publishing) and connectors work the same on every host. Requests are HMAC-signed per environment, with a heartbeat showing online/offline, host and Docker info. |
| Overview | **One dashboard for every environment** (*Overview* in the sidebar): totals, a tile per environment (running / stopped containers, stacks, online state), **every container of every host in one table** with an Environment column, search, environment and state filters, and **all stacks** across environments. Select rows from different hosts and start, stop, restart or remove them together; redeploy, start or stop stacks in bulk. Offline environments are flagged and skipped without blocking the rest. |
| Select and act | **Every list has checkboxes and bulk actions**: containers (start, stop, restart, remove), stacks (redeploy, start, stop, delete with optional volumes), unmanaged compose projects (import), images (pull latest, remove), networks and volumes (remove), tunnels (delete), public hostnames (remove together with their DNS records), users (approve, remove) and license keys (copy, revoke). Rows that cannot take the action (built-in networks, your own account, stack-managed hostnames, redeemed keys) cannot be selected. Each run reports how many succeeded and why any failed. |
| Resources | Containers (start, stop, restart, pause, kill, remove, bulk actions, logs, live CPU/memory/network stats, inspect, quick-run), images (pull job, remove, prune), networks (create, remove), volumes (create, remove, prune). |
| Accounts | First user to sign up becomes administrator. Later registrations need approval: they can sign in but every feature is disabled. Admins add and remove users, reset passwords and 2FA, set roles and expiration dates. |
| Security | TOTP 2FA (authenticator app) for every user with recovery codes, optional enforcement. Google SSO configured from the UI (client ID and secret). Rate limiting, CSRF protection, strict security headers, secrets encrypted at rest. |
| Licensing | Admins set expiration dates and generate license keys with custom durations (or lifetime). Expired users can sign in, see everything greyed out, and reactivate with a license key, or an admin renews them. |
| UX | Light and dark mode, professional icons (Lucide) everywhere including inside inputs (no emojis), onboarding tour on first login with a replay button in the header, version and build time on the login page and in the app. |
| Landing page | Public landing page at `/`, enabled by default; admins can switch it off (visitors then go straight to sign-in). |
| Instant updates | `index.html` and API responses are never cached, hashed assets are immutable, and the client polls `/api/version` and reloads itself as soon as the server runs a new build. |

## Screenshots

| | |
| --- | --- |
| ![Landing](docs/screenshots/landing.png) Landing page | ![Login](docs/screenshots/login.png) Login with version |
| ![Dashboard](docs/screenshots/dashboard.png) Dashboard | ![Tour](docs/screenshots/tour.png) Onboarding tour |
| ![Sources](docs/screenshots/sources.png) GitHub sources | ![Stack editor](docs/screenshots/stack-editor.png) Git stack with polling and tunnel |
| ![Polling](docs/screenshots/polling-redeploy.png) Automatic redeploy on new commit | ![Tunnels](docs/screenshots/tunnels.png) Cloudflare tunnels and hostnames |
| ![Users](docs/screenshots/admin-users.png) Users and approvals | ![Licenses](docs/screenshots/admin-licenses.png) License keys |
| ![Expired](docs/screenshots/expired-user.png) Expired account (features disabled) | ![2FA](docs/screenshots/account-2fa.png) Two-factor authentication |
| ![Settings](docs/screenshots/admin-settings.png) Settings: landing page, Google SSO | ![Dark](docs/screenshots/containers-dark.png) Dark mode |
| ![Environments](docs/screenshots/environments.png) Environments: local + edge agents | ![Switcher](docs/screenshots/env-switcher.png) Environment switcher |
| ![Edge setup](docs/screenshots/edge-setup-cloudflare.png) One-click Cloudflare setup for an agent | ![Connected](docs/screenshots/edge-connected.png) Setup wizard detects the agent |
| ![Edge containers](docs/screenshots/edge-containers.png) Containers on the edge host | ![Edge stack](docs/screenshots/edge-stack-deployed.png) Git stack deployed and published on the edge host |
| ![Import list](docs/screenshots/stacks-import-list.png) Imported stack and unmanaged compose projects | ![Import dialog](docs/screenshots/stacks-import-dialog.png) Import: compose rebuilt from the running containers |
| ![Environment tunnels](docs/screenshots/environments-tunnels.png) A Cloudflare tunnel assigned to each environment | ![Move dialog](docs/screenshots/stack-migrate.png) Move a stack: data to copy and tunnel switch |
| ![Moved](docs/screenshots/stack-migrated.png) Every file verified, route switched to the new tunnel | ![Token permissions](docs/screenshots/tunnels-permissions.png) Missing Cloudflare token permissions detected, fixed with Update token |
| ![Shared tunnels](docs/screenshots/tunnels-shared.png) System-wide tunnel information, connector status from Cloudflare | ![Bulk actions](docs/screenshots/bulk-actions.png) Select rows and act on them together (here: stacks) |
| ![Overview](docs/screenshots/overview.png) Overview: every environment and every container in one place, bulk actions across hosts | |

## Quick start (local development, no Docker needed)

```bash
npm install
npm run dev:mock     # API on :4180 + Vite on http://localhost:5200 with mock Docker, GitHub and Cloudflare
npm run dev          # same, but talks to the real Docker engine (DOCKER_HOST or the default socket/pipe)
```

In mock mode any GitHub token starting with `ghp_` and any Cloudflare token with 20+ characters is accepted, and pushing a commit to the mock repo is a single `POST http://127.0.0.1:23751/_mock/push/demo-user/homelab`.

To try edge environments locally, add an environment in **Environments** with URL `http://127.0.0.1:4280`, copy the `EDGE_KEY` from the setup dialog and run `node scripts/dev-edge.mjs <EDGE_KEY>`. The agent manages a second mock Docker engine (`:23753`) and the dialog switches to *Connected* within a few seconds.

## Deployment (Docker)

```bash
docker network create tunnel_net          # once; shared with cloudflared
cp .env.example .env                      # optional: APP_SECRET, PUBLIC_URL, TZ
docker compose up -d --build
```

- The image is **built locally** (`pull_policy: build`); no application image is pulled from Docker Hub.
- The app listens on **port 80 inside the container** and **no host ports are published**. Expose it through Cloudflare Tunnel: run a connector from the Tunnels page (or your own `cloudflared` on `tunnel_net`) and route your hostname to `http://dockelement:80`.
- Data lives in `/opt/dockelement/data`, mounted at the same path on the host so relative bind mounts inside deployed stacks resolve correctly.
- No auto-updater service or script is included.

### NAS (UGREEN UGOS Pro and others) - prebuilt image

[`docker-compose.nas.yml`](docker-compose.nas.yml) uses the image published by GitHub Actions instead of building on the NAS:

| Image | Platforms | Tags |
| --- | --- | --- |
| `ghcr.io/panhavad/dockelement` | linux/amd64, linux/arm64 | `latest` (main), `sha-<commit>`, `<version>` for `v*` tags |
| `ghcr.io/panhavad/dockelement-edge` | linux/amd64, linux/arm64 | same |

UGREEN UGOS Pro (DXP series):

1. Open **Docker > Project > Create**, name it `dockelement`, choose the storage path `Shared Folder/docker/dockelement` (an empty folder; do not copy the repository source into it).
2. Paste the contents of `docker-compose.nas.yml` and click **Deploy**. UGOS pulls `ghcr.io/panhavad/dockelement:latest`; no login is needed.
3. Open `http://<nas-ip>:7676` and create the first account (it becomes the administrator).

Notes:

- `network_mode: host` makes the app listen directly on the NAS on `PORT=7676`; Docker ignores the `7676:80` mapping in this mode. If you remove host networking, set `PORT=80` so the mapping applies.
- Data is stored in `/volume1/docker/dockelement/data` (`Shared Folder/docker/dockelement/data`), mounted at the same path inside the container. If your storage pool is not `volume1`, change all three occurrences of that path in the file to the same new path. The file uses plain values (no `${VAR}` substitution) so the UGOS editor sees the real paths.
- **"Project deployment failed" with only `WARNING: Error parsing config file (/root/.docker/config.json): read /root/.docker/config.json: is a directory`**: UGOS treats any Compose warning as a failure, even though the container was created. A container once bind-mounted the missing file `/root/.docker/config.json`, so Docker created an empty directory there. Replace it with an empty config file (run once, e.g. from the DockElement container terminal or SSH): `docker run --rm -v /root/.docker:/d alpine:3 sh -c 'rmdir /d/config.json && echo {} > /d/config.json'`, then delete and recreate the project.
- Because port 7676 is open on the LAN, `TRUST_PROXY` defaults to `0` (forwarded IP headers are not trusted). To publish DockElement itself, route a Cloudflare Tunnel hostname to `http://<nas-ip>:7676` (or `http://localhost:7676` from a host-network `cloudflared`).
- Update: in UGOS select the project and pull/redeploy, or run `docker compose -f docker-compose.nas.yml pull && docker compose -f docker-compose.nas.yml up -d`.
- Stacks you deploy from DockElement still use `tunnel_net` for Cloudflare publishing; DockElement creates the network on first use.

### Edge agent (additional machines)

1. In DockElement open **Environments > Add edge environment**.
   - **Create a Cloudflare Tunnel (recommended):** pick the Cloudflare connection, domain and subdomain. DockElement creates the tunnel `dockelement-edge-<name>`, routes `https://<subdomain>.<domain>` to `http://dockelement-edge:80` and creates the DNS record.
   - **I will publish it myself:** enter the URL where you will expose the agent (your own tunnel or reverse proxy, HTTPS recommended).
2. On the edge machine, copy the shown `.env` (`EDGE_KEY`, and `TUNNEL_TOKEN` in Cloudflare mode) next to `docker-compose.edge.yml`, then:

```bash
docker network create tunnel_net 2>/dev/null || true
docker compose -f docker-compose.edge.yml --profile tunnel up -d --build   # Cloudflare mode
docker compose -f docker-compose.edge.yml up -d --build                    # you publish the agent yourself
```

3. The setup dialog switches to **Connected** as soon as the agent answers. Pick the environment in the sidebar switcher.

The agent image is the `edge` target of the same `Dockerfile` (built locally, no web client), listens on port 80 inside the container, publishes no host ports and joins the external `tunnel_net`, so a `cloudflared` on that machine can also serve stacks you publish there. Optional: protect the agent hostname with Cloudflare Access and enter a service token under *Advanced options*.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `80` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `./data` | Database (`db.json`), `secret.key`, stack working directories |
| `APP_SECRET` | random `secret.key` | Key material for AES-256-GCM encryption of tokens and secrets |
| `PUBLIC_URL` | request host | Base URL for Google redirect URI and webhook links |
| `DOCKER_HOST` | `unix:///var/run/docker.sock` (Linux), `npipe:////./pipe/docker_engine` (Windows) | Docker Engine endpoint |
| `DOCKER_CLI`, `GIT_BIN` | `docker`, `git` | CLI binaries used for `docker compose` and Git |
| `TRUST_PROXY` | `1` | Honour `X-Forwarded-*` / `CF-Connecting-IP` (set `0` if not behind a proxy) |
| `POLL_TICK_MS` | `15000` | How often the poller looks for due stacks |
| `EDGE_HEARTBEAT_MS` | `30000` | How often the main server checks edge agents |
| `EDGE_KEY` | - | **Edge agent only:** shared key shown in DockElement (required) |

Google SSO, landing page, registration, 2FA enforcement, trial period and tunnel network name are configured in **Administration > Settings**.

## System structure

```mermaid
flowchart LR
  subgraph Browser["Browser (Preact SPA - most of the work)"]
    UI[Pages and components] --> Store[App store + useApi hooks]
    Store --> Logic[Client-side sort, filter, YAML validation, stats charts, tour, theme]
  end
  subgraph Server["DockElement server (Node.js, node:http)"]
    Router[Router + security headers + CSRF + JSON body] --> Guards{auth / active / admin guards}
    Guards --> AuthR[Auth and account routes]
    Guards --> AdminR[Admin: users, licenses, settings, audit]
    Guards --> DockerR[Docker allow-list proxy, logs, pull jobs, quick-run]
    Guards --> StackR[Stacks + webhooks]
    Guards --> SrcR[GitHub and Cloudflare routes]
    StackR --> StackSvc[Stack service]
    Poller[Poller] --> StackSvc
    Store2[(db.json - JSON store, AES-GCM secrets)]
    AuthR & AdminR & StackR & SrcR --> Store2
  end
  Browser -- "HTTPS /api (cookie session)" --> Router
  Router -- "static, cache-aware" --> Browser
  DockerR -- "Engine API (socket / pipe / tcp)" --> Engine[(Docker Engine)]
  StackSvc -- "docker compose CLI" --> Engine
  StackSvc -- "git clone / fetch / ls-remote" --> Git[(GitHub / Git)]
  SrcR -- REST --> GH[(GitHub API)]
  SrcR & StackSvc -- REST --> CF[(Cloudflare API)]
  AuthR -- OAuth 2.0 --> Google[(Google)]
  Engine --- CFD[cloudflared on tunnel_net] --- Edge[(Cloudflare edge)]
```

### Multi-host (edge) structure

```mermaid
flowchart LR
  B[Browser - one UI] -->|"X-DockElement-Env header"| M[DockElement main server]
  M -->|local runner| L[(Local Docker Engine)]
  M -->|"HTTPS + HMAC signature"| CF1[(Cloudflare edge)]
  CF1 --> T1[cloudflared on host A] --> A1[DockElement edge agent A] --> D1[(Docker Engine A)]
  M -->|"HTTPS + HMAC signature"| CF2[(Cloudflare edge)]
  CF2 --> T2[cloudflared on host B] --> A2[DockElement edge agent B] --> D2[(Docker Engine B)]
  A1 -.same stack runner.- M
  M -->|tunnels, DNS, ingress| CFAPI[(Cloudflare API)]
  M -->|polling ls-remote| GIT[(GitHub / Git)]
  A1 & A2 -->|clone with token from encrypted job| GIT
```

### Component communication

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant D as Docker Engine
  participant G as GitHub
  participant C as Cloudflare
  B->>S: GET /api/... (session cookie)
  S->>S: guard: session -> user -> state (active/pending/expired/2FA)
  alt Docker resource
    S->>D: allow-listed Engine API call
    D-->>S: JSON
    S-->>B: raw Engine JSON (client sorts/filters)
  else Integration
    S->>G: REST with decrypted token
    S->>C: REST with decrypted token
    S-->>B: normalised result
  end
  Note over B: useApi polls every 5-30 s only while the tab is visible
```

## Feature workflows

### Registration, approval and first administrator

```mermaid
flowchart TD
  A[Sign up] --> B{Any users yet?}
  B -- no --> C[Create user as admin, approved] --> S[Signed in, active]
  B -- yes --> D{Registration open?}
  D -- no --> X[403 Registration closed]
  D -- yes --> E[Create user: role user, pending, optional trial expiry] --> F[Signed in, state pending]
  F --> G[UI greyed out, API returns 403 ACCOUNT_PENDING]
  G --> H{Admin approves}
  H --> S
```

### Sign-in with 2FA and Google SSO

```mermaid
sequenceDiagram
  participant U as User
  participant S as Server
  participant Go as Google
  U->>S: POST /api/auth/login (username, password)
  S->>S: rate limit + scrypt verify
  alt 2FA enabled
    S-->>U: { totpRequired, ticket }
    U->>S: POST /api/auth/login/totp (ticket, code or recovery code)
    S->>S: RFC 6238 verify, replay check
  end
  S-->>U: Set-Cookie de_sid (HttpOnly, SameSite=Lax)
  U->>S: GET /api/auth/google/start
  S-->>U: 302 to Google (state cookie)
  U->>Go: consent
  Go-->>S: /api/auth/google/callback?code&state
  S->>S: verify state, exchange code, read profile
  S-->>U: session (or 2FA step) - new Google users are pending until approved
```

### Expiration and license keys

```mermaid
flowchart TD
  A[Admin sets expiry date or trial period] --> B{expiresAt passed?}
  B -- no --> OK[Active]
  B -- yes --> E[Expired: can sign in, all features disabled]
  E --> L[User enters license key]
  E --> R[Admin renews: +days, date or lifetime]
  L --> V{Key valid, unused, not revoked?}
  V -- no --> E
  V -- yes --> X[expiresAt = max now, current expiry + key days; key marked redeemed] --> OK
  R --> OK
  K[Admin generates keys: days or lifetime, count, note] --> L
```

### Edge environments: connect, operate, deploy

```mermaid
sequenceDiagram
  participant Ad as Admin (UI)
  participant M as Main server
  participant CF as Cloudflare API
  participant H as Edge host
  participant A as Edge agent
  Ad->>M: POST /api/environments (name, Cloudflare zone + subdomain or URL)
  M->>M: generate EDGE_KEY (stored AES-GCM encrypted)
  opt Cloudflare mode
    M->>CF: create tunnel, ingress hostname -> http://dockelement-edge:80, CNAME, get token
  end
  M-->>Ad: setup: .env (EDGE_KEY, TUNNEL_TOKEN) + commands
  Ad->>H: docker compose -f docker-compose.edge.yml [--profile tunnel] up -d --build
  loop heartbeat every 30 s and setup dialog every 5 s
    M->>A: GET /edge/v1/info (signed)
    A-->>M: host, Docker version, containers
  end
  Ad->>M: GET /api/docker/containers/json (X-DockElement-Env: edge id)
  M->>A: GET /edge/v1/docker/containers/json (HMAC over ts, method, path, body hash)
  A->>A: verify signature (5 min window), allow-list
  A-->>M: Docker response
  Ad->>M: deploy stack on edge
  M->>A: POST /edge/v1/jobs {spec, secretsEnc (git token + env vars)}
  A->>A: decrypt, git clone/fetch, docker compose up
  loop every second
    M->>A: GET /edge/v1/jobs/:id?since=n
    A-->>M: new log lines, status, result
  end
  M->>CF: publish hostname -> container on that host
```

### Stack deployment (editor or Git) with tunnel publishing

```mermaid
sequenceDiagram
  participant U as User
  participant S as Stack service
  participant Gi as Git
  participant D as Docker
  participant C as Cloudflare
  U->>S: POST /api/stacks { deploy: true }
  S-->>U: 201 (status deploying) - UI polls the live log
  alt Git source
    S->>Gi: clone or fetch + reset (token via http.extraHeader)
  else Editor
    S->>S: write docker-compose.yml
  end
  S->>S: validate compose, write override (service joins tunnel_net)
  S->>D: ensure tunnel_net exists
  S->>D: docker compose -p name up -d --remove-orphans [--build] [--pull always]
  opt Tunnel configured
    S->>C: upsert ingress hostname -> http://name-service-1:port (catch-all kept last)
    S->>C: create/update proxied CNAME hostname -> tunnelId.cfargotunnel.com
  end
  S-->>U: status deployed, commit, public URL
```

### Importing existing compose projects (adopt / migrate)

```mermaid
sequenceDiagram
  participant U as Browser
  participant S as DockElement server
  participant D as Docker Engine (local or via edge agent)
  U->>S: GET /api/stacks/discovered
  S->>D: GET /containers/json?all=1
  S-->>U: compose projects without a DockElement stack (own project marked not importable)
  U->>S: GET /api/stacks/discovered/:project
  S->>D: GET /containers/:id/json + /images/:id/json
  S->>S: rebuild compose: drop image defaults, absolute bind paths, existing volumes/networks reused, $ escaped
  S-->>U: compose preview (editable)
  U->>S: POST /api/stacks/import { project, compose, redeploy }
  S->>S: create editor stack with the same project name (status deployed, containers untouched)
  opt redeploy checked
    S->>D: docker compose -p project up -d (recreates containers from the file)
  end
  Note over U,S: Start/stop/restart/redeploy/Git/tunnel now work on the adopted project.<br/>POST /api/stacks/:id/release forgets the stack and keeps everything running.
```

### Moving a stack to another environment

Open a stack (or use the arrows icon in the stack list) and click **Move**. DockElement checks both hosts first and shows what will be copied and where the hostname goes. Nothing changes until you confirm.

- **Tunnel:** the hostname moves to the tunnel assigned to the target environment (**Environments > Stack tunnel**). If none is assigned you pick one in the dialog and can save it for that environment.
- **Data:** named volumes, anonymous volumes and bind mounts are matched by service and container path, so relative bind mounts land in the stack folder on the target and absolute ones at the same path. The Docker socket and host system paths (`/proc`, `/etc/localtime`, ...) and volumes on network drivers are skipped and listed.
- **Safety:** the target must not already have containers or volumes of a project with the same name; an old copy left by an earlier move can be replaced explicitly in the dialog. The copy is verified file by file before the stack starts on the target; on any error the partial copy is removed, DNS points back to the previous tunnel and the stack restarts on the source.
- **Edge agents** must run the current version (they report the `migrate` feature); update them before moving stacks to or from them. Uploads to agents go in signed 16 MB chunks, so large volumes work through Cloudflare's request size limit; the agent needs free space in its data folder for the largest volume while it is extracted.

```mermaid
sequenceDiagram
  participant U as Browser
  participant S as DockElement server
  participant A as Source engine (local or agent)
  participant B as Target engine (local or agent)
  participant C as Cloudflare API
  U->>S: GET /api/stacks/:id/migrate?target=env (preflight: online, name clashes, data, tunnel)
  U->>S: POST /api/stacks/:id/migrate { target, tunnel?, rememberTunnel, removeSource, replaceStale }
  S->>A: docker compose stop
  S->>B: docker compose up --no-start (volumes, bind folders, containers)
  loop every volume / bind mount
    S->>A: helper container (never started) + GET archive (tar stream)
    S->>B: helper container + PUT archive (chunked for agents)
    S->>B: GET archive again, compare type/size/owner/mode/SHA-256 per file
  end
  S->>B: docker compose up -d
  S->>C: ingress on target tunnel, CNAME -> target tunnel, remove route from previous tunnel
  S->>A: docker compose down (or down -v + delete files when requested)
  Note over S,B: Any failure: remove the partial copy on B, restore DNS, restart on A.
```

### Polling mode and webhooks

```mermaid
flowchart LR
  T[Poller tick every 15 s] --> Q{Stack is Git + polling on + interval elapsed?}
  Q -- no --> T
  Q -- yes --> L[git ls-remote branch]
  L --> C{SHA differs from deployed commit?}
  C -- no --> T
  C -- yes --> D[Deploy stack: reason new commit] --> T
  W[POST /api/webhooks/stacks/:token] --> D
```

### Cloudflare tunnel management

```mermaid
flowchart TD
  A[Connect Cloudflare API token] --> P[Check token permissions without changing anything]
  P --> B[List accounts, tunnels, zones]
  B --> C[Create tunnel - remotely managed]
  C --> D[Run connector: cloudflared container on tunnel_net with tunnel token]
  D --> E[Add public hostname manually or link from a stack]
  E --> F[Ingress rule + DNS CNAME]
  F --> G[https://hostname reachable]
```

**API token permissions** (Cloudflare dashboard > My Profile > API Tokens > Create Custom Token):

| Type | Permission | Needed for |
| --- | --- | --- |
| Account | **Cloudflare Tunnel: Edit** (newer dashboards: **Cloudflare One Connector: cloudflared: Edit**) | creating tunnels, connector tokens, **public hostnames (stack deploys)** |
| Zone | **DNS: Edit** (for the domains you publish on) | the proxied CNAME of each hostname |
| Zone | Zone: Read | listing your domains |
| Account | Account Settings: Read (optional) | finding the account automatically |

**Removing a public hostname** (on the Tunnels page or by changing/deleting a stack) also deletes its DNS record in Cloudflare. The domain is found automatically, and only a CNAME that still points to that tunnel is deleted, so a hostname that was moved to another tunnel keeps working.

**"Authentication error" when deploying a stack or adding a hostname, while the tunnel list works:** the token can read but not write - usually *Cloudflare Tunnel* or *DNS* was granted as **Read**. DockElement checks the permissions when a token is connected (and on **Check permissions**), shows which ones are missing on the Tunnels page, and names the missing permission in deploy errors. Fix the token in Cloudflare (or create a new one) and click **Update token** on the connection: the token is replaced in place, so stacks and environments that use the connection stay linked. Write access is probed with requests Cloudflare must reject (a configuration for a tunnel that does not exist, an empty DNS record), so checking never changes anything.

### Docker resources

```mermaid
flowchart LR
  UI[Containers / Images / Networks / Volumes pages] -->|GET list| P[Allow-list proxy]
  UI -->|start stop restart pause kill remove| P
  UI -->|logs| L[Logs endpoint: demux stdout/stderr]
  UI -->|stats every 3 s| St[Stats one-shot]
  UI -->|pull| J[Background pull job] --> UIpoll[UI polls job log]
  UI -->|quick run| R[Create + start container, named volumes only]
  P & L & St & J & R --> E[(Docker Engine)]
```

### Overview and bulk actions

```mermaid
flowchart LR
  O[Overview page] -->|GET /api/environments| Env[Environment list]
  O -->|"for each environment in parallel: GET /api/docker/containers/json?env=id"| L[Local engine] & E1[Edge agent 1] & E2[Edge agent N]
  O -->|GET /api/stacks| S[All stacks]
  Sel[Selected rows] -->|"one request per row, sent to that row's environment (?env=id)"| L & E1 & E2
  Sel --> R[Toast: done x of n, failures listed]
```

The Overview loads each environment independently, so a slow or offline edge host only marks its own tile as unreachable. Bulk actions on every page run one request per selected row, in order, keep going when one row fails, then report how many succeeded and why the others failed. The selection is cleared after each action, so a later action never reuses rows from an earlier one.

### Updates without stale caches

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  B->>S: GET /app (index.html, Cache-Control: no-store)
  S-->>B: references /assets/index-HASH.js (immutable, 1 year)
  loop every 60 s and on tab focus
    B->>S: GET /api/version
    S-->>B: { buildId }
    alt buildId changed after a server update
      B->>B: show "Updating..." and reload
    end
  end
```

### Onboarding tour, theme and landing page

```mermaid
flowchart TD
  L[Visit /] --> Q{Landing page enabled?}
  Q -- yes --> LP[Landing page] --> SI[Sign in]
  Q -- no --> SI
  SI --> App[App shell]
  App --> T{user.tourDone?}
  T -- no --> Tour[Guided tour with spotlight] --> Done[POST /api/account/tour]
  App --> H[Help button: replay tour anytime]
  App --> Th[Theme toggle: light / dark, saved in the browser]
```

## Project structure

```
server/            Node.js API (no framework)
  app.js           HTTP server, routing, CSRF, error handling, static files
  edge-app.js      edge agent (signed API, Docker allow-list proxy, stack jobs); entry: edge.js
  lib/             store, security (scrypt, TOTP, AES-GCM, rate limit), docker, docker-rules, git, github, cloudflare,
                   stacks (orchestration), stack-runner (compose execution shared with agents), compose-import (rebuild compose from
                   running containers), migrate (move stacks between environments), tar (streaming tar manifest + SHA-256),
                   environments, edge (signing + client), poller
  routes/          auth, admin, docker, stacks, sources (GitHub + Cloudflare), environments
  mock/            mock Docker Engine, GitHub and Cloudflare APIs for dev and tests
web/               Preact SPA built with Vite
  src/pages/       Landing, Login, Dashboard, Stacks, StackEditor, Containers, Images, Networks, Volumes, Sources, Tunnels, Account, Admin
  src/components/  UI kit, layout (header, sidebar), tour, code editor
scripts/           dev runner, mock CLIs (docker compose, git), test report, security check
test/              node:test suites
reports/           saved test and security reports
.github/workflows/ publish.yml: test, then build and push multi-arch images to ghcr.io
docker-compose.yml       main app, built locally (tunnel_net, no host ports)
docker-compose.edge.yml  edge agent, built locally
docker-compose.nas.yml   main app from ghcr.io for NAS (host network, port 7676)
docs/screenshots/  UI screenshots
```

## Testing

```bash
npm test               # all suites
npm run test:report    # all suites + reports/TEST-REPORT.md (+ timestamped copy) + README summary below
npm run test:security  # npm audit, static scan, deployment config checks, security suites -> reports/SECURITY-REPORT.md
```

Tests run against in-process mocks of the Docker Engine, GitHub, Cloudflare and Google OAuth, so no Docker daemon or real accounts are needed. Run `npm run test:report` after every feature change.

### Test summary

<!-- TEST-SUMMARY:START -->
Last run: 2026-12-13 15:21 UTC - **79/79 passed** (0 failed) on Node.js v26.13.0. Full report: [reports/TEST-REPORT.md](reports/TEST-REPORT.md).

| Suite | Tests | Passed | Failed |
| --- | ---: | ---: | ---: |
| admin.test.js | 9 | 9 | 0 |
| auth.test.js | 13 | 13 | 0 |
| docker.test.js | 9 | 9 | 0 |
| edge.test.js | 10 | 10 | 0 |
| http.test.js | 6 | 6 | 0 |
| integrations.test.js | 5 | 5 | 0 |
| migrate.test.js | 5 | 5 | 0 |
| stacks.test.js | 9 | 9 | 0 |
| unit.test.js | 13 | 13 | 0 |
<!-- TEST-SUMMARY:END -->

## Security notes

- Any approved user can deploy arbitrary compose files, which is root-equivalent on the Docker host (same model as Portainer). Approve users carefully and consider enabling mandatory 2FA.
- Back up `db.json` together with `secret.key` (or set `APP_SECRET`). Without the key, stored tokens cannot be decrypted.
- Treat each `EDGE_KEY` like a root password for that machine. Rotate it from **Environments** if it leaks; prefer HTTPS (Cloudflare Tunnel) for agents - plain HTTP is flagged in the UI.
- See [reports/SECURITY-REPORT.md](reports/SECURITY-REPORT.md) for the latest pre-deployment security check.

## Compatibility

New fields are always optional and defaults are applied when reading settings, so existing `db.json` files keep working after upgrades. Stacks created before edge environments existed belong to the `local` environment, and requests without the `X-DockElement-Env` header target the local engine exactly as before. Edge environments created with a Cloudflare tunnel before tunnel assignment existed use that tunnel as their assigned stack tunnel. The API keeps existing routes stable. The test suites cover all existing features and must stay green.
