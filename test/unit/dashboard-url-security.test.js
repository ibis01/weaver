const { expect } = require("chai");

require("../../js/ui/dashboard.js");

describe("Dashboard image URL security", () => {
  const validate = (url) =>
    W.dashboard._internal.safeImageUrl(url);

  const rejected = [
    "https://fakecoingecko.com/logo.png",
    "https://coingecko.com.example.org/logo.png",
    "https://example.org/coingecko.com/logo.png",
    "https://example.org/?host=coingecko.com",
    "https://coingecko.com@example.org/logo.png",
    "https://user:pass@assets.coingecko.com/logo.png",
    "http://assets.coingecko.com/logo.png",
    "https://assets.coingecko.com:8443/logo.png",
    "javascript:void(0)",
    "data:image/png;base64,AAAA",
    "",
    null,
    undefined,
    123
  ];

  rejected.forEach((url, index) => {
    it(`rejects unsafe input ${index + 1}`, () => {
      expect(validate(url)).to.equal(null);
    });
  });

  it("accepts the genuine CoinGecko domain", () => {
    const url = "https://coingecko.com/logo.png";
    expect(validate(url)).to.equal(url);
  });

  it("accepts the genuine CoinGecko asset host", () => {
    const url = "https://assets.coingecko.com/logo.png";
    expect(validate(url)).to.equal(url);
  });

  it("normalizes mixed-case hostnames", () => {
    expect(validate(
      "https://ASSETS.CoinGecko.com/logo.png"
    )).to.equal(
      "https://assets.coingecko.com/logo.png"
    );
  });
});
