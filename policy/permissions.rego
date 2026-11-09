package permissions

import rego.v1

default allow := false

allow if {
	some grant in input.grants
	grant.capability == input.capability
	grant.target == input.target
	grant.scope == "once"
}

allow if {
	some grant in input.grants
	grant.capability == input.capability
	grant.target == input.target
	grant.scope == "session"
}

allow if {
	some grant in input.grants
	grant.capability == input.capability
	grant.target == input.target
	grant.scope == "always"
}

allow if {
	some grant in input.grants
	grant.capability == input.capability
	grant.target == input.target
	grant.scope == "workspace"
	grant.workspace == input.workspace
}
