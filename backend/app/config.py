import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATABASE_URL = os.environ.get(
    "MEDBOX_DATABASE_URL",
    f"sqlite:///{(PROJECT_ROOT / 'db.sqlite3').as_posix()}",
)
SESSION_SECRET = os.environ.get(
    "MEDBOX_SESSION_SECRET",
    "local-development-secret-change-before-deploying",
)
SESSION_HTTPS_ONLY = os.environ.get("MEDBOX_COOKIE_SECURE", "false").lower() == "true"
SESSION_SAME_SITE = os.environ.get("MEDBOX_COOKIE_SAMESITE", "lax").lower()
CORS_ORIGINS = [
    origin.strip()
    for origin in os.environ.get(
        "MEDBOX_CORS_ORIGINS",
        "http://127.0.0.1:5173,http://localhost:5173",
    ).split(",")
    if origin.strip()
]

# Built-in login, created at startup. For local development and demos only.
# Set MEDBOX_DEFAULT_PASSWORD to an empty string to turn it off.
DEFAULT_USERNAME = os.environ.get("MEDBOX_DEFAULT_USERNAME", "admin")
DEFAULT_PASSWORD = os.environ.get("MEDBOX_DEFAULT_PASSWORD", "MedBox@12345")

DUMMY_QR_PAYLOAD = "MEDBOX:QR:VALIDATION:7a62fbea-12df-4f66-9b51-5d4fb8c8a9a1"
QR_MIN_DIMENSION_MM = 10
QR_MAX_DIMENSION_MM = 200
