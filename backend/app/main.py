import uuid
from datetime import timezone
from decimal import Decimal, InvalidOperation
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from starlette.middleware.sessions import SessionMiddleware

from backend.app import config
from backend.app.database import Base, build_engine, get_db
from backend.app.models import GeneratedQR, MedicineDetails, User
from backend.app.qr_svg import build_qr_svg
from backend.app.schemas import GenerateInput, LoginInput, MedicineInput
from backend.app.security import (
    csrf_matches,
    hash_password,
    new_csrf_token,
    verify_password,
)


def _ensure_default_user(session_factory) -> None:
    username, password = config.DEFAULT_USERNAME, config.DEFAULT_PASSWORD
    if not username or not password:
        return
    with session_factory() as session:
        user = session.scalar(select(User).where(User.username == username))
        if user is None:
            user = User(username=username, password_hash="")
            session.add(user)
        if not verify_password(password, user.password_hash):
            user.password_hash = hash_password(password)
        user.is_pharmacist = True
        session.commit()


def _dimension_pair(width_value, height_value):
    try:
        width = Decimal(str(width_value))
        height = Decimal(str(height_value))
    except (InvalidOperation, TypeError, ValueError):
        return None

    minimum = Decimal(str(config.QR_MIN_DIMENSION_MM))
    maximum = Decimal(str(config.QR_MAX_DIMENSION_MM))
    if (
        not width.is_finite()
        or not height.is_finite()
        or not minimum <= width <= maximum
        or not minimum <= height <= maximum
        or width.as_tuple().exponent < -2
        or height.as_tuple().exponent < -2
    ):
        return None
    return width.quantize(Decimal("0.01")), height.quantize(Decimal("0.01"))


def _canonical_dimension(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")), ".2f")


def _serialize_medicine(details: MedicineDetails | None) -> dict | None:
    if details is None:
        return None
    return {
        field: getattr(details, field)
        for field in MedicineInput.model_fields
    }


def _serialize_qr(record: GeneratedQR) -> dict:
    created_at = record.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return {
        "id": record.id,
        "payload": record.payload,
        "width_mm": str(record.width_mm),
        "height_mm": str(record.height_mm),
        "created_at": created_at.isoformat(),
        "image_url": f"/api/qr/{record.id}/image.svg",
        "download_url": f"/api/qr/{record.id}/download.svg",
        "print_url": f"/print.html?id={record.id}",
        "medicine": _serialize_medicine(record.medicine),
    }


def _svg_response(svg: str, filename: str | None = None) -> Response:
    headers = {"X-Content-Type-Options": "nosniff"}
    if filename:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return Response(
        content=svg,
        media_type="image/svg+xml",
        headers=headers,
    )


def create_app(database_url: str | None = None) -> FastAPI:
    engine = build_engine(database_url or config.DATABASE_URL)
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    _ensure_default_user(session_factory)
    app = FastAPI(title="MedBox QR API", version="1.0.0")
    app.state.session_factory = session_factory
    app.state.engine = engine

    app.add_middleware(
        SessionMiddleware,
        secret_key=config.SESSION_SECRET,
        session_cookie="medbox_session",
        max_age=60 * 60 * 12,
        same_site=config.SESSION_SAME_SITE,
        https_only=config.SESSION_HTTPS_ONLY,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT"],
        allow_headers=["Content-Type", "X-CSRF-Token"],
    )

    def pharmacist(
        request: Request,
        db: Annotated[Session, Depends(get_db)],
    ) -> User:
        user_id = request.session.get("user_id")
        if not isinstance(user_id, int):
            raise HTTPException(status_code=401, detail="Sign in to continue.")
        user = db.get(User, user_id)
        if user is None:
            request.session.clear()
            raise HTTPException(status_code=401, detail="Sign in to continue.")
        if not user.is_pharmacist:
            raise HTTPException(status_code=403, detail="A pharmacist account is required.")
        return user

    def verify_csrf(request: Request) -> None:
        if not csrf_matches(
            request.session.get("csrf_token"),
            request.headers.get("X-CSRF-Token"),
        ):
            raise HTTPException(status_code=403, detail="The request could not be verified.")

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.post("/api/auth/login")
    def login(data: LoginInput, request: Request, db: Annotated[Session, Depends(get_db)]):
        user = db.scalar(select(User).where(User.username == data.username))
        if user is None or not verify_password(data.password, user.password_hash):
            raise HTTPException(status_code=401, detail="Username or password was not accepted.")
        if not user.is_pharmacist:
            raise HTTPException(status_code=403, detail="A pharmacist account is required.")
        request.session.clear()
        csrf_token = new_csrf_token()
        request.session["user_id"] = user.id
        request.session["csrf_token"] = csrf_token
        return {"username": user.username, "csrf_token": csrf_token}

    @app.get("/api/auth/me")
    def current_user(
        request: Request,
        user: Annotated[User, Depends(pharmacist)],
    ):
        return {
            "username": user.username,
            "csrf_token": request.session.get("csrf_token"),
            "min_dimension_mm": config.QR_MIN_DIMENSION_MM,
            "max_dimension_mm": config.QR_MAX_DIMENSION_MM,
        }

    @app.post("/api/auth/logout")
    def logout(
        request: Request,
        user: Annotated[User, Depends(pharmacist)],
        _: Annotated[None, Depends(verify_csrf)],
    ):
        del user
        request.session.clear()
        return Response(status_code=204)

    @app.get("/api/qr")
    def list_qr(
        user: Annotated[User, Depends(pharmacist)],
        db: Annotated[Session, Depends(get_db)],
    ):
        records = db.scalars(
            select(GeneratedQR)
            .where(GeneratedQR.owner_id == user.id)
            .order_by(GeneratedQR.created_at.desc(), GeneratedQR.id.desc())
        )
        return [_serialize_qr(record) for record in records]

    @app.get("/api/qr/dummy.svg")
    def dummy_svg(user: Annotated[User, Depends(pharmacist)]):
        del user
        return _svg_response(
            build_qr_svg(config.DUMMY_QR_PAYLOAD, Decimal("36"), Decimal("36"))
        )

    @app.get("/api/qr/preview.svg")
    def preview_svg(
        width_mm: str,
        height_mm: str,
        user: Annotated[User, Depends(pharmacist)],
    ):
        del user
        dimensions = _dimension_pair(width_mm, height_mm)
        if dimensions is None:
            raise HTTPException(
                status_code=400,
                detail="Preview dimensions are invalid or outside the supported limits.",
            )
        return _svg_response(build_qr_svg(config.DUMMY_QR_PAYLOAD, *dimensions))

    @app.post("/api/qr/generate", status_code=201)
    def generate_qr(
        data: GenerateInput,
        user: Annotated[User, Depends(pharmacist)],
        db: Annotated[Session, Depends(get_db)],
        response: Response,
        _: Annotated[None, Depends(verify_csrf)],
    ):
        dimensions = _dimension_pair(data.width_mm, data.height_mm)
        if dimensions is None:
            raise HTTPException(
                status_code=400,
                detail="Enter valid width and height dimensions in millimetres.",
            )
        width, height = dimensions
        existing = db.scalar(
            select(GeneratedQR).where(
                GeneratedQR.owner_id == user.id,
                GeneratedQR.idempotency_key == str(data.idempotency_key),
            )
        )
        if existing is not None:
            if existing.width_mm != width or existing.height_mm != height:
                raise HTTPException(
                    status_code=409,
                    detail="This request key was already used for different dimensions.",
                )
            response.status_code = 200
            return _serialize_qr(existing)

        qr_id = str(uuid.uuid4())
        record = GeneratedQR(
            id=qr_id,
            owner_id=user.id,
            payload=f"MEDBOX:QR:{qr_id}",
            width_mm=width,
            height_mm=height,
            idempotency_key=str(data.idempotency_key),
        )
        db.add(record)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            existing = db.scalar(
                select(GeneratedQR).where(
                    GeneratedQR.owner_id == user.id,
                    GeneratedQR.idempotency_key == str(data.idempotency_key),
                )
            )
            if existing is None:
                raise
            if existing.width_mm != width or existing.height_mm != height:
                raise HTTPException(
                    status_code=409,
                    detail="This request key was already used for different dimensions.",
                )
            response.status_code = 200
            return _serialize_qr(existing)
        db.refresh(record)
        return _serialize_qr(record)

    @app.get("/api/qr/{qr_id}")
    def get_qr(
        qr_id: uuid.UUID,
        user: Annotated[User, Depends(pharmacist)],
        db: Annotated[Session, Depends(get_db)],
    ):
        record = db.scalar(
            select(GeneratedQR).where(
                GeneratedQR.id == str(qr_id),
                GeneratedQR.owner_id == user.id,
            )
        )
        if record is None:
            raise HTTPException(status_code=404, detail="QR code not found.")
        return _serialize_qr(record)

    @app.put("/api/qr/{qr_id}/medicine")
    def save_medicine(
        qr_id: uuid.UUID,
        data: MedicineInput,
        user: Annotated[User, Depends(pharmacist)],
        db: Annotated[Session, Depends(get_db)],
        _: Annotated[None, Depends(verify_csrf)],
    ):
        record = db.scalar(
            select(GeneratedQR).where(
                GeneratedQR.id == str(qr_id),
                GeneratedQR.owner_id == user.id,
            )
        )
        if record is None:
            raise HTTPException(status_code=404, detail="QR code not found.")
        if (
            data.manufacture_date
            and data.expiry_date
            and data.expiry_date < data.manufacture_date
        ):
            raise HTTPException(
                status_code=400,
                detail="Expiry date cannot be before the manufacture date.",
            )
        if record.medicine is None:
            record.medicine = MedicineDetails(qr_id=record.id)
        for field, value in data.model_dump().items():
            setattr(record.medicine, field, value)
        db.commit()
        return _serialize_qr(record)

    @app.get("/api/qr/{qr_id}/image.svg")
    def qr_svg(
        qr_id: uuid.UUID,
        user: Annotated[User, Depends(pharmacist)],
        db: Annotated[Session, Depends(get_db)],
    ):
        record = db.scalar(
            select(GeneratedQR).where(
                GeneratedQR.id == str(qr_id),
                GeneratedQR.owner_id == user.id,
            )
        )
        if record is None:
            raise HTTPException(status_code=404, detail="QR code not found.")
        return _svg_response(
            build_qr_svg(record.payload, record.width_mm, record.height_mm)
        )

    @app.get("/api/qr/{qr_id}/download.svg")
    def download_qr_svg(
        qr_id: uuid.UUID,
        user: Annotated[User, Depends(pharmacist)],
        db: Annotated[Session, Depends(get_db)],
    ):
        record = db.scalar(
            select(GeneratedQR).where(
                GeneratedQR.id == str(qr_id),
                GeneratedQR.owner_id == user.id,
            )
        )
        if record is None:
            raise HTTPException(status_code=404, detail="QR code not found.")
        return _svg_response(
            build_qr_svg(record.payload, record.width_mm, record.height_mm),
            filename=f"medbox-qr-{record.id}.svg",
        )

    return app


app = create_app()
