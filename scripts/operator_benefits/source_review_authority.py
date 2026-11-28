"""Immutable authority-input ceiling for source-review decisions."""
from __future__ import annotations

from dataclasses import dataclass


SOURCE_REVIEW_FLAGS = frozenset({
    "entity_binding_non_proven",
    "entity_binding_unresolved",
    "entity_binding_conflict",
    "historical_marker",
    "binding_source_missing_or_null",
    "non_null_reason",
    "unsafe_transport",
    "blocked_required_fields",
    "duplicate_occurrence",
})
REVIEW_STATUSES = frozenset({"pending", "pending_independent_authority", "complete_independent_authority"})
BODY_REVIEWS = frozenset({"pending", "retained_span_exact_match", "retained_span_no_match"})
CHECK_TIME_REVIEWS = frozenset({"pending", "substantive_reachable_2xx", "not_substantive_or_unreachable"})
ENTITY_REVIEWS = frozenset({"pending", "exact_entity", "public_agency_exact_record", "third_party", "group_only", "unresolved"})
RIGHTS_REVIEWS = frozenset({
    "pending", "official_factual_paraphrase_policy", "explicit_permissive_reuse",
    "explicit_quote_permission", "public_access_only", "explicit_prohibition", "unavailable",
})
SOURCE_KIND_REVIEWS = frozenset({"pending", "company_owned_page", "public_agency_record", "third_party_page", "unresolved"})


@dataclass(frozen=True)
class AuthorityMaximum:
    decision: str
    source_kind: str | None = None
    entity_scope: str | None = None
    rights_status: str | None = None
    reason_code: str = "authority_input_incomplete"


def derive_authority_maximum(authority: dict) -> AuthorityMaximum:
    """Return the strongest decision independently supported by one authority row."""
    if (
        authority.get("review_status") != "complete_independent_authority"
        or authority.get("flags")
        or authority.get("blocked_occurrence_count") != 0
        or authority.get("duplicate_occurrence_count") != 0
        or authority.get("body_integrity_review") != "retained_span_exact_match"
        or authority.get("check_time_review") != "substantive_reachable_2xx"
    ):
        return AuthorityMaximum("reject")

    entity = authority.get("entity_review")
    rights = authority.get("rights_review")
    kind = authority.get("source_kind_review")
    if not isinstance(entity, str) or not isinstance(rights, str) or not isinstance(kind, str):
        return AuthorityMaximum("reject")
    official: dict[tuple[str, str], tuple[str, str]] = {
        ("company_owned_page", "exact_entity"): ("company_owned", "exact_entity"),
        ("public_agency_record", "public_agency_exact_record"): ("public_agency", "public_agency_exact_record"),
    }
    if (kind, entity) in official:
        source_kind, scope = official[(kind, entity)]
        if rights == "explicit_quote_permission":
            return AuthorityMaximum("registry_row", source_kind, scope, "quote_allowed", "official_explicit_quote_permission")
        if rights in {"official_factual_paraphrase_policy", "explicit_permissive_reuse"}:
            return AuthorityMaximum("registry_row", source_kind, scope, "paraphrase_allowed", "official_exact_factual_paraphrase")
        return AuthorityMaximum("reject")
    if kind == "third_party_page" and entity == "third_party":
        if rights == "explicit_permissive_reuse":
            return AuthorityMaximum("registry_row", "third_party_public", "third_party", "paraphrase_allowed", "third_party_explicit_permissive_reuse")
        if rights == "public_access_only":
            return AuthorityMaximum("registry_row", "third_party_public", "third_party", "discovery_only", "third_party_discovery_only")
    return AuthorityMaximum("reject")


def registry_decision_is_within_authority(authority: dict, decision: dict) -> bool:
    """Require a registry decision to repeat, never replace, authority conclusions."""
    maximum = derive_authority_maximum(authority)
    return maximum.decision == "registry_row" and (
        decision.get("http_reachability") == "reachable_2xx"
        and decision.get("retained_span_entailment") == "exact_match"
        and decision.get("entity_evidence_result") == authority.get("entity_review")
        and decision.get("rights_basis") == authority.get("rights_review")
        and decision.get("source_kind_basis") == authority.get("source_kind_review")
        and decision.get("source_kind") == maximum.source_kind
        and decision.get("entity_scope") == maximum.entity_scope
        and decision.get("rights_status") == maximum.rights_status
        and decision.get("reason_codes") == [maximum.reason_code]
    )
