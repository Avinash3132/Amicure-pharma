"""Package pharmacist source plus its existing shared backend; exclude consumer UI and secrets."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
output = Path(os.environ.get('PHARMACIST_ZIP_PATH', str(root.parent / 'Amicure_Pharmacist_Portal.zip'))).resolve()
files = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=root).decode().split('\0')
folders = ('docs/v4/', 'apps/pharmacist/', 'server/', 'shared/', 'docs/pharmacist/', 'docs/PHASE-REPORTS/', 'docs/v2/', 'deploy/pharmacist/')
exact = {'scripts/community-v4-fixtures.ts','tsconfig.json', 'vitest.config.ts', '.eslintrc.cjs', '.eslintrc.js', '.gitignore', 'scripts/pharmacist-server.ts', 'scripts/pharmacist-v3-demo.ts', 'scripts/pharmacist-v3-browser.ts', 'scripts/migrate-pharmacy-accounts.ts', 'scripts/pharmacist-browser-smoke.ts', 'scripts/check-boundaries.mjs', 'scripts/aggregate-pharmacy-shortages.ts', 'scripts/package-pharmacist.py'}
with tempfile.TemporaryDirectory(prefix='amicure-pharmacist-package-') as temporary:
    staging = Path(temporary) / 'Amicure_Pharmacist_Portal'
    staging.mkdir()
    for name in sorted(set(files)):
        source = root / name
        if not name or not source.is_file() or not (name.startswith(folders) or name in exact):
            continue
        if name.startswith('docs/PHASE-REPORTS/') and not Path(name).name.startswith('v2-pharmacist-'):
            continue
        if any(part in {'node_modules', 'dist', 'uploads', '.git'} for part in Path(name).parts) or Path(name).name.startswith('.env'):
            continue
        destination = staging / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
    manifest = json.loads((root / 'package.json').read_text())
    manifest['name'] = 'amicure-pharmacist-kit'
    manifest['workspaces'] = ['apps/pharmacist', 'server', 'shared']
    manifest['scripts'] = {
        'demo:pharmacist:v4': manifest['scripts']['demo:pharmacist:v4'],
        'test:community:v4':manifest['scripts']['test:community:v4'],
        'demo:pharmacist:v3': manifest['scripts']['demo:pharmacist:v3'],
        'test:pharmacist:v3:browser': manifest['scripts']['test:pharmacist:v3:browser'],
        'test:pharmacist:v3': 'vitest run server/src/modules/v3/pharmacist',
        'build:shared': 'tsc --project shared/tsconfig.json',
        'build:pharmacist': 'npm run build --workspace @amicure/pharmacist',
        'build:server': 'tsc --project server/tsconfig.json',
        'build': 'npm run build:shared && npm run build:server && npm run build:pharmacist',
        'dev:pharmacist': 'npm run dev --workspace @amicure/pharmacist',
        'dev:pharmacist-api': 'node --import tsx scripts/pharmacist-server.ts',
        'pharmacist:migrate': 'node --import tsx scripts/migrate-pharmacy-accounts.ts',
        'pharmacist:shortages': 'node --import tsx scripts/aggregate-pharmacy-shortages.ts',
        'test:pharmacist': 'vitest run server/src/modules/v2/pharmacist',
        'test:pharmacist:browser': 'node --import tsx scripts/pharmacist-browser-smoke.ts',
        'typecheck': 'npm run build:shared && tsc --project server/tsconfig.json --noEmit && npm run typecheck --workspace @amicure/pharmacist',
        'lint': 'eslint server shared apps/pharmacist --ext .ts,.tsx',
    }
    (staging / 'package.json').write_text(json.dumps(manifest, indent=2) + '\n')
    # Preserve exact existing resolutions; only omit the consumer workspace, which is not shipped.
    lock = json.loads((root / 'package-lock.json').read_text())
    lock['name'] = manifest['name']
    lock['packages'][''] = {key: value for key, value in manifest.items() if key in {'name', 'version', 'license', 'workspaces', 'dependencies', 'devDependencies', 'engines'}}
    for key in list(lock['packages']):
        if key in {'client', 'apps/admin'} or key.startswith(('client/', 'apps/admin/')) or (lock['packages'][key].get('link') and lock['packages'][key].get('resolved') in {'client', 'apps/admin'}):
            del lock['packages'][key]
    (staging / 'package-lock.json').write_text(json.dumps(lock, indent=2) + '\n')
    (staging / 'README.md').write_text("""# Amicure Pharmacist Portal — source kit

Read **docs/pharmacist/V3.md** for the training workflow, the V2 baseline and the feature matrix.
Run `npm ci` followed by `npm run demo:pharmacist:v3` to start the local V3 training workspace.
Open http://localhost:5174/prescription-review and use the training login printed in the terminal.

For the existing V2 deployment see **docs/pharmacist/README.md**.
This kit contains apps/pharmacist and the required existing server/shared source.
Consumer and admin frontends are excluded. Use the SAME shared database and domain
services as the consumer portal; do not create a disconnected production backend.

Run `npm ci`, `npm run build`, configure `.env.pharmacist` from
`deploy/pharmacist/env.example`, then run `npm run dev:pharmacist-api` and
`npm run dev:pharmacist` in separate terminals. Real SMS/private-storage adapter
binding is still required; environment keys alone are insufficient. There are no
default passwords or OTPs. Emergency/rider/partial-order/refund integrations and
production staging are pending. See docs/pharmacist/VALIDATION.md for actual checks.

Private admin credential approval uses the existing private-admin backend handoff;
this ZIP does not contain the admin website. Full repository integration additionally
includes the consumer frontend and its tests. No production secrets or patient data
are included. Git branch history is supplied separately if a push is unavailable.
""")
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(staging.rglob('*')):
            if path.is_file():
                archive.write(path, path.relative_to(staging.parent))
print(output)
print(f'{output.stat().st_size:,} bytes')
