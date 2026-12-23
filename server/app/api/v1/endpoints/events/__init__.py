"""Events System API package.

Decomposed from the original 5,000+ LOC monolith into focused domain modules:
- common.py: shared constants, Firestore helpers, eligibility & matrix access checks
- discovery.py: public/member event listing, detail, and my-registration
- rsvp.py: solo/team RSVP registration and cancellation
- teams.py: team pool, formation, invites, squad merging, and roster locking
- feedback_spg.py: event feedback and post-event SPG conversion/disband decisions
- admin.py: event CRUD, media upload, registrations, CSV, roll-call, winners
- matrix.py: dynamic Event Matrix columns, cells, batch updates, settings
- operations.py: track switching, project submissions, idea attachment, exports

This package facade re-exports router, db, run_event_transaction, and all
endpoint callables so existing callers and test suites remain 100% compatible.
"""

from app.services.firebase import db, upload_file_to_storage
from app.schemas.events import *  # noqa: F401,F403
from .common import (
    EVENTS_COLLECTION,
    REGISTRATIONS_SUBCOLLECTION,
    FEEDBACK_SUBCOLLECTION,
    USERS_COLLECTION,
    SPGS_COLLECTION,
    CONTRIBUTIONS_COLLECTION,
    EVENT_SLUGS_COLLECTION,
    IDEAS_COLLECTION,
    _events_summary_cache,
    _default_run_event_transaction as run_event_transaction,
    invalidate_events_cache,
    _get_event_doc_or_404,
    _doc_to_event_document,
    _doc_to_event_summary,
    _get_all_event_summaries,
    _parse_utc,
    _active_registration,
    _registrations_for_user,
    _user_own_registrations,
    _check_member_eligibility,
    _check_matrix_access,
    _hydrate_single_registration_profiles,
    _validate_learning_resource_ids,
    _sanitize_csv_cell,
    _sync_user_points,
)
from . import discovery, rsvp, teams, feedback_spg, admin, matrix, operations
from .discovery import list_events, get_event_detail, get_my_registration
from .rsvp import register_for_event, cancel_registration
from .teams import (
    get_team_pool,
    create_or_update_team,
    invite_team_member,
    decline_team_invite,
    merge_team,
    leave_team,
    lock_team_roster,
    unlock_team_roster,
    admin_update_team_roster,
)
from .feedback_spg import submit_event_feedback, event_spg_decision
from .admin import (
    upload_event_media,
    create_event,
    update_event,
    update_event_status,
    list_event_registrations,
    download_event_attendance_csv,
    update_registration_attendance,
    add_manual_event_registration,
    submit_attendance_roll_call,
    set_event_winners,
    award_event_winners,
    get_event_feedback_summary,
)
from .matrix import (
    get_event_matrix,
    create_matrix_column,
    delete_matrix_column,
    update_matrix_cell,
    batch_update_matrix,
    assign_all_matrix_column,
    update_matrix_attendance,
    update_matrix_access,
    update_matrix_settings,
    _validate_cell_value,
    _apply_matrix_attendance,
    _sync_matrix_contribution_award,
)
from .operations import (
    update_registration_track,
    submit_event_project,
    attach_registration_idea,
    update_member_custom_responses,
    export_comprehensive_event_data,
)

from .common import router
