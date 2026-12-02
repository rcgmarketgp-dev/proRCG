# RCG Machine Manager (مدیریت ماشین‌آلات RCG)

Streamlined, bilingual (Persian RTL / English LTR) machinery inventory, overhaul gallery, and sales sharing web app powered by React, TypeScript, Tailwind CSS, Google Sheets, and Google Drive.

## Features
- **Google Sheets Database (`RCG Machines DB`)**: Stores machine records (`Machines` tab) and dynamic columns + custom statuses (`Config` tab).
- **Google Drive Image Folders (`RCGapp`)**: Automatically organizes each machine into `RCGapp/<Machine Model>/Before Overhaul` and `After Overhaul`, plus `RCGapp/Backups`.
- **Offline Cache (IndexedDB)**: Works offline and syncs pending changes when connectivity returns.
- **Dashboard & Catalog**: Live KPIs, Recharts analytics, Card & Table views, inline status updates, multi-select bulk actions, Excel/CSV import (SheetJS) & export.
- **Step-by-Step Share Wizard**: Formatted message templates, Canvas brochure collage, printable PDF spec sheet, and public Drive links (with explicit confirmation).
- **Customizability**: Light/Dark/System themes, 5 color accents, 3 workspace layouts (Sidebar, Top-Nav, Compact Mobile), dynamic column & status managers.

## Google Cloud & OAuth Setup (Standalone Deployment)
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable **Google Sheets API** and **Google Drive API** under **APIs & Services → Library**.
3. Configure the **OAuth consent screen** (External or Internal), add your app name, support email, and test users if in Testing mode.
4. Add scopes:
   - `https://www.googleapis.com/auth/spreadsheets`
   - `https://www.googleapis.com/auth/drive.file`
5. Create an **OAuth 2.0 Client ID** (Web application) and add your local (`http://localhost:3000`) and production URLs under **Authorized JavaScript origins**.
6. Configure Firebase Authentication (Google provider) in `firebase-applet-config.json` (automatically provisioned in AI Studio).

## Build & Run
```bash
npm install
npm run dev
npm run build
```
