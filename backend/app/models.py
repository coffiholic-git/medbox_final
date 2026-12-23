import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.database import Base


class User(Base):
    __tablename__ = "medbox_users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(150), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    is_pharmacist: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    generated_qrs: Mapped[list["GeneratedQR"]] = relationship(
        back_populates="owner",
        cascade="all, delete-orphan",
    )


class GeneratedQR(Base):
    __tablename__ = "medbox_generated_qrs"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "idempotency_key",
            name="uq_medbox_qr_request_per_owner",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )
    owner_id: Mapped[int] = mapped_column(
        ForeignKey("medbox_users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    payload: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    width_mm: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False)
    height_mm: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    owner: Mapped[User] = relationship(back_populates="generated_qrs")
    medicine: Mapped["MedicineDetails | None"] = relationship(
        cascade="all, delete-orphan",
    )


class MedicineDetails(Base):
    # A separate table, so existing databases gain it without a migration.
    __tablename__ = "medbox_medicine_details"

    qr_id: Mapped[str] = mapped_column(
        ForeignKey("medbox_generated_qrs.id", ondelete="CASCADE"),
        primary_key=True,
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    manufacturer: Mapped[str] = mapped_column(String(150), default="")
    batch_number: Mapped[str] = mapped_column(String(60), default="")
    manufacture_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Unused by the app, but kept so databases that already have these
    # required columns still accept new rows.
    dosage: Mapped[str] = mapped_column(String(150), default="")
    instructions: Mapped[str] = mapped_column(String(1000), default="")
