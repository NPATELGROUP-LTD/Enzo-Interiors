# HA backups to Cloudflare R2

Encrypted database backups with point-in-time recovery (pgBackRest) and an encrypted copy of the
uploaded files (rclone). Kept 30 days. Run once a day by whichever node is the database leader.
Stop at the first step that does not match, and paste the output without keys or passwords.

## 1. Fill in backup.env (laptop, Git Bash)

```bash
cp "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprod/infra/ha/data/backup.env.example" ~/enzo-ha-new/infra/ha/backup.env && notepad ~/enzo-ha-new/infra/ha/backup.env
```

Fill in five blank lines:

| Line | Value |
|---|---|
| `PGBACKREST_REPO1_S3_ENDPOINT` | the bucket's S3 endpoint **host only** (no `https://`, no `/enzo-ha-backups`) |
| `PGBACKREST_REPO1_S3_KEY` | R2 access key ID |
| `PGBACKREST_REPO1_S3_KEY_SECRET` | R2 secret access key |
| `PGBACKREST_REPO1_CIPHER_PASS` | output of `openssl rand -hex 32` |
| `BACKUP_FILES_PASSWORD` | output of a second `openssl rand -hex 32` |

**Save the whole file in your password manager.** Without the two passwords the backups cannot be read.

## 2. Copy to node1 and node2 (laptop, Git Bash)

```bash
cd "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprod/infra/ha/data"
for H in neel@10.20.0.62 neel@10.20.0.63; do
  scp docker-compose.yml backup.sh restore-test.sh files-remote.sh $H:ha/data/
  scp ~/enzo-ha-new/infra/ha/backup.env $H:ha/data/
done
```

Then on **node1 and node2**:

```bash
cd ~/ha/data && sed -i 's/\r$//' docker-compose.yml backup.sh restore-test.sh files-remote.sh backup.env && chmod 600 backup.env && ls -l backup.env
```

## 3. Give Patroni the settings (one node at a time)

Find the **standby**:

```bash
cd ~/ha/data && sudo docker compose --profile data exec patroni patronictl -c /tmp/patroni.yml list
```

On the **standby**:

```bash
cd ~/ha/data && sudo docker compose --profile data up -d --no-build patroni && sleep 40 && sudo docker compose --profile data exec patroni patronictl -c /tmp/patroni.yml list
```

When it shows `Sync Standby`, `streaming`, run the same command on the **other node**. The leader moves
to the first node; a few seconds of errors are expected. Both nodes must have this step done before step 4.

## 4. Switch archiving on (on the current leader, once)

```bash
cd ~/ha/data
P='sudo docker compose --profile data exec patroni'
$P patronictl -c /tmp/patroni.yml edit-config --force --pg archive_mode=on --pg 'archive_command=pgbackrest archive-push %p' --pg archive_timeout=900
sleep 15 && $P patronictl -c /tmp/patroni.yml restart enzo --force
sleep 20 && $P sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" pgbackrest --log-level-console=info stanza-create && PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" pgbackrest --log-level-console=info check'
```

The last line must end `check command end: completed successfully`.

**If it fails, switch archiving off again**, or the database keeps every log until the disk fills:

```bash
$P patronictl -c /tmp/patroni.yml edit-config --force --pg archive_mode=off && sleep 15 && $P patronictl -c /tmp/patroni.yml restart enzo --force
```

## 5. First backup (on the leader)

```bash
cd ~/ha/data && sudo sh backup.sh full
```

Must end `BACKUP OK`.

## 6. Test the restore (on the leader)

```bash
cd ~/ha/data && sudo sh restore-test.sh
```

Must show row counts, `DATABASE RESTORE OK`, `0 differences found` for both buckets and `FILES CHECK OK`.
It restores into a throwaway volume and removes it; the running database is not touched.

## 7. Daily timer (node1 **and** node2)

```bash
printf '%s\n' '[Unit]' 'Description=Enzo off-site backup' 'After=docker.service' '[Service]' 'Type=oneshot' "ExecStart=/bin/sh $HOME/ha/data/backup.sh" | sudo tee /etc/systemd/system/enzo-backup.service >/dev/null
printf '%s\n' '[Unit]' 'Description=Daily Enzo backup' '[Timer]' 'OnCalendar=*-*-* 02:30' 'Persistent=true' '[Install]' 'WantedBy=timers.target' | sudo tee /etc/systemd/system/enzo-backup.timer >/dev/null
sudo systemctl daemon-reload && sudo systemctl enable --now enzo-backup.timer && sudo systemctl start enzo-backup.service && sudo journalctl -u enzo-backup -n 5 --no-pager
```

The leader ends `BACKUP OK`; the standby says `standby: the leader takes the backup`.

## 8. Failure alerts

Copy the new script (laptop, Git Bash):

```bash
cd "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprod/infra/ha/data" && for H in neel@10.20.0.62 neel@10.20.0.63; do scp backup.sh $H:ha/data/; done
```

Then on **node1 and node2**:

```bash
cd ~/ha/data && sed -i 's/\r$//' backup.sh && sudo sh backup.sh test-alert
```

It must end `alert accepted by the API`, and an email `[Enzo][ERROR] Test: backup alerts from ... work`
should arrive in that node's mail catcher. Accepted but no email: set a recipient in Settings > Alerts
and keep "errors" switched on.

You are emailed when a run fails, and when the standby finds no database backup newer than 36 hours.
The email names the source as "Public website" (it uses that door); the line "Where: backup" tells it apart.
Not covered: both nodes down (outside monitoring has to catch that), and an API that is down on the node
raising the alert.

## Check monthly

On the leader:

```bash
cd ~/ha/data && sudo systemctl status enzo-backup --no-pager | head -5; sudo docker compose --profile data exec patroni pgbackrest info
```

The newest backup should be from last night.

## Recovering for real

Do not improvise on the live cluster. `restore-test.sh` shows the restore command and settings; a real
recovery also has to stop Patroni on both nodes, clear the cluster record in etcd and restore onto one
node. That procedure is not written or rehearsed yet. Deleted or replaced files are under
`files:deleted/<date>/` for 30 days.
