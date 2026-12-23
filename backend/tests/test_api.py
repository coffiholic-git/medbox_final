import unittest
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.app.main import create_app
from backend.app.models import GeneratedQR, User
from backend.app.security import hash_password


class QRApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = TemporaryDirectory()
        database_path = Path(self.temp_dir.name) / "test.sqlite3"
        self.app = create_app(f"sqlite:///{database_path.as_posix()}")
        self.client = TestClient(self.app)
        with self.app.state.session_factory() as session:
            self.owner = User(
                username="pharmacist",
                password_hash=hash_password("test-password-very-secure"),
                is_pharmacist=True,
            )
            self.other = User(
                username="other-pharmacist",
                password_hash=hash_password("another-password-secure"),
                is_pharmacist=True,
            )
            self.non_pharmacist = User(
                username="regular-user",
                password_hash=hash_password("regular-password-secure"),
                is_pharmacist=False,
            )
            session.add_all([self.owner, self.other, self.non_pharmacist])
            session.commit()
            self.owner_id = self.owner.id
            self.other_id = self.other.id

    def tearDown(self):
        self.client.close()
        self.app.state.engine.dispose()
        self.temp_dir.cleanup()

    def login(self, username="pharmacist"):
        response = self.client.post(
            "/api/auth/login",
            json={"username": username, "password": "test-password-very-secure"}
            if username == "pharmacist"
            else {
                "username": username,
                "password": (
                    "another-password-secure"
                    if username == "other-pharmacist"
                    else "regular-password-secure"
                ),
            },
        )
        return response

    def post_json(self, path, payload, token):
        return self.client.post(
            path,
            json=payload,
            headers={"X-CSRF-Token": token},
        )

    def test_authentication_and_pharmacist_role_are_required(self):
        self.assertEqual(self.client.get("/api/qr").status_code, 401)
        self.assertEqual(self.login("regular-user").status_code, 403)
        self.assertEqual(self.login().status_code, 200)

    def test_generation_is_unique_and_idempotent(self):
        self.login()
        token = self.client.get("/api/auth/me").json()["csrf_token"]
        body = {"width_mm": "30", "height_mm": "35", "idempotency_key": str(uuid.uuid4())}
        created = self.post_json("/api/qr/generate", body, token)
        retry = self.post_json("/api/qr/generate", body, token)
        other = self.post_json(
            "/api/qr/generate", {**body, "idempotency_key": str(uuid.uuid4())}, token
        )
        self.assertEqual(created.status_code, 201)
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(created.json()["id"], retry.json()["id"])
        self.assertNotEqual(created.json()["id"], other.json()["id"])
        too_small = {**body, "width_mm": "9.99", "idempotency_key": str(uuid.uuid4())}
        self.assertEqual(
            self.post_json("/api/qr/generate", too_small, token).status_code, 400
        )

    def test_medicine_details_are_saved_validated_and_private(self):
        self.login()
        token = self.client.get("/api/auth/me").json()["csrf_token"]
        record = self.post_json(
            "/api/qr/generate",
            {"width_mm": "30", "height_mm": "30", "idempotency_key": str(uuid.uuid4())},
            token,
        ).json()
        self.assertIsNone(record["medicine"])
        path = f"/api/qr/{record['id']}/medicine"

        def put(body, csrf):
            return self.client.put(path, json=body, headers={"X-CSRF-Token": csrf})

        self.assertEqual(put({"name": "   "}, token).status_code, 422)
        self.assertEqual(
            put(
                {"name": "A", "manufacture_date": "2026-02-01", "expiry_date": "2026-01-01"},
                token,
            ).status_code,
            400,
        )
        self.assertEqual(put({"name": "Paracetamol"}, token).status_code, 200)
        self.assertEqual(put({"name": "Ibuprofen"}, token).status_code, 200)
        self.assertEqual(
            self.client.get("/api/qr").json()[0]["medicine"]["name"], "Ibuprofen"
        )
        self.client.post("/api/auth/logout", headers={"X-CSRF-Token": token})
        self.login("other-pharmacist")
        other_token = self.client.get("/api/auth/me").json()["csrf_token"]
        self.assertEqual(put({"name": "Changed"}, other_token).status_code, 404)

    def test_svg_dimensions_and_record_access_are_owner_scoped(self):
        self.login()
        token = self.client.get("/api/auth/me").json()["csrf_token"]
        generated = self.post_json(
            "/api/qr/generate",
            {
                "width_mm": "25.50",
                "height_mm": "35.25",
                "idempotency_key": str(uuid.uuid4()),
            },
            token,
        ).json()
        svg_response = self.client.get(generated["download_url"])
        svg = svg_response.text
        self.assertEqual(svg_response.status_code, 200)
        self.assertIn('width="25.50mm"', svg)
        self.assertIn('height="35.25mm"', svg)
        ElementTree.fromstring(svg)

        self.client.post(
            "/api/auth/logout",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(self.login("other-pharmacist").status_code, 200)
        self.assertEqual(self.client.get("/api/qr").json(), [])
        self.assertEqual(
            self.client.get(generated["download_url"]).status_code,
            404,
        )
