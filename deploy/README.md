# Deploying msgscreen on the server

msgscreen runs as one container (`msgscreen`) in its own stack, next to Caddy. The image is built **on the server**
from a source archive of the deployed commit. There is no registry.

## Layout and facts

| What | Where / value |
|---|---|
| Stack directory | `/opt/docker-data/stacks/msgscreen/` |
| Compose file | `docker-compose.yml`, a copy of `deploy/compose.yml` |
| Source (build context) | `app/`: `git archive` of the deployed commit; the Dockerfile is `app/deploy/Dockerfile` |
| Secrets and settings | `.env` (mode 600, not in git; template `deploy/env.example`): `APP_SECRET`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, and optionally `MODEL_CALLS_PER_DAY` (default 1000; 0 stops all model calls) |
| `DATA_DIR` | `data/` → `/data`, owned 1000:1000, mode 700. Holds `settings.sqlite` (backed up) and `content.sqlite` (never backed up). `settings.sqlite` holds the only copy of every link and key |
| Container user | `1000:1000`. Read-only root FS, tmpfs `/tmp`, all capabilities dropped, `no-new-privileges` |
| Network | external `caddy_net`. No published ports; Caddy proxies `msgscreen:3000` |
| Logs | `docker logs msgscreen` (json-file, 3 x 10 MB). Caddy has no access log for this site, because requests carry bearer tokens. Logs never hold message text, pictures, tokens or pins |
| Image | `msgscreen:local` is the current one. Tag each deploy as `msgscreen:<commit>` for rollback |

Commands below run on the server in `/opt/docker-data/stacks/msgscreen` and may need `sudo`.

## 1. Copy the source (on the workstation)

```sh
REV=$(git rev-parse --short HEAD)            # the commit to deploy (clean tree, tests green)
git archive --format=tar.gz -o /tmp/msgscreen-$REV.tar.gz HEAD
scp /tmp/msgscreen-$REV.tar.gz <server>:/tmp/
```

## 2. First-time setup (server)

```sh
REV=<commit from step 1>
sudo mkdir -p /opt/docker-data/stacks/msgscreen/app /opt/docker-data/stacks/msgscreen/data
cd /opt/docker-data/stacks/msgscreen
sudo tar -xzf /tmp/msgscreen-$REV.tar.gz -C app && echo $REV | sudo tee REVISION
sudo cp app/deploy/compose.yml docker-compose.yml
sudo chown 1000:1000 data && sudo chmod 700 data      # otherwise Docker creates it as root and the app cannot write

# .env with a fresh secret; it never leaves the server. Create it empty with mode 600 first, then fill it.
sudo install -m 600 /dev/null .env
printf 'APP_SECRET=%s\n' "$(openssl rand -base64 48)" | sudo tee .env >/dev/null
```

Add the `LLM_*` lines from `deploy/env.example` when the model is configured. Edit the file with `sudoedit .env`:
it belongs to root with mode 600, so an editor started without sudo shows it as empty. `BASE_URL` in
`docker-compose.yml` is already `https://msgscreen.xadi.eu`.

## 3. Build and first start

```sh
sudo docker compose build
sudo docker tag msgscreen:local msgscreen:$(cat REVISION)
sudo docker compose up -d
sudo docker compose ps                          # wait for "(healthy)"
sudo docker logs msgscreen                      # "msgscreen listening on 0.0.0.0:3000"
```

### Create a screen and a sender

There is no management page yet. Create the screen and its sender inside the running container (the container's
environment already holds `APP_SECRET`, `DATA_DIR` and `BASE_URL`):

```sh
sudo docker exec msgscreen node dist/src/cli.js screen:create --name office --lang nl --tz Europe/Amsterdam
# screen <screen id>
# key <read key>
sudo docker exec msgscreen node dist/src/cli.js sender:create --screen <screen id> --name child --icon 🦄 --input emoji
# https://msgscreen.xadi.eu/s#<send token>
```

Put the read key in the TRMNL plugin's settings. Open the printed link on the phone that will send. Both secrets are
printed once, so copy them now. `screen:set --screen <id> [--lifetime day|next_day|day_after] [--when-empty quiet|skip]`
changes a screen later, and `screen:list` shows screens, sender counts and the last time each screen was polled,
with each screen's senders (id, name, input style) on indented lines under it.

## 4. Caddy

Add `deploy/Caddyfile.snippet` to the Caddyfile that the `caddy` container loads, with the site name `msgscreen.xadi.eu`. Then:

```sh
sudo docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker exec caddy caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
curl -sI https://msgscreen.xadi.eu/healthz                 # 200, strict-transport-security, content-security-policy
```

Add no `log` directive for this site.

## 5. Update

Repeat step 1, then on the server empty `app/` and extract the new archive into it, so files deleted in the new
commit do not linger:

```sh
REV=<commit from step 1>
sudo find app -mindepth 1 -delete
sudo tar -xzf /tmp/msgscreen-$REV.tar.gz -C app && echo $REV | sudo tee REVISION
```

Then run the build, tag and `up -d` commands of step 3. Check `docker compose ps` for "(healthy)".

If the data directory was created by a build older than this one, `data/content.sqlite` can simply be deleted: it
only holds current messages and short-lived content, and the app creates it again. Stop the app first
(`sudo docker compose stop`), delete it together with its `-wal` and `-shm` files, then run `up -d`.

## 6. Backup

Back up only `data/settings.sqlite`: screens, senders and tokens. It holds the only copy of every link and key, so
losing it means handing out new ones. Copy it with SQLite's online backup
(`sqlite3 data/settings.sqlite ".backup <target>"`), never with a plain file copy while the app runs, and leave out its
`-wal` and `-shm` files. `data/content.sqlite` holds messages and other short-lived content and is never backed up.

`.env` is not kept with the backup: it holds `APP_SECRET` and the model key. Keep those in the password manager, and
re-create `.env` from there after a restore.

## 7. If a link leaks

Send links and read keys are the only credentials. When a send link may be in the wrong hands, or a screen shows
messages it should not:

- **A send link:** remove the sender, then create a new one and give its link to the phone. Removing the sender
  also deletes its message from the screen and its pending sentence.

  ```sh
  sudo docker exec msgscreen node dist/src/cli.js screen:list            # screens, and under each its senders
  sudo docker exec msgscreen node dist/src/cli.js sender:remove --sender <sender id>
  sudo docker exec msgscreen node dist/src/cli.js sender:create --screen <screen id> --name child --icon 🦄 --input emoji
  ```

- **Unwanted messages on a screen:** `screen:clear --screen <screen id>` deletes all of that screen's messages.
- **Model spending:** set `MODEL_CALLS_PER_DAY=0` in `.env` and restart (`sudo docker compose up -d`). No model is
  called any more: sentences already saved still play, and new picture combinations go as pictures alone.

## 8. Roll back

```sh
sudo docker image ls msgscreen                           # pick the previous msgscreen:<commit>
sudo docker tag msgscreen:<previous> msgscreen:local
sudo docker compose up -d --no-build
```

An older build may not be able to read a `data/content.sqlite` written by a newer one. If the app does not come up
healthy after a roll back, stop it (`sudo docker compose stop`), delete `data/content.sqlite` with its `-wal` and
`-shm` files, and run the `up -d --no-build` command again. Only current messages are lost; `data/settings.sqlite`
stays.
