import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {}, withUser: vi.fn() }));
const {
  amazonAsin,
  bingPictures,
  googleBooksId,
  imageCandidates,
  isbnIn,
  searchQueryOf,
  slugWords,
  unwrapImageLink,
} = await import("@/server/cover-link");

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

describe("cover when the page shows nothing", () => {
  it("reads what was searched, without 'book cover' words", () => {
    expect(
      searchQueryOf("https://www.google.com/search?q=atomic+habits+book+cover&udm=2#vhid=x"),
    ).toBe("atomic habits");
    expect(searchQueryOf("https://yandex.uz/images/search?text=o%27tkan+kunlar+kitob")).toBe(
      "o'tkan kunlar",
    );
    expect(searchQueryOf("https://example.com/?q=x")).toBeNull();
  });
  it("finds ISBNs and Google Books ids in links", () => {
    expect(isbnIn("https://www.amazon.com/Atomic-Habits/dp/0735211299")).toBe("0735211299");
    expect(isbnIn("https://shop.uz/book?isbn=978-9943-01-234-5")).toBe("9789943012345");
    expect(isbnIn("https://www.amazon.com/dp/B07D23CFGR")).toBeNull();
    expect(amazonAsin("https://www.amazon.com/Atomic-Habits-ebook/dp/B07D23CFGR?tag=x")).toBe(
      "B07D23CFGR",
    );
    expect(amazonAsin("https://www.amazon.de/gp/product/0735211299/")).toBe("0735211299");
    expect(amazonAsin("https://example.com/dp/B07D23CFGR")).toBeNull();
    expect(googleBooksId("https://books.google.com/books?id=XfFvDwAAQBAJ")).toBe("XfFvDwAAQBAJ");
    expect(googleBooksId("https://www.google.com/books/edition/Atomic_Habits/XfFvDwAAQBAJ")).toBe(
      "XfFvDwAAQBAJ",
    );
  });
  it("turns a shop link's slug into words", () => {
    expect(slugWords("https://uzum.uz/uz/product/sariq-devni-minib-1093111")).toBe(
      "sariq devni minib",
    );
    expect(slugWords("https://kitobxon.com/uz/kitob/sariq_devni_minib")).toBe("sariq devni minib");
    expect(slugWords("https://example.com/p/12345")).toBeNull();
  });
  it("reads the original pictures of an image search page", () => {
    const html =
      '<a class="iusc" m="{&quot;murl&quot;:&quot;https://images.uzum.uz/a/original.jpg&quot;,&quot;t&quot;:&quot;x&quot;}"></a>' +
      '<a m="{&quot;murl&quot;:&quot;https://cdn.example.com/b.png?w=1&amp;h=2&quot;}"></a>';
    expect(bingPictures(html)).toEqual([
      "https://images.uzum.uz/a/original.jpg",
      "https://cdn.example.com/b.png?w=1&h=2",
    ]);
  });
});
