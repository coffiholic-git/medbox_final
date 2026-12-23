import argparse
import getpass

from sqlalchemy import select

from backend.app.config import DATABASE_URL
from backend.app.database import Base, build_engine
from backend.app.models import User
from backend.app.security import hash_password


def create_pharmacist(username: str, password: str) -> None:
    engine = build_engine(DATABASE_URL)
    Base.metadata.create_all(engine)
    from sqlalchemy.orm import sessionmaker

    with sessionmaker(bind=engine, expire_on_commit=False)() as session:
        existing = session.scalar(select(User).where(User.username == username))
        if existing:
            raise SystemExit(f"User {username!r} already exists.")
        session.add(
            User(
                username=username,
                password_hash=hash_password(password),
                is_pharmacist=True,
            )
        )
        session.commit()
    engine.dispose()
    print(f"Pharmacist account {username!r} created.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage local MedBox users.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    create_parser = subparsers.add_parser(
        "create-pharmacist",
        help="Create a pharmacist login account.",
    )
    create_parser.add_argument("--username", required=True)
    arguments = parser.parse_args()

    password = getpass.getpass("Password: ")
    confirmation = getpass.getpass("Confirm password: ")
    if len(password) < 12:
        raise SystemExit("Use a password with at least 12 characters.")
    if password != confirmation:
        raise SystemExit("The passwords did not match.")
    create_pharmacist(arguments.username, password)


if __name__ == "__main__":
    main()
