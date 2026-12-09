# Packed consumer runtime verification

Candidate for #1342; related #1270 and #1273.

`pnpm build && pnpm check:consumer` installs the core tarball in a temporary npm project and executes `scripts/fixtures/packed-headless.mjs` against its public package exports. The fixture checks channel registration, unknown channel behavior, live input changes, removal, an agent moving toward a body, callback cessation after removal, and destruction with an active agent. It asserts that browser globals are absent. The check reports the tarball SHA-256 and installed package version; it deletes temporary projects unless KEEP_CONSUMER=1.

The [clean-consumer CI job](https://github.com/zachshallbetter/fundamental-engine/actions/runs/47498026756/job/145606051120) passed at `abe471acbb3ad18d687714f7c3937a6d88887bfc`. The local fixture passed seven cases against packed core 0.12.0 (SHA-256 `61d84ccf3b71b4bc655688d1818968840740632da4e2d76a66f1f59cb115056d`).

A local Chromium 156 smoke test of the retained packed React, Vanilla and Web Component builds confirmed that each wrote the density CSS property and responded to pointer enter and leave. Detaching the Web Component root left an empty field query. React and Vanilla teardown, additional browsers, and the remaining integration criteria are open in #1342 and #1356.

Follow-ups: use #1273 for release acceptance, #1313 for the independent headless workflow baseline and governed adapter, and #1316 for comparative benefit. Do not promote experimental APIs or change release policy on the strength of this fixture.
