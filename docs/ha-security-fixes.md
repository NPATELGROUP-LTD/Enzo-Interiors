# HA data layer: security fixes

What changes:

| Fix | Before | After |
|---|---|---|
| Certificates | Patroni used etcd's certificate and key | Its own certificate from its own CA; it can no longer see etcd's key or join as an etcd member |
| etcd | Anyone with a certificate could read and write | Users and passwords; Patroni can only touch `/enzo/` |
| Local database logins | No password | Password |
| Sentinel | No password | Password |

Redis, MinIO and the app containers are not changed. Rehearsed on the laptop with three fake nodes, not yet on your VMs. Test data only.

Do the steps in order. **If a check does not match, stop and paste the output (no passwords).**

## 0. Snapshot

In Proxmox take a snapshot of all three VMs named `before-security`. Rollback means restoring all three together.

## 1. Laptop (Git Bash)

```bash
cd ~/enzo-ha-new/infra/ha && R="/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprod/infra/ha" && for f in certs/gen-certs.sh data/docker-compose.yml data/patroni.yml.tpl data/sentinel-start.sh data/enable-etcd-auth.sh data/add-secrets.sh; do tr -d '\r' < "$R/$f" > "$f"; done && echo FILES-OK
```

```bash
DATA1_IP=10.99.0.21 DATA2_IP=10.99.0.22 WITNESS_IP=10.99.0.31 sh certs/gen-certs.sh && sh data/add-secrets.sh env/ha-data-1.env env/ha-data-2.env env/ha-witness.env secrets.env
```

The existing etcd certificates are kept; only the new ones are made. Save the three new values in your password manager:

```bash
grep -E '^(SENTINEL|ETCD_)' secrets.env
```

Copy to the three VMs (it asks for the password several times):

```bash
for pair in ha-data-1:10.20.0.62 ha-data-2:10.20.0.63 ha-witness:10.20.0.61; do n=${pair%:*}; H=neel@${pair#*:}; echo "== $n"; ssh $H 'cp -n ~/ha/data/.env ~/ha/data/.env.before' && scp data/docker-compose.yml data/patroni.yml.tpl data/sentinel-start.sh data/enable-etcd-auth.sh $H:ha/data/ && scp env/$n.env $H:ha/data/.env && scp certs/out/$n/client-ca.crt $(ls certs/out/$n/patroni.* 2>/dev/null) $H:ha/certs/out/$n/ || break; done
```

## 2. Check each VM (changes only file permissions)

On **node1 and node2**:

```bash
cd ~/ha/certs/out/ha-data-* && sudo chown root:999 patroni.key && sudo chmod 640 patroni.key && sudo chmod 644 client-ca.crt patroni.crt && ls -l; cd ~/ha/data && diff <(tr -d '\r' < .env.before) <(tr -d '\r' < .env) | grep -c '^[<>]'
```

On the **witness**:

```bash
sudo chmod 644 ~/ha/certs/out/ha-witness/client-ca.crt && ls -l ~/ha/certs/out/ha-witness; cd ~/ha/data && diff <(tr -d '\r' < .env.before) <(tr -d '\r' < .env) | grep -c '^[<>]'
```

Expect `client-ca.crt` (and on data nodes `patroni.crt`, `patroni.key`) as **files**, and the number `3` (only the three new lines differ).

## 3. etcd, one at a time: witness, node2, node1

All in `~/ha/data`. Witness:

```bash
sudo docker compose --profile witness up -d etcd
```

node2, then node1:

```bash
sudo docker compose --profile data up -d etcd
```

After **each one**, check from node1. All three must be healthy before the next:

```bash
cd ~/ha/data && sudo docker compose --profile data exec etcd etcdctl --endpoints=https://10.99.0.21:2379,https://10.99.0.22:2379,https://10.99.0.31:2379 --cacert=/certs/ca.crt --cert=/certs/node.crt --key=/certs/node.key endpoint health
```

## 4. Patroni: standby first

See which node is `Sync Standby`:

```bash
cd ~/ha/data && sudo docker compose --profile data exec patroni patronictl -c /tmp/patroni.yml list
```

**On the standby:**

```bash
sudo docker compose --profile data up -d --build patroni
```

Wait until the list shows it `Sync Standby` and `streaming` again. Then hand over to it (swap the two names if `ha-data-1` is the standby):

```bash
sudo docker compose --profile data exec patroni patronictl -c /tmp/patroni.yml switchover enzo --leader ha-data-1 --candidate ha-data-2 --force
```

**On the old leader** (now the standby), the same `up -d --build patroni`. Wait for one `Leader` and one `Sync Standby`. The apps may show errors for a few seconds during the handover.

## 5. Turn on etcd access control (node1, once)

Only after step 4 is green on both nodes.

```bash
cd ~/ha/data && sudo -v && sh enable-etcd-auth.sh
```

It ends with `Authentication Enabled`. Wait one minute, then run the Patroni list: still one `Leader`, one `Sync Standby`.

etcd health now needs the root user. It asks for `ETCD_ROOT_PASSWORD`:

```bash
sudo docker compose --profile data exec etcd etcdctl --endpoints=https://10.99.0.21:2379,https://10.99.0.22:2379,https://10.99.0.31:2379 --cacert=/certs/ca.crt --cert=/certs/node.crt --key=/certs/node.key --user root endpoint health
```

**If the database loses its leader here**, turn access control off again and send me the Patroni logs:

```bash
sudo docker compose --profile data exec etcd etcdctl --endpoints=https://10.99.0.21:2379 --cacert=/certs/ca.crt --cert=/certs/node.crt --key=/certs/node.key --user root auth disable
```

## 6. Sentinel: witness, node2, node1

Do all three one after another. Witness:

```bash
sudo docker compose --profile witness up -d sentinel
```

node2, then node1:

```bash
sudo docker compose --profile data up -d sentinel
```

Check on node1. The first must say `NOAUTH`; the second must show `num-slaves` 1 and `num-other-sentinels` 2:

```bash
sudo docker compose --profile data exec sentinel redis-cli -p 26379 ping
```

```bash
sudo docker compose --profile data exec sentinel sh -c 'redis-cli -a "$SENTINEL_PASSWORD" --no-auth-warning -p 26379 sentinel master enzo'
```

## 7. Final check

1. The Dashboard's Cluster card is all green and the site and admin work.
2. This is refused for want of a password:
   ```bash
   sudo docker compose --profile data exec patroni psql -w -U postgres -c 'select 1'
   ```
3. Run the node-off test again (stop one node in Proxmox, check the site, start it, then the other).
4. On each VM delete the old env copy: `rm ~/ha/data/.env.before`
5. Take a snapshot named `secured`.
