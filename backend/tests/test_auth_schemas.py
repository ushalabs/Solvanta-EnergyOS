import pytest
from pydantic import ValidationError

from app.schemas.auth import PasswordResetRequest, UserRegister


def test_registration_normalizes_email_and_accepts_strong_password():
    payload = UserRegister(
        email=" Person@Example.com ",
        password="StrongPassword123!",
        full_name=" Person ",
    )
    assert payload.email == "person@example.com"
    assert payload.full_name == "Person"


@pytest.mark.parametrize("password", ["short", "alllowercase123!", "NoNumbersHere!!"])
def test_registration_rejects_weak_password(password):
    with pytest.raises(ValidationError):
        UserRegister(email="person@example.com", password=password, full_name="Person")


def test_reset_password_requires_a_strong_password():
    with pytest.raises(ValidationError):
        PasswordResetRequest(token="x" * 48, new_password="short")
