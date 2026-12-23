# MedBox

An AI-powered, voice-assisted medicine management app for blind and visually impaired users. It pairs a **FastAPI backend** (auth, scheduling, OCR-based medicine recognition) with a **React + Vite frontend** (voice-first UI, dose tracking, caregiver dashboard).

## Project structure

```text
medbox-dev/
├── backend/                            FastAPI app: auth, medicines, reminders,
│                                       recognition, vitals, caregiver, AI agent
├── frontend/                           React + Vite app: voice UI, schedule,
│                                       library, caregiver dashboard
├── run_backend.py / run_backend.sh     Launchers (see "Run it")
└── .gitignore  
```

## Prerequisites

- Python 3.12
- Node.js 20+ and npm
- Tesseract OCR installed and on your `PATH` (optional). The real medicine-scan OCR path needs it. Without it, the backend falls back to a labelled simulated read, so the app still runs.

## Setup

Run these from the project root (the parent of `backend/` and `frontend/`):

```bash
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r backend/requirements.txt

cd frontend
npm install
cd ..
```

## Run it

Both servers need to be running at the same time. Sign-in and all data go through the real backend.

**Terminal 1: backend** (from the project root)

```bash
python run_backend.py --reload
# or: ./run_backend.sh
```

**Terminal 2: frontend**

```bash
cd frontend
npm run dev
```

Then open the URL Vite prints (typically <http://localhost:5173>). The dev server proxies `/api/*` to `http://localhost:8000`, so no extra config is needed for email/password sign-in.

> **Using a local backend:** `frontend/src/utils/api.js` talks to the deployed backend by default. To use a local one, set this in `frontend/.env`:
>
> ```env
> VITE_API_BASE=http://localhost:8000/api
> ```

Interactive API docs are served at <http://localhost:8000/docs>.

## Demo accounts

The backend seeds two accounts on first run (`backend/seed.py`):

| Role         | Email                      | Password            |
|--------------|----------------------------|---------------------|
| Primary user | `maya.lin@medbox.health`   | `securePass123`     |
| Caregiver    | `dr.jenkins@medbox.health` | `caregiverPass123`  |

## Environment variables

| Variable | Where | Required? | Purpose |
|---|---|---|---|
| `GROQ_API_KEY` | backend | Optional | Powers the AI voice assistant (`/api/agent/chat`). Without it, the endpoint replies with a "not configured yet" message instead of erroring. [Get a free key](https://console.groq.com). |
| `VITE_FIREBASE_*` (6 variables) | `frontend/.env` | Optional | Enables the **Continue with Google** button. Without it, email/password sign-in still works fully. |

To set up Google sign-in, copy `frontend/.env.example` to `frontend/.env` and fill in your own Firebase project's values (the comments in that file walk through the 5-minute setup).

`frontend/.env` is git-ignored on purpose. Never commit real keys there; use `.env.example` as the template.

## Pharma companies and medicine QR codes

Pharmaceutical companies have their own portal:

1. On the sign-in page, choose **Create Account → Pharma company** (company name, email, password). The Manufacturer Portal opens.
2. Fill in a medicine/batch (name, strength, form, batch, manufacture and expiry dates, instructions) and click **Generate QR code**.
3. Click **Download QR (PNG)** to get a printable label (QR, name, batch and expiry), and put it on the packaging.
4. A patient opens **AI Scan → QR Code** and points the camera at the label (or uploads a photo of it). The app shows and speaks the medicine name, manufacturer, batch and expiry.

The QR contains only an opaque code (`MEDBOX:<random id>`). The name and details are looked up from the manufacturer's record via `GET /api/pharma/lookup/{code}`, so they can't be faked by editing the QR text.

| Part     | Files |
|----------|-------|
| Backend  | `routers/pharma.py`, `PharmaProduct` model, tests in `tests/test_pharma.py` |
| Frontend | `pages/PharmaDashboard.jsx`, `utils/qr.js`, the QR mode in `pages/Scan.jsx` |

## Running tests

```bash
cd backend
pytest
```

Also included: `backend/benchmark.py` and `backend/generate_ground_truth.py`, for OCR and date-extraction accuracy benchmarking against `backend/datasets/expiry_kaggle/`.

## Docker

Each side has its own Dockerfile (`backend/Dockerfile`, `frontend/Dockerfile`) for running the API and dev server in separate containers. There's no top-level `docker-compose.yml` yet, so build and run each image separately:

```bash
docker build -t medbox-backend ./backend
docker run -p 8000:8000 -e GROQ_API_KEY=... medbox-backend
```

```bash
docker build -t medbox-frontend ./frontend
docker run -p 5173:5173 medbox-frontend
```

## What's inside

### Backend (`backend/`)

| Path | Contents |
|---|---|
| `main.py` | FastAPI app, CORS, router wiring, startup/shutdown lifecycle |
| `routers/` | auth, medicines, recognition, reminders, logs, caregiver, vitals, agent (AI voice assistant), pharma (manufacturer QR codes) |
| `services/` | OCR pipeline, medicine matching, date/expiry extraction, text normalization, notifications, drug-interaction checks |
| `perception/` | The real image-recognition pipeline (preprocessing, OCR, date extraction, medicine matching) |
| `scheduler.py` | In-process reminder scheduler (APScheduler; see its docstring for the Celery + Redis production path) |
| `database.py`, `models.py`, `schemas.py`, `security.py` | SQLAlchemy models, Pydantic schemas, JWT auth |
| `data/` | Bundled medicine reference data used by the matcher at runtime |
| `datasets/` | Kaggle expiry-date dataset, used only for benchmarking |
| `tests/` | pytest suite (unit and integration) |

### Frontend (`frontend/`)

React Router pages, Zustand store, voice hooks, scan flow, caregiver charts, accessibility settings and design system. See `frontend/README.md` for the full feature breakdown.

## Notes on this repo

This repo has been cleaned of everything that's regenerated automatically: `node_modules/`, `venv/`, `frontend/dist/`, `__pycache__/`, `.pytest_cache/` and the local `backend/medbox.db` (recreated on first run). None of these need to be committed or restored manually. See `.gitignore` for the full list.
