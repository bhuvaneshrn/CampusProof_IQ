"""Open Badges 3.0 / W3C Verifiable Credentials 2.0 for verified skills, plus taxonomy matching (ED-04).

Signing: Data Integrity `eddsa-jcs-2022` (RFC 8785 canonical JSON, SHA-256, Ed25519, multibase base58btc).
Issuer: one `did:key` per college, derived with HKDF from the CREDENTIAL_SIGNING_KEY master secret, so the
platform stores no private keys and a college's credentials verify with nothing but the document itself.
Revocation: W3C Bitstring Status List (131072 bits, gzip, base64url, most-significant-bit first).
No documents contain floats, so json.dumps(sort_keys) matches JCS exactly for this payload.
"""
import base64
import gzip
import hashlib
import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from ..db import query_all

STATUS_LIST_SIZE = 131072
CTX_VC = "https://www.w3.org/ns/credentials/v2"
CTX_OB = "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
MAP_PATH = Path(__file__).resolve().parent.parent / "data" / "taxonomy_map.json"
RELATIONS = ("exact", "close", "broad", "narrow")
STANDARDS = ("esco", "nsqf", "onet")


class SigningUnavailable(RuntimeError):
    pass


# ---------------------------------------------------------------- encoding
def b58encode(data: bytes) -> str:
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = ALPHABET[r] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def b58decode(text: str) -> bytes:
    n = 0
    for ch in text:
        i = ALPHABET.find(ch)
        if i < 0:
            raise ValueError("Invalid base58 character.")
        n = n * 58 + i
    body = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    return b"\0" * (len(text) - len(text.lstrip("1"))) + body


def jcs(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


# ---------------------------------------------------------------- keys
def _master() -> bytes:
    key = (os.getenv("CREDENTIAL_SIGNING_KEY") or "").strip()
    if len(key) < 32:
        raise SigningUnavailable("Credential signing is not configured (CREDENTIAL_SIGNING_KEY must be at least 32 characters).")
    return key.encode("utf-8")


def college_key(college_id: int) -> Ed25519PrivateKey:
    seed = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=f"campusproof-college-{int(college_id)}".encode()).derive(_master())
    return Ed25519PrivateKey.from_private_bytes(seed)


def did_from_public(pub: Ed25519PublicKey) -> str:
    raw = pub.public_bytes(Encoding.Raw, PublicFormat.Raw)
    return "did:key:z" + b58encode(b"\xed\x01" + raw)


def public_from_did(did: str) -> Ed25519PublicKey:
    if not did.startswith("did:key:z"):
        raise ValueError("Only did:key issuers are supported.")
    raw = b58decode(did[len("did:key:z"):])
    if raw[:2] != b"\xed\x01" or len(raw) != 34:
        raise ValueError("Issuer key is not an Ed25519 did:key.")
    return Ed25519PublicKey.from_public_bytes(raw[2:])


def college_did(college_id: int) -> str:
    return did_from_public(college_key(college_id).public_key())


# ---------------------------------------------------------------- proofs
def _utc(dt: Optional[datetime] = None) -> str:
    return (dt or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def sign(document: Dict[str, Any], college_id: int) -> Dict[str, Any]:
    key = college_key(college_id)
    did = did_from_public(key.public_key())
    config = {"type": "DataIntegrityProof", "cryptosuite": "eddsa-jcs-2022", "created": _utc(),
              "verificationMethod": f"{did}#{did[len('did:key:'):]}", "proofPurpose": "assertionMethod",
              "@context": document["@context"]}
    body = {k: v for k, v in document.items() if k != "proof"}
    digest = hashlib.sha256(jcs(config)).digest() + hashlib.sha256(jcs(body)).digest()
    config.pop("@context")
    config["proofValue"] = "z" + b58encode(key.sign(digest))
    return {**body, "proof": config}


def verify_document(document: Dict[str, Any]) -> Tuple[bool, str]:
    """Signature check only: proves the document is unaltered and was signed by the key named in its issuer DID."""
    try:
        proof = document.get("proof") or {}
        if proof.get("cryptosuite") != "eddsa-jcs-2022" or proof.get("type") != "DataIntegrityProof":
            return False, "Unsupported proof type."
        issuer = document.get("issuer")
        did = issuer.get("id") if isinstance(issuer, dict) else issuer
        if not isinstance(did, str) or not str(proof.get("verificationMethod", "")).startswith(did + "#"):
            return False, "The signing key does not belong to the stated issuer."
        value = proof.get("proofValue", "")
        if not value.startswith("z"):
            return False, "Malformed proof."
        config = {k: v for k, v in proof.items() if k != "proofValue"}
        config["@context"] = document["@context"]
        body = {k: v for k, v in document.items() if k != "proof"}
        digest = hashlib.sha256(jcs(config)).digest() + hashlib.sha256(jcs(body)).digest()
        public_from_did(did).verify(b58decode(value[1:]), digest)
        return True, "Signature is valid."
    except InvalidSignature:
        return False, "Signature does not match: the document was altered or was not signed by its issuer."
    except (ValueError, KeyError, TypeError, AttributeError):
        return False, "The document is malformed."


# ---------------------------------------------------------------- status list
def status_bitstring(revoked_indexes: List[int]) -> str:
    bits = bytearray(STATUS_LIST_SIZE // 8)
    for i in revoked_indexes:
        if 0 <= i < STATUS_LIST_SIZE:
            bits[i // 8] |= 0x80 >> (i % 8)
    return "u" + b64url(gzip.compress(bytes(bits), mtime=0))


def bit_is_set(encoded: str, index: int) -> bool:
    raw = base64.urlsafe_b64decode(encoded[1:] + "=" * (-len(encoded[1:]) % 4))
    bits = gzip.decompress(raw)
    return bool(bits[index // 8] & (0x80 >> (index % 8)))


def status_list_url(base: str, college_id: int) -> str:
    return f"{base}/api/public/credentials/status/{int(college_id)}"


def build_status_list(base: str, college_id: int, revoked: List[int]) -> Dict[str, Any]:
    url = status_list_url(base, college_id)
    doc = {"@context": [CTX_VC], "id": url, "type": ["VerifiableCredential", "BitstringStatusListCredential"],
           "issuer": college_did(college_id), "validFrom": _utc(),
           "credentialSubject": {"id": url + "#list", "type": "BitstringStatusList", "statusPurpose": "revocation",
                                 "encodedList": status_bitstring(revoked)}}
    return sign(doc, college_id)


# ---------------------------------------------------------------- taxonomy
def _load_map() -> Dict[str, Any]:
    return json.loads(MAP_PATH.read_text(encoding="utf-8"))


def skill_key(name: str) -> str:
    key = re.sub(r"\s+", " ", (name or "").strip().lower())
    return _load_map().get("aliases", {}).get(key, key)


def mappings_for(name: str, college_id: Optional[int]) -> List[Dict[str, Any]]:
    """Built-in ESCO mapping first, then any the college officer added (each with its source note)."""
    key = skill_key(name)
    out: List[Dict[str, Any]] = []
    built = _load_map()["skills"].get(key)
    if built:
        out.append({"standard": "esco", "code": built["uri"], "label": built["label"], "relation": built["relation"],
                    "source": "ESCO public API, checked 2026-12-11", "builtIn": True})
    if college_id is not None:
        for row in query_all("SELECT standard, code, label, relation, source_note FROM taxonomy_mappings WHERE college_id = $1 AND skill_key = $2", [college_id, key]):
            out.append({"standard": row["standard"], "code": row["code"], "label": row["label"], "relation": row["relation"],
                        "source": row["source_note"], "builtIn": False})
    return out


def validate_mapping(standard: str, code: str, label: str, relation: str, note: str) -> Optional[str]:
    if standard not in STANDARDS:
        return f"standard must be one of {', '.join(STANDARDS)}."
    if relation not in RELATIONS:
        return f"relation must be one of {', '.join(RELATIONS)}."
    if not (label or "").strip() or not (note or "").strip():
        return "A label and a source note are required, so every mapping can be traced to where it came from."
    code = (code or "").strip()
    if standard == "esco" and not re.fullmatch(r"http://data\.europa\.eu/esco/skill/[0-9a-f-]{36}", code):
        return "An ESCO code must be a full skill URI (http://data.europa.eu/esco/skill/<uuid>)."
    if standard == "onet" and not re.fullmatch(r"\d{2}-\d{4}\.\d{2}", code):
        return "An O*NET-SOC code looks like 15-1252.00."
    if standard == "nsqf" and not (3 <= len(code) <= 60):
        return "Enter the NSQF qualification code exactly as published by NCVET/NSDC."
    return None


# ---------------------------------------------------------------- issuance
def build_credential(*, base: str, college_id: int, college_name: str, credential_id: str, status_index: int,
                     skill: Dict[str, Any], student_hash: str, student_name: str, mappings: List[Dict[str, Any]],
                     issued: datetime, valid_until: Optional[datetime]) -> Dict[str, Any]:
    did = college_did(college_id)
    alignment = []
    for m in mappings:
        if m["standard"] == "esco":
            alignment.append({"type": "Alignment", "targetName": m["label"], "targetUrl": m["code"],
                              "targetFramework": "ESCO", "targetType": "ceasn:Competency"})
    doc: Dict[str, Any] = {
        "@context": [CTX_VC, CTX_OB],
        "id": f"{base}/api/public/credentials/{credential_id}",
        "type": ["VerifiableCredential", "OpenBadgeCredential"],
        "name": f"{skill['name']} - verified skill",
        "issuer": {"id": did, "type": ["Profile"], "name": college_name},
        "validFrom": _utc(issued),
        "credentialSubject": {
            "type": ["AchievementSubject"],
            "identifier": [{"type": "IdentityObject", "identityType": "emailAddress", "hashed": True,
                            "salt": credential_id, "identityHash": "sha256$" + student_hash}],
            "achievement": {
                "id": f"{base}/api/public/credentials/{credential_id}#achievement",
                "type": ["Achievement"], "achievementType": "Competency", "name": skill["name"],
                "description": f"Skill '{skill['name']}' verified by {college_name} on the CampusProof IQ platform.",
                "criteria": {"narrative": skill.get("evidence_summary") or "Verified by the college against submitted evidence."},
                **({"alignment": alignment} if alignment else {})}},
        "credentialStatus": {"id": f"{status_list_url(base, college_id)}#{status_index}", "type": "BitstringStatusListEntry",
                             "statusPurpose": "revocation", "statusListIndex": str(status_index),
                             "statusListCredential": status_list_url(base, college_id)},
    }
    if valid_until:
        doc["validUntil"] = _utc(valid_until)
    return sign(doc, college_id)


def hash_identity(email: str, salt: str) -> str:
    return hashlib.sha256((salt + (email or "").strip().lower()).encode()).hexdigest()


def parse_expiry(text: Optional[str]) -> Optional[datetime]:
    if not text:
        return None
    try:
        d = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
