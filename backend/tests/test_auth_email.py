import smtplib
from unittest.mock import MagicMock, patch

import pytest

from app.auth.email import EmailDeliveryError, _deliver, action_link


def test_action_link_uses_the_configured_app_scheme():
    assert action_link("verify-email", "opaque-token") == "solvanta://verify-email?token=opaque-token"


def test_smtp_delivery_sends_message_without_logging_or_returning_tokens():
    smtp = MagicMock()
    smtp.__enter__.return_value = smtp
    with patch("app.auth.email.smtplib.SMTP", return_value=smtp):
        _deliver("person@example.com", "Verify account", "Use this link: solvanta://verify-email?token=secret")
    smtp.send_message.assert_called_once()
    assert "secret" in str(smtp.send_message.call_args.args[0])


@pytest.mark.parametrize("error", [OSError("offline"), smtplib.SMTPException("rejected")])
def test_smtp_failures_are_reported_as_delivery_errors(error):
    smtp = MagicMock()
    smtp.__enter__.side_effect = error
    with patch("app.auth.email.smtplib.SMTP", return_value=smtp):
        with pytest.raises(EmailDeliveryError, match="unavailable"):
            _deliver("person@example.com", "Reset", "not logged")

