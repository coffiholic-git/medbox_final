from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class LoginInput(BaseModel):
    username: str = Field(min_length=1, max_length=150)
    password: str = Field(min_length=1, max_length=256)


class DimensionInput(BaseModel):
    width_mm: Decimal
    height_mm: Decimal


class GenerateInput(DimensionInput):
    idempotency_key: UUID


class MedicineInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=150)
    manufacturer: str = Field(default="", max_length=150)
    batch_number: str = Field(default="", max_length=60)
    manufacture_date: date | None = None
    expiry_date: date | None = None
