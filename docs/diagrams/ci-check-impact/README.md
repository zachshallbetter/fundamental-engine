# Packed-consumer check

The example compares [89e9b9c0 to 74172468](https://github.com/zachshallbetter/fundamental-engine/compare/89e9b9c0b2fc...74172468508681477d0e632041bcf2657d40658a).
The custom renderer uses the built-in GitHub Actions jobs extractor and displays
workflow conditions and prerequisites. Those declarations describe when a check
is configured to run. Actual job outcomes come from the CI run.

From the repository root, with [Projections 0.8.0](https://github.com/githubnext/projections/releases/tag/v0.8.0):

```sh
npm ci --prefix .github/projections/ci-check-impact/renderer
npm run build --prefix .github/projections/ci-check-impact/renderer
projections check -p ci-check-impact --trust --scenario rename --scenario consumer

scratch=$(mktemp -d)
projections compare 89e9b9c0b2fc..741724685086 -p ci-check-impact \
  --definition-revision working-tree --trust --output "$scratch/comparison.json"
projections show --from "$scratch/comparison.json" --projections .github/projections \
  --trust --theme dark --fit --focus changes --max-width 760 --max-height 510 \
  --png docs/diagrams/ci-check-impact/consumer-diff.png
for side in before after; do
  projections show --from "$scratch/comparison.json" --projections .github/projections \
    --trust --theme dark --fit --entity job:changes --max-width 760 --max-height 510 \
    --side "$side" --png "$scratch/$side.png"
done
```

Combine the before, diff, and after stills as three APNG frames with Pillow:

```sh
python3 - "$scratch" <<'PY'
from pathlib import Path
from PIL import Image
import sys

scratch = Path(sys.argv[1])
dest = Path("docs/diagrams/ci-check-impact")
paths = [scratch / "before.png", dest / "consumer-diff.png", scratch / "after.png"]
frames = [Image.open(path).convert("RGBA") for path in paths]
size = (max(frame.width for frame in frames), max(frame.height for frame in frames))
canvases = []
for frame in frames:
    canvas = Image.new("RGBA", size)
    canvas.alpha_composite(frame, ((size[0] - frame.width) // 2, 0))
    canvases.append(canvas)
canvases[0].save(dest / "consumer-change.png", save_all=True,
                 append_images=canvases[1:], duration=[1200, 2800, 1800], loop=0)
PY
```
