const { expect } = require("chai");

require("../../js/features/learn.js");

describe("Lesson preview security", () => {
  const preview = (html) =>
    W.learn._internal.lessonPreviewText(html);

  it("preserves readable formatted text", () => {
    expect(preview("<p>Hello <b>Weaver</b></p>"))
      .to.equal("Hello Weaver");
  });

  it("removes script content", () => {
    const html = "<script>bad()</script><p>Safe</p>";
    expect(preview(html)).to.equal("Safe");
  });

  it("removes style content", () => {
    expect(preview("<style>body{}</style>Safe"))
      .to.equal("Safe");
  });

  it("handles malformed markup", () => {
    expect(preview("<p>Hello <b>World"))
      .to.equal("Hello World");
  });

  it("limits preview length", () => {
    expect(preview("a".repeat(200))).to.have.length(100);
  });

  it("handles missing content", () => {
    expect(preview(null)).to.equal("");
  });
});
