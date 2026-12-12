# The consumer gate joins Fundamental Engine CI

The consumer job joins CI and waits for the changes and gate jobs. The [source comparison](https://github.com/zachshallbetter/fundamental-engine/compare/89e9b9c0b2fc94f1502815f5dbc528b72faba8b3...74172468508681477d0e632041bcf2657d40658a) is pinned to the revisions recorded in [comparison.json](comparison.json).

## Replay

With [Projections v0.5.0](https://github.com/githubnext/projections/releases/tag/v0.5.0), jq, and FFmpeg installed, run from this directory. The same saved comparison drives the still and the animation.

```sh
output=$(mktemp -d)
projections show --from comparison.json --theme dark --frames "$output/frames" --fps 8 --width 960 --height 600
jq -r '.frames | (.[] | "file \(.file)\nduration \(.durationMs / 1000)"), ("file \(.[-1].file)")' \
  "$output/frames/frames.json" > "$output/frames/frames.txt"
ffmpeg -loglevel error -f concat -i "$output/frames/frames.txt" -vf format=rgba \
  -fps_mode vfr -plays 0 -f apng "$output/change-dark.png"
```

For a new change, copy [the definition](projection.json) to `.github/projections/ci-jobs/projection.json` in a disposable checkout. From that checkout, run `projections compare BEFORE..AFTER -p ci-jobs --definition-revision working-tree --output comparison.json` and replay the new comparison with the commands above.
