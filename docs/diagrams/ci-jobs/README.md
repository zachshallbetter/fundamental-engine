# Fundamental Engine CI jobs and their prerequisites

This dark overview uses [`.github/workflows/ci.yml`](https://github.com/zachshallbetter/fundamental-engine/blob/bbaa5de9a5de890647b96c81218a2e20d89395af/.github/workflows/ci.yml)
at `bbaa5de9a5de890647b96c81218a2e20d89395af`.

Regenerate it from an isolated checkout with [Projections v0.5.0](https://github.com/githubnext/projections/releases/tag/v0.5.0).

```sh
sh docs/diagrams/ci-jobs/render.sh bbaa5de9a5de890647b96c81218a2e20d89395af
```

When the source graph changes, render the new revision and update the source link.

## Review workflow changes

[Projections](https://github.com/githubnext/projections) extracts the
[CI job graph](../../../.github/projections/ci-jobs/projection.json) for changes
to the CI workflow or its projection setup. It also records the graph on each
push to `main` so the comparison has the exact base revision.

When a PR changes the graph, the Projections comment embeds a light or dark
comparison image and links the interactive `projections.ci-jobs` artifact for
that PR's head commit. The images live under `pull/<number>/compare/` on the
`projections-snapshots` branch, which has automatic Vercel deployments disabled.
Enable **Pull Request Artifacts** under **Feature preview** in GitHub to open
the interactive comparison in the PR's **Artifacts** tab. See the
[Projections guide](https://github.com/githubnext/projections/blob/main/docs/setup/pull-request-artifacts.md).
