import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {}, withUser: vi.fn() }));
const { imageCandidates, unwrapImageLink } = await import("@/server/cover-link");

describe("cover from a link", () => {
  it("finds the real picture behind image-search links", () => {
    const pic = "https://cdn.example.com/books/atomic.jpg";
    expect(
      unwrapImageLink(
        `https://www.google.com/imgres?imgurl=${encodeURIComponent(pic)}&imgrefurl=x`,
      ),
    ).toBe(pic);
    expect(
      unwrapImageLink(`https://yandex.uz/images/search?img_url=${encodeURIComponent(pic)}`),
    ).toBe(pic);
    expect(
      unwrapImageLink(`https://www.bing.com/images/search?mediaurl=${encodeURIComponent(pic)}`),
    ).toBe(pic);
    expect(unwrapImageLink(" https://asaxiy.uz/product/kitob ")).toBe(
      "https://asaxiy.uz/product/kitob",
    );
  });

  it("lists a page's pictures best first: og:image, JSON-LD, then cover-like images", () => {
    const html = `<html><head>
      <meta property="og:image" content="/img/og.jpg">
      <script type="application/ld+json">{"@type":"Book","image":{"url":"https://x.test/ld.png"}}</script>
      </head><body>
      <img src="/logo.png" class="site-logo" width="200" height="60">
      <img data-src="/covers/main.jpg" class="product-cover" width="400" height="600">
      </body></html>`;
    const list = imageCandidates(html, "https://shop.test/p/1");
    expect(list[0]).toBe("https://shop.test/img/og.jpg");
    expect(list).toContain("https://x.test/ld.png");
    expect(list).toContain("https://shop.test/covers/main.jpg");
    expect(list).not.toContain("https://shop.test/logo.png");
  });
});
