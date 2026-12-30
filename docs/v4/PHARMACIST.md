# Pharmacist V4

From the repository root, run npm ci and npm run demo:pharmacist:v4. Open the loopback URL printed by the demo and sign in with the synthetic phone number and terminal OTP. The private replica set is discarded on exit. The normal V3 demo leaves V4 off.

Open **Community queue → Donation screening**. Select **Sealed training pack**, claim it, inspect the batch, expiry, storage and policy checks, then record the screening decision. Use **Uncertain training pack** to record a quarantine. Approval here changes the collection workflow only. Custody, partner receipt and non-tax acknowledgement have separate transitions. Verify these in the V4 integration suite.

Incoming prescriptions open the existing governed order review. The queue excludes provisional training prescriptions. AYUSH proposals stay suspended until pharmacist review and independent admin publication. An insurer can retrieve released evidence only through the signed partner interface and a current patient grant. No pharmacy button can settle a claim. To test both portal UIs, use the private-admin branch and run npm run test:community:v4:browser with PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH pointing to Chromium.

Use npm run test:community:v4 for Mongo-backed integration tests. MONGOMS_SYSTEM_BINARY can point to a local MongoDB 7 executable. Each portal demo uses its own synthetic database. A shared development deployment uses the same migrated replica set across the facades.
