/** Minimal inline markdown → HTML for our OWN changelog text (trusted): escape, then code / bold /
 *  em / links. Order matters: escape first so code/bold operate on escaped text. */
export function inline(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<![*\w])\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) => {
      // CHANGELOG.md lives at the repository root. Site links are root-relative.
      const file = href.replace(/^\.\//, "");
      const target = /^[\w.-]+(?:\/[\w.-]+)*\.md(?:[?#].*)?$/i.test(file)
        ? "https://github.com/zachshallbetter/fundamental-engine/blob/main/" + file
        : href;
      return '<a href="' + target.replace(/"/g, "&quot;") + '">' + label + "</a>";
    });
}
