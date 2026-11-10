package permissions

import rego.v1

default decision := {"outcome": "deny", "reason": "unsupported-capability"}

matching_grant if {
	some grant in input.grants
	grant.capability == input.capability
	grant.target == input.target
	grant.scope in {"once", "session", "always"}
}

matching_grant if {
	some grant in input.grants
	grant.capability == input.capability
	grant.target == input.target
	grant.scope == "workspace"
	grant.workspace == input.workspace
}

network_facts_valid if {
	input.facts.kind == "network.fetch"
	input.facts.origin == input.target
	input.facts.protocol == "https:"
	input.facts.method == "GET"
	input.facts.hasCredentials == false
}

network_facts_valid if {
	input.facts.kind == "network.fetch"
	input.facts.origin == input.target
	input.facts.protocol == "http:"
	input.facts.method == "GET"
	input.facts.hasCredentials == false
	input.facts.httpAllowed == true
}

external_facts_valid if {
	input.facts.kind == "external.open"
	input.facts.origin == input.target
	input.facts.protocol in {"http:", "https:"}
	input.facts.hasCredentials == false
}

clipboard_facts_valid if {
	input.facts.kind == "clipboard.write"
	input.facts.format == "review-script-v1"
	"text/plain" in input.facts.mimeTypes
	"text/html" in input.facts.mimeTypes
}

project_format_valid if {
	input.facts.kind == "project.apply"
	input.facts.format == "story-v1"
}

project_target_valid if {
	input.facts.projectId == input.target
	count(input.facts.targetIds) > 0
	every target_id in input.facts.targetIds {
		is_string(target_id)
		count(target_id) > 0
		target_id in input.facts.currentTargetIds
	}
}

project_digest_valid if {
	input.facts.proposalDigestValid == true
}

project_revision_valid if {
	input.facts.expectedRevision == input.facts.currentRevision
	input.facts.expectedRevision != ""
}

decision := {"outcome": "deny", "reason": "invalid-network-request"} if {
	input.capability == "network.fetch"
	not network_facts_valid
}

decision := {"outcome": "request-approval", "reason": "missing-grant"} if {
	input.capability == "network.fetch"
	network_facts_valid
	not matching_grant
}

decision := {"outcome": "allow", "reason": "matching-grant"} if {
	input.capability == "network.fetch"
	network_facts_valid
	matching_grant
}

decision := {"outcome": "deny", "reason": "invalid-external-url"} if {
	input.capability == "external.open"
	not external_facts_valid
}

decision := {"outcome": "request-approval", "reason": "missing-grant"} if {
	input.capability == "external.open"
	external_facts_valid
	not matching_grant
}

decision := {"outcome": "allow", "reason": "matching-grant"} if {
	input.capability == "external.open"
	external_facts_valid
	matching_grant
}

decision := {"outcome": "deny", "reason": "invalid-clipboard-payload"} if {
	input.capability == "clipboard.write"
	not clipboard_facts_valid
}

decision := {"outcome": "request-approval", "reason": "missing-grant"} if {
	input.capability == "clipboard.write"
	clipboard_facts_valid
	not matching_grant
}

decision := {"outcome": "allow", "reason": "matching-grant"} if {
	input.capability == "clipboard.write"
	clipboard_facts_valid
	matching_grant
}

decision := {"outcome": "deny", "reason": "invalid-proposal-format"} if {
	input.capability == "project.apply"
	not project_format_valid
}

decision := {"outcome": "deny", "reason": "invalid-proposal-target"} if {
	input.capability == "project.apply"
	project_format_valid
	not project_target_valid
}

decision := {"outcome": "deny", "reason": "invalid-proposal-digest"} if {
	input.capability == "project.apply"
	project_format_valid
	project_target_valid
	not project_digest_valid
}

decision := {"outcome": "deny", "reason": "stale-proposal"} if {
	input.capability == "project.apply"
	project_format_valid
	project_target_valid
	project_digest_valid
	not project_revision_valid
}

decision := {"outcome": "request-approval", "reason": "missing-grant"} if {
	input.capability == "project.apply"
	project_format_valid
	project_target_valid
	project_digest_valid
	project_revision_valid
	not matching_grant
}

decision := {"outcome": "allow", "reason": "matching-grant"} if {
	input.capability == "project.apply"
	project_format_valid
	project_target_valid
	project_digest_valid
	project_revision_valid
	matching_grant
}
