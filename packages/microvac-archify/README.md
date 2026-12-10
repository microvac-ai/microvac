# Archify integration — work in progress

This directory is not a functional plugin. The path-name filter is an initial
unit-test seam only: it is not an authorization check, does not inspect file
contents, and does not prevent symlink or race-condition escapes. Do not use it
to permit reading a repository. No server route or repository access is enabled.

The integration still requires company-scoped authorization, safe filesystem
isolation, resource limits, a network-isolated Archify runtime, protected
reports, distribution provenance and licence verification, and independent
security review before it is usable.
