# Operator runbook

## Before exposing the workspace

Verify private DNS, VPN/access proxy policy, the API bind address, HTTPS, trusted proxy CIDRs and explicit Host mapping. Test from an unauthorized network: both the static admin application and all admin API paths must be inaccessible. Verify that the public consumer process is pinned to customer mode. `ADMIN_PRIVATE_INGRESS=confirmed` is only an assertion; it cannot configure infrastructure.

Use an authorized nonproduction shared replica-set database first. Establish one super admin through the one-time CLI invitation, enroll independently controlled additional super admins, save recovery codes securely and test suspension/revocation. Do not create credentials in a migration or seed file. Database access should use separate least-privilege credentials for the admin process while pointing to the same database.

## Review and finance handling

A pharmacy approval requires actual licence evidence checked outside this application; the checkbox records the human attestation. Keep patient information out of reasons and provenance notes. Pharmacy suspension disables associated legacy staff; do not automatically reactivate staff when a pharmacy is reapproved.

Refund, cancellation and escalation buttons only record review requests. Follow up through the owning service/operator; do not change Mongo balances or delivery state manually to imitate execution. Provider comparison records discrepancies; it does not repair either ledger. Resolve provider configuration and domain execution dependencies before claiming a complete finance workflow.

## Incident and session response

Suspend a compromised admin using a different super admin; all active sessions are revoked and live account checks deny existing access tokens. Use Access & security to revoke your own other sessions. Recovery needs two different other active super admins and invalidates existing password/TOTP/session access. Old invitations expire; the reset invitation expires in one hour. No support bypass is included.

For an ingress incident, close the private proxy/firewall route immediately, stop the admin process, preserve database/audit records and investigate. Consumer/domain workers operate separately. Rotate signing keys and invalidate sessions according to an approved incident procedure. Encryption-key rotation needs planned re-encryption or controlled reenrollment; replacing the key blindly locks out every TOTP account.

## Data retention and rollback

Audit is append-only through this application. Database administrators can still edit storage; immutable offsite retention is a deployment control, not guaranteed by a Mongoose hook. Choose and approve record-specific retention/backup policies before launch. Session/rate-counter TTL cleanup is automatic; financial-review and idempotency records deliberately have no short expiry that could replay actions.

Rollback the private frontend/API to the previous artifact or turn the admin ingress off. Do not drop the additive `V2Admin*` collections, receipts or shared audit records. Avoid destructive migrations; back up the shared database and test restore in isolation. This branch does not migrate consumer accounts or commerce collections.

## Deployment evidence still required

Capture public-network rejection, TLS/private-proxy configuration, roles/session controls, restore results, real provider comparisons, accessibility/device review and dependency remediation evidence. No medical/legal compliance claim is made by this implementation. Keep all blocked rollout flags disabled until the responsible owners approve their services and rules.
