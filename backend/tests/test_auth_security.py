from app.auth.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    hash_token,
    new_opaque_token,
    verify_password,
)


def test_argon2_password_hash_is_not_plaintext_and_verifies():
    encoded = hash_password("Correct horse battery staple! 8x")
    assert encoded.startswith("$argon2id$")
    assert encoded != "Correct horse battery staple! 8x"
    assert verify_password("Correct horse battery staple! 8x", encoded)
    assert not verify_password("incorrect", encoded)
    assert not verify_password("password", "not-a-hash")


def test_access_token_contains_session_claim_and_rejects_invalid_tokens():
    token = create_access_token("user-123", "session-456")
    payload = decode_access_token(token)
    assert payload and payload["sub"] == "user-123" and payload["sid"] == "session-456"
    assert decode_access_token("invalid") is None


def test_one_time_tokens_are_random_and_only_hashes_are_stored():
    first, second = new_opaque_token(), new_opaque_token()
    assert first != second
    assert len(first) >= 64
    assert hash_token(first) != first
    assert hash_token(first) == hash_token(first)

