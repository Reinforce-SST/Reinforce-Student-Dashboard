"""Shared canonical user validation and batched Firestore profile lookups."""

from typing import Any, Dict, Iterable, List, Optional

USERS_COLLECTION = "users"


def is_canonical_user_doc(doc_id: str, data: Optional[Dict[str, Any]]) -> bool:
    """Return True when a Firestore user snapshot is a canonical `users/{uid}` profile."""
    candidate = (doc_id or "").strip()
    if not candidate or not isinstance(data, dict):
        return False
    return data.get("id") == candidate


def canonical_user_exists(db: Any, user_id: str) -> bool:
    """Check whether a canonical `users/{uid}` document exists for `user_id`."""
    candidate = (user_id or "").strip()
    if not candidate:
        return False
    snapshot = db.collection(USERS_COLLECTION).document(candidate).get()
    return bool(
        getattr(snapshot, "exists", False)
        and is_canonical_user_doc(candidate, snapshot.to_dict() or {})
    )


def batch_get_user_docs(db: Any, uids: Iterable[str]) -> Dict[str, Dict[str, Any]]:
    """Batch-fetch user documents by UID using `db.get_all` with sequential fallback.

    Returns a mapping of `uid -> doc_dict` for existing documents.
    """
    unique_uids: List[str] = []
    seen = set()
    for raw in uids:
        uid = (raw or "").strip()
        if uid and uid not in seen:
            seen.add(uid)
            unique_uids.append(uid)

    if not unique_uids:
        return {}

    users_col = db.collection(USERS_COLLECTION)
    results: Dict[str, Dict[str, Any]] = {}

    if hasattr(db, "get_all"):
        try:
            for start in range(0, len(unique_uids), 100):
                chunk = unique_uids[start : start + 100]
                refs = [users_col.document(uid) for uid in chunk]
                for snap in db.get_all(refs):
                    if getattr(snap, "exists", False):
                        results[snap.id] = snap.to_dict() or {}
            return results
        except Exception:
            results.clear()

    for uid in unique_uids:
        snap = users_col.document(uid).get()
        if getattr(snap, "exists", False):
            results[uid] = snap.to_dict() or {}
    return results
