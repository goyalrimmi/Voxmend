# Voxmend ops stack: Nagios + Puppet

Monitoring and configuration management for Voxmend, run with Docker Compose.

| Service | What it does | Where |
| --- | --- | --- |
| `voxmend-nagios` | Nagios Core: watches the app, its data stores, storage and the Puppet setup | http://localhost:8090/nagios/ (`nagiosadmin` / `nagios`) |
| `voxmend-puppetserver` | Puppet Server: compiles the catalog in `puppet/code` | https://localhost:8141 |
| `voxmend-node` | A Voxmend worker node configured entirely by Puppet; runs NRPE for Nagios | NRPE on localhost:5667 |

The stack monitors and configures the app; it does not run it. The API,
worker, web app and Redis still run on the host with `pnpm dev`, and
Postgres and floci come from `apps/backend/docker-compose.yml`.

## Quick start

```bash
# 1. The app and its data stores
docker compose -f apps/backend/docker-compose.yml up -d
pnpm dev                                  # API, worker and web app

# 2. The ops stack
cp infra/.env.example infra/.env          # optional: change ports/credentials
docker compose -f infra/docker-compose.yml up -d --build

# 3. Verify everything end to end
infra/scripts/smoke-test.sh
```

On a fresh stack, the node's first Puppet run installs ffmpeg, Python and
NRPE, which takes a couple of minutes. The smoke test waits for it.

## Smoke test

`infra/scripts/smoke-test.sh` checks that the containers are up, Puppet
Server answers, the node applied its catalog without failures, and the
Nagios config is valid and its UI answers. It then forces a fresh run of
every Nagios check and prints the results. It exits non-zero if anything is
not OK. `SMOKE_TIMEOUT` (seconds, default 300) limits each wait.

If only the app checks fail, the app isn't running.

## What Nagios watches

Each component is a Nagios host, grouped as **voxmend-app**, **voxmend-data**
and **voxmend-ops**.

| Host | Services |
| --- | --- |
| `voxmend-api` | API health (all dependencies + response time), Video worker (connected workers), Queue backlog, Failed jobs, Live updates Socket.IO |
| `voxmend-web` | Web app (page loads and contains the React root) |
| `voxmend-postgres` | PostgreSQL (direct login), Database via API |
| `voxmend-redis` | Redis PING, Redis via API |
| `floci` | floci health, Video bucket, Upload CORS (the browser's preflight for direct uploads), Storage via API |
| `puppetserver` | Puppet Server status |
| `voxmend-node` (via NRPE) | Puppet agent run (recent, no failures), Media toolchain (ffmpeg/ffprobe/python3), Workspace disk, Load, Object storage from node |

Each data store is checked twice, directly and through the API. That way
you can tell "Postgres is down" apart from "the API can't reach Postgres".

The API checks use `GET /api/health`
(`apps/backend/src/controllers/health.controller.ts`). It returns 200 when
the database, Redis, S3 and the queue are all up, and 503 otherwise. The
body includes per-dependency latency and queue counts, which the
`check_voxmend_health` plugin turns into separate services. The endpoint is
public, so load balancers can use it too.

Checks run every minute and go HARD after 3 failures. Notifications are off
(there's usually no mail server locally). To turn them on, set
`notifications_enabled 1` in `nagios/objects/templates.cfg` and configure
contacts.

## What Puppet manages on the node

The `voxmend` module (`puppet/code/environments/production/modules/voxmend`)
does the following, in this order:

1. **packages**: ffmpeg, python3, python3-venv, curl
2. **config**: the `voxmend` service user, `/opt/voxmend`, `/etc/voxmend`,
   the `/var/lib/voxmend/workspace` scratch directory, and
   `/etc/voxmend/voxmend.env` (S3, Redis and Whisper settings; the secret
   key is `Sensitive` and never shows in logs)
3. **storage**: creates the S3 bucket and its CORS rules if they're missing,
   using SigV4-signed curl calls. This works against floci or AWS S3.
4. **nrpe**: NRPE, its config and the custom check scripts

Settings live in Hiera: `data/common.yaml`, overridable per node in
`data/nodes/<certname>.yaml`. Puppet Server picks up edits on the next
agent run (every 300 s by default). To apply them immediately:

```bash
docker exec voxmend-node puppet agent --test
```

## Layout

```
infra/
├── docker-compose.yml
├── .env.example                  ports, credentials, monitored targets
├── nagios/
│   ├── entrypoint.sh             wires Voxmend config into the stock image
│   ├── objects/                  hosts, services, commands, templates
│   └── plugins/check_voxmend_health
├── puppet/
│   ├── agent/                    image for voxmend-node (Puppet agent only)
│   └── code/environments/production/
│       ├── manifests/site.pp     node classification
│       ├── data/common.yaml      Hiera settings
│       └── modules/voxmend/      the module described above
└── scripts/smoke-test.sh
```

Nagios targets and credentials come from environment variables, which the
entrypoint turns into `$USERn$` macros (`voxmend-resource.cfg`). The object
files have no hard-coded hosts or secrets.

## Troubleshooting

- **Nagios container exits on start**: the config is invalid. The reason is
  in `docker logs voxmend-nagios`.
- **voxmend-node checks are CRITICAL right after `up`**: the first Puppet run
  hasn't finished yet. Follow it with `docker logs -f voxmend-node`.
- **Puppet agent run is CRITICAL with "did not apply a catalog"**: the
  catalog failed to compile. The agent log shows the Puppet error.
- **Web app check fails while Vite is running**: Vite may listen only on
  `::1`. Set `VOXMEND_WEB_HOST` in `infra/.env` to match.

## Before using this beyond a laptop

- Turn off `AUTOSIGN` on Puppet Server and sign node certificates by hand.
- Change the Nagios admin password and the Postgres credentials in `.env`.
- Move the S3 keys out of plain Hiera YAML (hiera-eyaml or a secrets backend).
- Narrow `voxmend::nrpe_allowed_hosts` to the Nagios server's address.
- Pin the `PUPPETSERVER_IMAGE` and `NAGIOS_IMAGE` tags instead of `latest`.
