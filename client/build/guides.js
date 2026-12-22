import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Only copy text and local fragment identifiers into the generated directory.
const text = value => value.replace(/<[^>]*>/g, "").trim().replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function guideIndex(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter(file => file.isFile() && /\.html$/i.test(file.name) && file.name !== "index.html")
    .map(({ name }) => {
      const html = readFileSync(join(directory, name), "utf8");
      const title = text(html.match(/<title>(.*?)<\/title>/is)?.[1] || name).replace(/\s*· DRDB$/i, "");
      const summary = text(html.match(/<meta name="description" content="([^"]+)"/i)?.[1] || "");
      const toc = html.match(/<nav class="toc"[^>]*>(.*?)<\/nav>/is)?.[1] || "";
      const href = encodeURIComponent(name);
      const links = Array.from(toc.matchAll(/<a href="#([\w-]+)">(.*?)<\/a>/gis), ([, id, label]) => {
        if (!html.includes(`id="${id}"`)) throw new Error(`${name} links to missing section #${id}`);
        return `<li><a href="${href}#${id}" aria-describedby="guide-${href}">${text(label).replace(/^Part \d+ · /, "")}</a></li>`;
      });
      return { title, row: `<article>
        <div><h2 id="guide-${href}"><a href="${href}">${title}</a></h2><p>${summary}</p></div>
        ${links.length ? `<ul>${links.join("\n")}</ul>` : ""}
      </article>` };
    })
    .sort((a, b) => a.title.localeCompare(b.title, "en"))
    .map(guide => guide.row).join("\n");
}

export function guides() {
  return {
    name: "drdb-guides",
    transformIndexHtml(html, ctx) {
      if (ctx.path !== "/guides/index.html") return;
      return html.replace("<!-- guide-list -->", () => guideIndex("public/guides"));
    }
  };
}
