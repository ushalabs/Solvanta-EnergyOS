"""SMTP delivery for one-time account security links."""

from __future__ import annotations

import asyncio
import smtplib
import ssl
from email.message import EmailMessage

from ..core.config import settings


class EmailDeliveryError(RuntimeError):
    """Raised when the configured email service cannot accept a message."""


def _deliver(recipient: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"] = settings.SMTP_FROM_EMAIL
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(text)
    try:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as smtp:
            if settings.SMTP_USE_TLS:
                smtp.starttls(context=ssl.create_default_context())
            username = settings.SMTP_USERNAME
            password = settings.SMTP_PASSWORD.get_secret_value() if settings.SMTP_PASSWORD else ""
            if username:
                smtp.login(username, password)
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        raise EmailDeliveryError("Email delivery service is unavailable") from exc


async def send_security_email(recipient: str, subject: str, text: str) -> None:
    """Send a security email off the event loop without logging its token-bearing URL."""
    await asyncio.to_thread(_deliver, recipient, subject, text)


def action_link(action: str, token: str) -> str:
    return f"{settings.AUTH_DEEP_LINK_SCHEME}://{action}?token={token}"

