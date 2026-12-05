from typing import Optional
from pydantic import BaseModel, EmailStr, Field, ConfigDict, field_validator
from .user import UserRead

class Token(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserRead

class RegisterResponse(UserRead):
    verification_email_sent: bool = False

class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=32, max_length=256)

class GoogleTokenRequest(BaseModel):
    id_token: str = Field(min_length=32, max_length=8192)

class OneTimeTokenRequest(BaseModel):
    token: str = Field(min_length=32, max_length=256)

class PasswordResetRequest(OneTimeTokenRequest):
    new_password: str = Field(min_length=12, max_length=128)

    @field_validator("new_password")
    @classmethod
    def strong_password(cls, value: str) -> str:
        if not any(character.islower() for character in value) or not any(character.isupper() for character in value):
            raise ValueError("Password must contain upper and lower case letters")
        if not any(character.isdigit() for character in value) or not any(not character.isalnum() for character in value):
            raise ValueError("Password must contain a number and a symbol")
        return value

class EmailRequest(BaseModel):
    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalized_email(cls, value: EmailStr) -> str:
        return str(value).strip().casefold()

class AuthMessage(BaseModel):
    message: str
    email_verified: Optional[bool] = None

class TokenPayload(BaseModel):
    sub: Optional[str] = None

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class UserRegister(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=False)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    full_name: str = Field(min_length=1, max_length=255)
    organization_name: Optional[str] = Field(default=None, max_length=255)

    @field_validator('email')
    @classmethod
    def normalized_email(cls, value: EmailStr) -> str:
        return str(value).strip().casefold()

    @field_validator('password')
    @classmethod
    def strong_password(cls, value):
        if not value.strip():
            raise ValueError('Password cannot be blank')
        if not any(character.islower() for character in value) or not any(character.isupper() for character in value):
            raise ValueError('Password must contain upper and lower case letters')
        if not any(character.isdigit() for character in value) or not any(not character.isalnum() for character in value):
            raise ValueError('Password must contain a number and a symbol')
        return value

    @field_validator('full_name')
    @classmethod
    def nonblank_name(cls, value):
        if not value.strip():
            raise ValueError('Full name cannot be blank')
        return value.strip()
