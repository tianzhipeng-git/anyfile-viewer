// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseXmlDocument } from "@anyfile/runtime-assets/xml";

import { markupToMarkdown, parseHtmlText } from "./text";

describe("rendering-publication ./text", () => {
  it("parses HTML text without browser globals", () => {
    const doc = parseHtmlText("<!doctype html><html><head><title>Ignored</title></head><body><h1>Title</h1><p>Hello</p></body></html>");
    expect(doc.body).toBeTruthy();
    expect(doc.documentElement).toBeTruthy();
    expect(markupToMarkdown(doc.body)).toBe("# Title\n\nHello");
  });

  it("renders headings with headingOffset capped at level 6", () => {
    const doc = parseHtmlText("<h1>One</h1><h3>Three</h3><h5>Five</h5><h6>Six</h6>");
    expect(markupToMarkdown(doc.body, { headingOffset: 2 })).toBe(
      "### One\n\n##### Three\n\n###### Five\n\n###### Six",
    );
  });

  it("preserves paragraphs, line breaks, horizontal rules, lists, quotes, pre blocks, and tables", () => {
    const doc = parseHtmlText([
      "<p>First line<br>Second line</p>",
      "<hr>",
      "<ul><li>Alpha</li><li>Beta</li></ul>",
      "<blockquote><p>Outer</p><blockquote><p>Inner</p></blockquote></blockquote>",
      "<pre>\nconst x = 1;\n</pre>",
      "<table><tr><th>A</th><th>B|C</th></tr><tr><td>1</td><td>2</td></tr></table>",
    ].join(""));

    expect(markupToMarkdown(doc.body)).toBe([
      "First line",
      "Second line",
      "---",
      "- Alpha",
      "- Beta",
      "> Outer",
      "> > Inner",
      "```\nconst x = 1;\n```",
      "| A | B\\|C |",
      "| 1 | 2 |",
    ].join("\n\n"));
  });

  it("skips non-text elements like scripts, styles, images, and svgs", () => {
    const doc = parseHtmlText(
      "<div><script>alert(1)</script><style>body{color:red}</style><img alt='x'><svg><text>svg</text></svg><p>Visible</p></div>",
    );
    expect(markupToMarkdown(doc.body)).toBe("Visible");
  });

  it("supports custom tagMap for XML dialects and accepts arrays of root nodes", () => {
    const xml = parseXmlDocument(
      "<section><title>Chapter</title><poem><stanza><v>Line 1</v><v>Line 2</v></stanza></poem><empty-line/><p>End</p></section>",
      "application/xml",
    );
    const md = markupToMarkdown(Array.from(xml.documentElement.children), {
      tagMap: { title: "h1", poem: "blockquote", stanza: "div", v: "p", "empty-line": "br" },
      headingOffset: 1,
    });
    expect(md).toBe("## Chapter\n\n> Line 1\n\n> Line 2\n\nEnd");
  });
});
