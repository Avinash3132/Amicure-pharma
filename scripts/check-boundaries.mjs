import { readFileSync, readdirSync } from "node:fs";
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((x) =>
    x.isDirectory() ? files(`${dir}/${x.name}`) : [`${dir}/${x.name}`],
  );
}
const errors = [];
for (const file of files("apps/admin/src")) {
  if (!/\.(tsx?|css)$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  if (
    /(?:from|import\s*\()\s*["'][^"']*(?:client\/|server\/|pharmacist\/|rider\/)/.test(
      text,
    )
  )
    errors.push(`${file}: imports another portal or backend`);
  if (/localStorage\.setItem\([^)]*(?:token|password|secret)/i.test(text))
    errors.push(`${file}: persists credentials`);
}
const router = readFileSync("client/src/router/index.tsx", "utf8");
if (/path:\s*["']\/admin|import.*Admin.*Page/.test(router))
  errors.push("Consumer router still includes admin pages");
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    "Portal import, credential storage and public route boundaries passed.",
  );
