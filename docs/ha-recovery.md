# HA: recovering the database or files from backup

Use this only when the live data is wrong or gone (mistaken delete, corruption, both nodes lost).
A single node failing needs nothing: failover handles it.

Rehearsed on fake nodes with a stand-in for R2. **Not yet run on the VMs**: do it once before cutover,
while the data is a copy. Snapshot all three VMs first.

## Copy the script (laptop, Git Bash)

```bash
cd "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprod/infra/ha/data" && for H in neel@10.20.0.62 neel@10.20.0.63; do scp recover.sh $H:ha/data/; done
```

Then on node1 and node2: `cd ~/ha/data && sed -i 's/\r$//' recover.sh`

## Database

**Pick the moment.** For a mistake, use a time just before it, in UTC (UK summer time is UTC+1).
Everything written after that moment is lost. Without a time you get the latest backed-up state,
which includes the mistake.

1. Stop the deploy timer and the apps, **node1 and node2**:

```bash
sudo systemctl stop enzo-deploy.timer; cd ~/app && sudo docker compose -f docker-compose.ha.yml stop cloudflared api web
```

2. Stop the database, **node1 and node2** (standby first):

```bash
cd ~/ha/data && sudo docker compose --profile data stop patroni
```

If a data node is unreachable, make sure it is powered off: the script treats silence as stopped.

3. On **node1**, restore. Use one of these:

```bash
cd ~/ha/data && sudo sh recover.sh db "2026-12-01 14:00:00+00"
```

```bash
cd ~/ha/data && sudo sh recover.sh db
```

It asks you to type `RECOVER`. It must end `DATABASE RECOVERED`.

4. On **node2**:

```bash
cd ~/ha/data && sudo sh recover.sh rejoin
```

Must end `REJOINED`.

5. On the leader (node1), take a fresh backup:

```bash
cd ~/ha/data && sudo sh backup.sh full
```

6. Start the apps, **node1 then node2**:

```bash
cd ~/app && sudo docker compose -f docker-compose.ha.yml up -d --no-build && sudo systemctl start enzo-deploy.timer
```

7. Check sign-in and the records you cared about. Then, **only when satisfied**, remove the old database
on **both** nodes (a second recovery refuses to start until you do):

```bash
cd ~/ha/data && sudo docker compose --profile data run --rm --no-deps --entrypoint rm patroni -rf /var/lib/postgresql/pgdata.before-recover
```

## Files

Puts backed-up files back; deletes nothing. On one data node (the other copies it by itself):

```bash
cd ~/ha/data && sudo sh recover.sh files
```

For files deleted or replaced on a given day (kept 30 days): `sudo sh recover.sh files 2026-12-01`

## If it stops

- `no backup can be read`: nothing changed. Check `backup.env` and the internet connection.
- `restore failed`: the old database is still there. **Undo** on that node, then start Patroni on both:

```bash
cd ~/ha/data && sudo docker compose --profile data run --rm --no-deps --entrypoint sh patroni -c 'cd /var/lib/postgresql && rm -rf pgdata && mv pgdata.before-recover pgdata'
```

- `a time` that fails after an earlier recovery: that moment may be on the earlier history. Stop and ask.

## Rebuilding from nothing

If all three VMs are lost you need, from your password manager: `backup.env`, the data and app env
files (or their secrets) and the certificates folder from the laptop. Without the two backup passwords
the backups cannot be read.
