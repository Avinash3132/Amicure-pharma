# Git handoff

Local branch: `feature/pharmacist-portal` in `Avinash3132/Amicure-pharma`.

The branch builds on the preceding local private-admin/shared-foundation commit `ee6d9a744691ff67c1c408fcdf2c4db27bdbfeec`. The public base observed on GitHub is `master` at `3181fe491d34e1ddf96278a590cb5c671d703022`. It therefore carries the admin foundation as an ancestor; it does not overwrite the consumer frontend or create a second commerce database. The separate source ZIP excludes other portal frontends but includes required shared backend source.

If GitHub write access is unavailable, a companion Git bundle preserves both commits relative to that public base. To publish from your authenticated checkout, place the bundle beside your repository and run:

```sh
git fetch origin
git bundle verify ../Amicure_Pharmacist_Branch.bundle
git fetch ../Amicure_Pharmacist_Branch.bundle feature/pharmacist-portal:feature/pharmacist-portal
git switch feature/pharmacist-portal
git push -u origin feature/pharmacist-portal
```

Use a clean checkout. If a branch with that name already exists locally or remotely, inspect its history before importing; do not force-push over someone else's work. A ZIP is a source handoff, not a Git history archive. The bundle preserves the history and shared ancestor.
