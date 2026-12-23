# MedBox QR Generation

The QR module has a FastAPI backend and a separate Vite-served HTML/JavaScript frontend. The backend persists users and QR records in the project's `db.sqlite3` SQLite file. The frontend is plain JavaScript; no React framework is required.
 
## Set up on Windows

From `D:\MedboxQR`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Start the API in the first terminal:

```powershell
cd D:\MedboxQR
python -m uvicorn backend.app.main:app --reload --reload-dir backend --host 127.0.0.1 --port 8000
```

Open the frontend at `http://127.0.0.1:5173`. Vite proxies `/api` requests to `http://127.0.0.1:8000`.

## Built-in login

The backend creates this account at startup: username `admin`, password
`MedBox@12345` (set in `backend/app/config.py`). It is for local development
only. Before deploying, set `MEDBOX_DEFAULT_PASSWORD` to an empty string and
delete any `admin` account already in the database.

## Create a pharmacist login

There is no public signup page. Create an authorized pharmacist account from
the project root after installing the backend dependencies:

```powershell
python -m backend.app.cli create-pharmacist --username pharmacist
```

The CLI prompts for a password and confirmation; use at least 12 characters.
Use the same username when signing in. For example, to create the account
`gazala bano`, pass `--username "gazala bano"`.

## Using the app

- **Dashboard:** every QR code you generated, with a filter by ID or medicine
  name, details status and date.
- **Generate:** choose width and height (10-200 mm) and select Submit. Each
  code has a unique ID and can be downloaded as SVG or PNG, or printed at 100%
  scale.
- **Scan:** scan a generated code with the camera, upload its image, or pick it
  from the list, then fill in the medicine details.

The QR code holds only `MEDBOX:QR:<id>`. Medicine details are stored in the
database and are visible only to the pharmacist who created the code.

For deployment, set `MEDBOX_SESSION_SECRET` to a private value and
`MEDBOX_COOKIE_SECURE=true` behind HTTPS. For a cross-site frontend, configure
`MEDBOX_CORS_ORIGINS`, `MEDBOX_COOKIE_SAMESITE=none`, and secure cookies.
`MEDBOX_DATABASE_URL` can point to the desired SQLAlchemy database URL.

## Tests

```powershell
python -m unittest discover -s backend\tests -v
cd frontend
npm run build
```
