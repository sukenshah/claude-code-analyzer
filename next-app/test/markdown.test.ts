import { describe, it, expect } from "vitest";
import { renderMarkdown } from "../lib/markdown";

describe("renderMarkdown", () => {
  it("neutralises XSS vectors", () => {
    const out = renderMarkdown(
      "<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n<a href=\"javascript:alert(1)\" onclick=\"x()\">y</a>",
    );
    expect(out).not.toMatch(/onerror|onclick|<script|javascript:/i);
  });
  it("renders normal markdown", () => {
    const out = renderMarkdown("# T\n\n- a\n- b\n\n`c`\n\n[l](https://e.com)");
    expect(out).toContain("<h1");
    expect(out).toContain("<li>a</li>");
    expect(out).toContain("<code>c</code>");
    expect(out).toContain('href="https://e.com"');
  });
});
