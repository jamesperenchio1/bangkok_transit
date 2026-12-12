# Upstream relay

One tiny process on the home server in Bangkok that forwards the poller's
requests to `www.ebm.co.th`. It is the reason live arrivals still work.

## Why it exists

On 2026-12-12 the arrivals origin began answering a bare `403 Forbidden` to
every caller outside Thailand — Cloudflare's `apac` colo included — while
still serving Thai addresses normally. The API never broke; the network it
was reached from did. A Durable Object cannot change its egress, so the
poller now talks to a Thai relay over the existing Cloudflare Tunnel. It is
still the only thing that calls the upstream, still publishes the one shared
document, and still costs the same at any number of users; only the last hop
moved. See `docs/architecture.md` for the full data flow.

## What is on the server

| Path | What |
| --- | --- |
| `/opt/bts-relay/relay.mjs` | the relay (this directory's `relay.mjs`) |
| `/etc/systemd/system/bts-relay.service` | the unit (`bts-relay.service` here) |
| `/etc/bts-relay.env` | `BTS_RELAY_KEY` + `BTS_RELAY_PORT=8787`, root, `0600` |

It binds `127.0.0.1` only and runs as a throwaway `DynamicUser`. The public
hostname `bts-relay.gingerbrosshop.com` is published by the existing
`cloudflared` service, which is a **remotely managed tunnel** (only
`/etc/cloudflared/token` exists, no local `config.yml`) — so the public
hostname is added in the Cloudflare dashboard, not on the server:
Zero Trust → Networks → Tunnels → the tunnel → Public Hostname
`bts-relay` / `gingerbrosshop.com` → service `http://127.0.0.1:8787`.

## Rules it enforces

`POST` only, to `/api/<Area>/<Method>` on that one host; 8 KB body cap; 120
requests a minute globally (the poller uses ~21); 8 s upstream timeout; the
`Authkey` header is passed through untouched; nothing is cached or logged.
The key is compared in constant time. Bodies are never logged.

## Install / upgrade

From a checkout of this repo:

```bash
scp server/relay/relay.mjs server/relay/bts-relay.service james@100.120.24.102:/tmp/
ssh james@100.120.24.102 '
  sudo install -m 0644 -o root -g root /tmp/relay.mjs       /opt/bts-relay/relay.mjs
  sudo install -m 0644 -o root -g root /tmp/bts-relay.service /etc/systemd/system/bts-relay.service
  sudo systemctl daemon-reload && sudo systemctl restart bts-relay
  sudo systemctl is-active bts-relay && curl -s localhost:8787/health'
```

First install also needs `/opt/bts-relay/` (`sudo install -d -m 0755`) and the
env file. Generate the key **once** and keep it:

```bash
sudo sh -c 'umask 077; printf "BTS_RELAY_KEY=%s\nBTS_RELAY_PORT=8787\n" "$(openssl rand -hex 32)" > /etc/bts-relay.env'
```

The relay refuses to start if the key is shorter than 32 characters.

## Health and monitoring

`GET /health` is unauthenticated and returns `{"ok":true}`: the relay is up,
nothing more. It deliberately does not call the upstream, so a health check
cannot itself get the ISP address rate-limited.

The real signal is the published document:
`https://live.bangkok-transit.com/arrivals.json`. If `status.state` is `down`
and the poller's incident detail says `403`, the relay is reachable but the
upstream refused it (the ISP line's address may have changed to something
the origin dislikes, or the upstream changed again). If it says `401`, the
Worker's `RELAY_KEY` and `/etc/bts-relay.env` disagree. If the poll fails with
a connection error, check `systemctl status bts-relay` and
`systemctl status cloudflared`.

## Key rotation

Rotate if the key ever leaks. The Worker must be updated in the same sitting,
because the old key stops working the moment the relay restarts:

```bash
ssh james@100.120.24.102 'sudo sh -c "umask 077; printf \"BTS_RELAY_KEY=%s\nBTS_RELAY_PORT=8787\n\" \"$(openssl rand -hex 32)\" > /etc/bts-relay.env" && sudo systemctl restart bts-relay'
ssh james@100.120.24.102 'sudo sed -n "s/^BTS_RELAY_KEY=//p" /etc/bts-relay.env'   # copy by hand, never into the repo
```

then set the Worker's `RELAY_KEY` secret to the same value
(`npx wrangler secret put RELAY_KEY --config cloudflare/poller/wrangler.jsonc`,
or Workers → bangkok-transit-poller → Settings → Variables and Secrets) and
redeploy. The repo is public: the key must never be committed. Validate with
one real call before walking away — the poller publishes a new document
within ~90 s.

## Moving the relay (the one fix for a dead home line)

Nothing in the app knows the relay's address: the poller only knows
`UPSTREAM_BASE`, a plain var in `cloudflare/poller/wrangler.jsonc`, and the
public hostname belongs to the tunnel. So losing this machine (ISP, power, a
flat) is a re-point, not a code change:

1. On any other box on a Thai connection, run the same three files
   (`Install / upgrade` above) with the same key, or a new one.
2. In Zero Trust → Networks → Tunnels, either move the existing tunnel's
   connector there (a second connector on the same hostname is fine —
   Cloudflare picks a healthy one, which is how a standby machine helps) or
   point the `bts-relay` public hostname at the new address.
3. If the key changed, update the Worker secret in the same sitting.

The poller needs no redeploy for step 2, and it recovers on the first
successful probe. A multi-hour gap in the meantime is not a blank site: cards
keep the last reading and say when the feed paused (see `PAUSED_AFTER_MS` in
`lib/bts.ts`).
