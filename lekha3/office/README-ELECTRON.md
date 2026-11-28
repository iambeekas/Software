# Lekha Accounting — Windows desktop build

The desktop application wraps the existing Express application in Electron. It does not replace or modify the accounting engine, document workflows, reports, licensing checks, or SQLite schema.

## Development

Requirements:
- Windows 10/11 x64 (for the Windows installer)
- Node.js 20 or later (LTS recommended)
- npm

From this directory (`lekha3/office`):

```powershell
npm install
npm test
npm run electron:dev
```

The existing browser/server workflow remains available:

```powershell
npm start
```

Do not run the desktop app and the standalone server simultaneously on the same port.

## Build the Windows installer

On a Windows x64 machine:

```powershell
npm install
npm test
npm run build:win
```

The NSIS installer is written to `dist/Lekha-Accounting-Setup-3.0.0.exe`.

The installer is per-user by default and offers an installation-directory choice. It creates Start Menu and Desktop shortcuts. Native `better-sqlite3` is rebuilt for Electron and unpacked from ASAR.

## Data and configuration

The desktop build stores its default data outside the installation directory, in Electron's per-user application data directory:

`%APPDATA%\Lekha Accounting\data\`

That directory contains `system.db`, `companies\`, and `backups\`. Reinstalling or updating the application does not overwrite this data. The NSIS uninstall configuration does not remove application data.

Optional desktop configuration is read from:

`%APPDATA%\Lekha Accounting\lekha.config`

For example:

```ini
PORT=8080
# DATA_DIR=D:\LekhaData
LICENCE_SERVER=https://your-licence-server.example
```

Only set `DATA_DIR` if you intentionally want to store the database somewhere else. Environment variables take precedence over values in the config file. The existing `lekha.config` in the office folder continues to be used when running the development build.

### Existing data migration

The desktop build does not automatically move or delete an existing `office/data` folder. Before first launch, stop the old server and make a verified backup. Copy the complete contents of the old `office/data` directory (including `system.db`, `companies`, and `backups`) into:

`%APPDATA%\Lekha Accounting\data\`

If you have configured a custom `DATA_DIR`, keep using that same directory instead. Do not copy a live SQLite database while the old server is running. Retain the original backup until the migrated installation has been checked.

## Local network access

The desktop process starts the same Express app and binds it to `0.0.0.0`, so other devices on the same trusted LAN can continue using the browser interface at the host PC's LAN address, for example `http://192.168.1.20:8080`.

Allow inbound TCP port 8080 on **Private** networks in Windows Defender Firewall if Windows prompts or LAN devices cannot connect. If you change `PORT`, update the firewall rule and the URL accordingly. Use only on a trusted local network; the current service is plain HTTP and should not be exposed directly to the public internet.

## Operational notes

- Keep the host PC powered on and connected to the LAN while other users are working.
- Back up the data directory regularly and test restore procedures.
- Avoid running multiple Lekha server instances against the same data directory.
- Close Lekha normally so SQLite databases can shut down cleanly.
- Test licensing connectivity, backup/restore, and LAN access in the target environment before rollout.
- The installer is unsigned unless a Windows code-signing certificate is configured separately; Windows may show a publisher warning.

## Build the Windows installer on GitHub (no local C++ tools required)

The repository includes a GitHub Actions workflow at `.github/workflows/lekha-windows-build.yml`. It runs on pushes to the Electron feature branch, pull requests targeting `main`, and manual dispatch.

To use it:

1. Open the repository's **Actions** tab on GitHub.
2. Select **Build Lekha Windows installer**.
3. Open the latest successful run for the Electron branch or pull request.
4. Under **Artifacts**, download `Lekha-Accounting-Windows-Installer`.
5. Extract the artifact ZIP to obtain `Lekha-Accounting-Setup-3.0.0.exe`.

The Windows GitHub-hosted runner provides the C++ build environment needed by `better-sqlite3`. The workflow runs the existing Node test suite, rebuilds the native module for Electron, builds the NSIS installer, and uploads the installer as a 14-day artifact. A successful workflow build does not replace testing the installed application on the target Windows PC.
