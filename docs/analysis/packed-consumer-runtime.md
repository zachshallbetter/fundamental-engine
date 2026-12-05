# Packed consumer runtime verification

Candidate for #1342; related #1270 and #1273.

`pnpm build && pnpm check:consumer` installs the core tarball in a temporary npm project and executes `scripts/fixtures/packed-headless.mjs` against its public package exports. The fixture checks channel registration, unknown channel behavior, live input changes, removal, an agent moving toward a body, callback cessation after removal, and destruction with an active agent. It asserts that browser globals are absent. The check reports the tarball SHA-256 and installed package version; it deletes temporary projects unless KEEP_CONSUMER=1.

This is runtime smoke coverage, not whole-engine conformance, a policy workflow, scientific validation, or evidence of comparative benefit. The scaffolded browser consumers still need live browser interaction and teardown coverage. The new fixture has not yet been executed against a packed build; full clean-consumer verification is required before landing.

Follow-ups: use #1273 for release acceptance, #1313 for the independent headless workflow baseline and governed adapter, and #1316 for comparative benefit. Do not promote experimental APIs or change release policy on the strength of this fixture.
