"""Enroll a privileged account after confirming the account holder's authenticator code."""

import argparse
from getpass import getpass

from .db import query_one
from .mfa import encrypt_secret, matched_step
from .security import new_totp_secret, provisioning_uri


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("email")
    args = parser.parse_args()
    user = query_one("SELECT * FROM users WHERE LOWER(email) = LOWER($1)", [args.email])
    if not user or user["status"] != "active":
        parser.error("Select an active account.")
    if user["mfa_secret"]:
        parser.error("This account already has an authenticator.")
    secret = new_totp_secret()
    encrypted = encrypt_secret(secret)
    print("Authenticator setup URI")
    print(provisioning_uri(secret, user["email"]))
    step = matched_step(secret, getpass("Authenticator code: "))
    if step is None:
        parser.error("Invalid code. No changes saved.")
    updated = query_one(
        """UPDATE users SET mfa_enabled = TRUE, mfa_secret = $1, mfa_last_step = $2,
                              session_version = session_version + 1
           WHERE id = $3 AND session_version = $4 AND mfa_secret IS NULL
             AND status = 'active' RETURNING id""",
        [encrypted, step, user["id"], user["session_version"]],
    )
    if not updated:
        parser.error("The account changed during enrollment.")
    print("Authenticator enrolled. Sign in with the next code.")


if __name__ == "__main__":
    main()
