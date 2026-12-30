"""Package admin source plus its existing shared backend; exclude consumer UI and secrets."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
output = Path(os.environ.get('ADMIN_ZIP_PATH', str(root.parent / 'Amicure_Private_Admin_Portal.zip'))).resolve()
files = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=root).decode().split('\0')
folders = ('docs/v4/', 'apps/admin/', 'server/', 'shared/', 'docs/admin/', 'docs/v2/', 'docs/v3/', 'services/clinical-ocr/', 'deploy/admin/')
exact = {'scripts/community-v4-fixtures.ts','scripts/admin-health-access.ts', 'scripts/admin-v3-browser.ts', 'scripts/admin-v3-demo.ts', 'scripts/healthcare-ocr-worker.ts', 'tsconfig.json', 'vitest.config.ts', '.eslintrc.cjs', '.eslintrc.js', '.gitignore', 'scripts/admin-server.ts', 'scripts/create-admin.ts', 'scripts/admin-browser-smoke.ts', 'scripts/check-boundaries.mjs', 'scripts/package-admin.py'}
with tempfile.TemporaryDirectory(prefix='amicure-admin-package-') as temporary:
    staging = Path(temporary) / 'Amicure_Private_Admin_Portal'
    staging.mkdir()
    for name in sorted(set(files)):
        source = root / name
        if not name or not source.is_file() or not (name.startswith(folders) or name in exact):
            continue
        if any(part in {'node_modules', 'dist', 'uploads', '.git', '__pycache__'} for part in Path(name).parts) or Path(name).name.startswith('.env'):
            continue
        destination = staging / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
    manifest = json.loads((root / 'package.json').read_text())
    manifest['name'] = 'amicure-private-admin-kit'
    manifest['workspaces'] = ['apps/admin', 'server', 'shared']
    manifest['scripts'] = {
        'build:shared': 'tsc --project shared/tsconfig.json',
        'build:admin': 'npm run build --workspace @amicure/admin',
        'build:server': 'tsc --project server/tsconfig.json',
        'build': 'npm run build:shared && npm run build:server && npm run build:admin',
        'dev:admin': 'npm run dev --workspace @amicure/admin',
        'dev:admin-api': 'node --import tsx scripts/admin-server.ts',
        'admin:bootstrap': 'node --import tsx scripts/create-admin.ts',
        'test:admin': 'vitest run server/src/modules/v2/admin',
        'test:admin:browser': 'node --import tsx scripts/admin-browser-smoke.ts',
        'typecheck': 'npm run build:shared && tsc --project server/tsconfig.json --noEmit && npm run typecheck --workspace @amicure/admin',
        'lint': 'eslint server shared apps/admin --ext .ts,.tsx',
    }
    for key in ['demo:admin:v4','test:community:v4','test:admin:v3:browser','demo:admin:v3','admin:health-access','test:healthcare:v3','healthcare:ocr','migrate']:
        manifest['scripts'][key] = json.loads((root / 'package.json').read_text())['scripts'][key]
    (staging / 'package.json').write_text(json.dumps(manifest, indent=2) + '\n')
    # Preserve exact existing resolutions; only omit the consumer workspace, which is not shipped.
    lock = json.loads((root / 'package-lock.json').read_text())
    lock['name'] = manifest['name']
    lock['packages'][''] = {key: value for key, value in manifest.items() if key in {'name', 'version', 'license', 'workspaces', 'dependencies', 'devDependencies', 'engines'}}
    for key in list(lock['packages']):
        if key in {'client','apps/pharmacist'} or key.startswith(('client/','apps/pharmacist/')) or (lock['packages'][key].get('link') and lock['packages'][key].get('resolved') in {'client','apps/pharmacist'}):
            del lock['packages'][key]
    (staging / 'package-lock.json').write_text(json.dumps(lock, indent=2) + '\n')
    (staging / 'README.md').write_text('''# Amicure Private Admin Portal — source kit

Start with **docs/admin/V3.md**. Run the synthetic, loopback-only V3 demo with npm ci followed by npm run demo:admin:v3. This kit contains apps/admin and the required existing
server/shared code. The consumer frontend is excluded. Use the same shared database; do not
create an unrelated production backend/database. Existing consumer/domain workers remain
responsible for their services. Private infrastructure must be configured separately.

Run `npm ci`, `npm run build`, configure `.env.admin` from `deploy/admin/env.example`, then
`npm run dev:admin-api` and `npm run dev:admin` in separate terminals. Bootstrap instructions
and unresolved release gates are in docs/admin. No secrets or default credentials are supplied.

The repository has additional consumer tests and CI not included in this reduced source kit.
''')
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(staging.rglob('*')):
            if path.is_file():
                archive.write(path, path.relative_to(staging.parent))
print(output)
print(f'{output.stat().st_size:,} bytes')
