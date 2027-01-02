# Operations

Running and deploying yaFPL. Add new operational notes here as sections.

## Prediction files

`task ml:predict` writes `data/predictions/gw{N}_to_gw{M}.csv`. The Go API reads this directory (`-predictions-dir` / `PREDICTIONS_DIR`, default `../../data/predictions`) and caches the built payloads for `CACHE_TTL` (default 10m).

- The players and landing data use the freshest CSV that covers the current GW.
- `GET /api/stats` compares xP with actual points for each finished GW, plus the ongoing GW as a partial week (teams with a finished fixture only). It uses the CSV made *before* each GW, so keep past `gw*_to_gw*.csv` files. The error history grows only from the files you keep.

`data/predictions/` is git-ignored, so the files are runtime data, not source.

## Kubernetes on Azure

Plan and rationale: `.ai/plans/k8s-azure-deployment.md`. Target: `web`, `api` and the daily `ml` CronJob on one k3s node (Standard_B2als_v2, `centralindia`, ~$24/month) in resource group `yafpl`.

- **Architecture.** Traefik (k3s) terminates TLS (cert-manager, Let's Encrypt) and routes to `web:3000`. `web` calls `api:8080` (ClusterIP only). The `api` pod runs an rclone init container and a 5-minute rclone sidecar that copy `predictions` from blob into an `emptyDir`. The `ml` CronJob (03:00 UTC) builds its data in an `emptyDir`, then uploads predictions to blob.
- **State.** Only the prediction CSVs are state, kept in the blob container `predictions` (soft delete on). Everything else is rebuilt. Blob access uses the VM managed identity via IMDS; no keys in git. rclone copies keep file mtimes, which the API needs; do not upload with `az storage blob upload`.
- **Images.** `ghcr.io/koushiksahu/yafpl-{api,web,ml}:<git sha>` (and short 7-char SHA), built by `.github/workflows/ci.yml` on pushes to `master` that touch `src/**`. Packages must be public.

### Provision (Phase 2, by hand)

```bash
az account set --subscription "Visual Studio Enterprise Subscription"
az vm list-skus -l centralindia --size Standard_B2als_v2 --query '[].restrictions'   # expect []
az vm list-usage -l centralindia -o table | grep -i basv2                            # limit >= 2
```

```bash
RG=yafpl LOC=centralindia SA=<unique> DNS=<label> ADMIN_IP=<your-ip>
az group create -n $RG -l $LOC
az storage account create -g $RG -n $SA -l $LOC --sku Standard_LRS --kind StorageV2 \
  --access-tier Hot --allow-blob-public-access false --min-tls-version TLS1_2
az storage account blob-service-properties update -g $RG --account-name $SA \
  --enable-delete-retention true --delete-retention-days 7
SA_ID=$(az storage account show -g $RG -n $SA --query id -o tsv)
az storage container create --account-name $SA -n predictions --auth-mode key
az network public-ip create -g $RG -n yafpl-ip --sku Standard --allocation-method Static --dns-name $DNS
az network nsg create -g $RG -n yafpl-nsg
az network nsg rule create -g $RG --nsg-name yafpl-nsg -n web --priority 100 \
  --protocol Tcp --access Allow --destination-port-ranges 80 443
az network nsg rule create -g $RG --nsg-name yafpl-nsg -n ssh --priority 110 \
  --protocol Tcp --access Allow --destination-port-ranges 22 --source-address-prefixes $ADMIN_IP/32
az vm create -g $RG -n yafpl-vm --image Ubuntu2404 --size Standard_B2als_v2 \
  --storage-sku StandardSSD_LRS --os-disk-size-gb 32 --admin-username azureuser --generate-ssh-keys \
  --public-ip-address yafpl-ip --nsg yafpl-nsg --assign-identity '[system]'
VM_ID=$(az vm show -g $RG -n yafpl-vm --query identity.principalId -o tsv)
az role assignment create --assignee-object-id $VM_ID --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" --scope $SA_ID
ME=$(az ad signed-in-user show --query id -o tsv)   # for the Phase 3 seed
az role assignment create --assignee-object-id $ME --assignee-principal-type User \
  --role "Storage Blob Data Contributor" --scope $SA_ID
```

No NSG rule for 6443: the Kubernetes API is never public. Create a budget alert in the portal (Cost Management → Budgets, $30/month, alerts at 80% and 100%).

On the VM (`ssh azureuser@<label>.centralindia.cloudapp.azure.com`), install k3s and cert-manager with pinned versions:

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=<pinned> sh -s - \
  --disable metrics-server --disable local-storage --write-kubeconfig-mode 600
sudo k3s kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/<pinned>/cert-manager.yaml
```

To use `kubectl` from this machine, copy `/etc/rancher/k3s/k3s.yaml`, set `server:` to `https://127.0.0.1:6443`, and run `ssh -L 6443:127.0.0.1:6443 azureuser@<label>.centralindia.cloudapp.azure.com`.

### Seed history (once)

Upload the local prediction history with mtimes kept (uses your `az login`):

```bash
STORAGE_ACCOUNT=<storage-account> task k8s:seed
```

### Deploy

Production deploys run via `.github/workflows/cd.yml` (daily at `04:30 UTC` or on demand) using Azure OIDC and Azure VM Run Command on `yafpl-vm`. For a local deploy over an SSH tunnel:

```bash
task k8s:deploy TAG=<sha>
kubectl -n yafpl create job --from=cronjob/ml ml-manual   # optional: run the ML job once
```

`deploy/k8s/deploy.sh` renders a temporary kustomize copy with `TAG` (without modifying `deploy/k8s/kustomization.yaml`), waits if the daily `ml` CronJob is running, applies manifests, verifies `api` and `web` rollouts, and rolls back only deployments whose revision increased if a rollout fails.

### Teardown

Never run `az group delete -n yafpl`: it deletes the storage account and the prediction history. To stop compute spend, delete the VM resources one by one and keep the storage account:

```bash
az vm delete -g $RG -n yafpl-vm --yes
az disk delete -g $RG -n <os-disk-name> --yes
az network nic delete -g $RG -n <nic-name>
az network public-ip delete -g $RG -n yafpl-ip
az network nsg delete -g $RG -n yafpl-nsg
```

To pause instead, run `az vm deallocate -g $RG -n yafpl-vm`; the IP and disk keep costing ~$6.30/month, and `az vm start` resumes k3s and the manifests. Re-creating after a delete uses the provision commands above (skip the storage account and seed steps) and then deploy; no re-seed is needed.

### Cost controls

- Budget alert at $30/month (see above).
- Do not enable Container Insights, Managed Prometheus or Defender for Containers; Log Analytics ingestion would cost more than the node.
- Application Insights (`yafpl-appinsights`) is backed by Log Analytics workspace `yafpl-law` (`PerGB2018`) with **30-day retention** and a **`0.1 GB/day` hard daily cap** (≤ 3.1 GB/month), staying strictly within Azure Monitor's 5 GB/month free ingestion grant.
- Expected cost: ~$0.80/day once running ($0/month extra for Application Insights).

### Application Insights (DAU / MAU telemetry)

Minimal page-view-only browser telemetry is enabled in production via `APPINSIGHTS_CONNECTION_STRING` in `deploy/k8s/config.yaml` (`ConfigMap/web`), read at runtime by `src/web/app/layout.tsx` and passed to `src/web/components/Telemetry.tsx` (disabled when unset in local dev/CI). Only clean route paths (`PageviewData`) are logged for DAU/MAU calculation; AJAX, fetch, exception, and performance auto-tracking are disabled.

- **Log Analytics workspace:** `yafpl-law` (RG `yafpl`, `centralindia`, `PerGB2018`, 30-day retention, `0.1 GB/day` daily quota cap).
- **Application Insights:** `yafpl-appinsights` (RG `yafpl`, `centralindia`, workspace-based on `yafpl-law`).
- **Workbook:** `yaFPL Usage & Telemetry Overview` (linked to `yafpl-appinsights` under **Monitoring → Workbooks**), showing rolling DAU/WAU/MAU, stickiness (`DAU / MAU`), new vs. returning users, route popularity, country/OS/browser breakdowns, and daily ingestion volume vs. the `100 MB/day` cap.

### k3s upkeep

- Roughly 30 minutes a month: bump the pinned `INSTALL_K3S_VERSION` (re-run the install command on the VM, then `kubectl get nodes`), and bump cert-manager a few times a year.
- Patch releases roughly monthly; one minor upgrade at least once a year. Do not skip minors.
- OS security patches are automatic (`unattended-upgrades`); reboot by hand for kernel updates. A reboot takes the site down for 1-2 minutes.

## CI/CD

### Pull Requests and Publishing (`.github/workflows/ci.yml`)

- Every PR to `master` runs path-filtered component checks (`api`, `web`, `ml`, `k8s`) in parallel, build-checks Docker images for changed services without pushing, and reports a single `ci` status check for branch protection.
- Pushing new commits to a PR cancels in-progress runs for that PR.
- Merges to `master` run CI and publish an atomic 3-image set (`yafpl-api`, `yafpl-web`, `yafpl-ml`) to GHCR tagged with the full 40-char git commit SHA. `master` publishes queue rather than cancel.

### Daily and On-Demand Deployments (`.github/workflows/cd.yml`)

- **Daily schedule:** Runs at `04:30 UTC` (`10:00 IST`, `04:30 GMT / 05:30 BST`, `05:30 CET / 06:30 CEST`), 90 minutes after the `03:00 UTC` ML CronJob, deploying the newest `master` commit with all 3 images in GHCR.
- **On-demand deploy or rollback:**
  ```bash
  # Deploy latest published master release
  gh workflow run cd.yml

  # Deploy or roll back to a specific full 40-char commit SHA
  gh workflow run cd.yml -f version=<sha>

  # Roll back both images and Kubernetes manifests to an earlier ref
  gh workflow run cd.yml -f version=<sha> -f manifest_ref=<ref>
  ```
- Before contacting Azure, `deploy/k8s/resolve-version.sh` validates the 40-char commit SHA (or picks the newest published `master` commit) and verifies all 3 images exist in GHCR.
- Production deploys serialize (`deploy-production` concurrency group, no cancellation) and end with HTTPS `GET` smoke checks on `/` and `/players` expecting HTTP `200`.

### Auth and Deployment Wiring

- **GitHub OIDC -> Azure:** `cd.yml` runs in the GitHub `production` environment (restricted to `master`) with `id-token: write`. GitHub mints an OIDC token with subject `repo:KoushikSahu@39738439/yaFPL@928500038:environment:production`, which Azure exchanges via federated credential `github-production` on user-assigned Managed Identity `yafpl-github-cd` (resource group `yafpl`).
- **Environment variables:** The `production` environment stores non-secret identifiers `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID`; no static Azure credentials are stored in GitHub.
- **Least-privilege VM access:** `yafpl-github-cd` holds custom role `yaFPL VM Run Command` (`Microsoft.Compute/virtualMachines/read` and `Microsoft.Compute/virtualMachines/runCommand/action`), scoped only to `yafpl-vm`.
- **Branch protection:** `master` requires the `ci` status check to pass before merge.
