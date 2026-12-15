const { expect } = require("chai");

require("../../js/api/prices.js");

describe("Provider URL security", () => {
  const api = () => W.api._internal;

  const invalid = [
    "https://coinpaprika.com.example.org/v1/tickers",
    "https://fakecoinpaprika.com/v1/tickers",
    "https://example.org/coinpaprika.com/tickers",
    "https://example.org/tickers?q=coinpaprika.com",
    "https://coinpaprika.com@example.org/tickers",
    "https://user:pass@api.coinpaprika.com/tickers",
    "http://api.coinpaprika.com/tickers",
    "https://api.coinpaprika.com:8443/tickers",
    "javascript:void(0)",
    "not-a-url"
  ];

  for (const url of invalid) {
    it(`does not trust ${url}`, () => {
      expect(api().resourceForUrl(url))
        .to.equal("external-data");
    });
  }

  it("recognizes genuine CoinPaprika markets", () => {
    expect(api().resourceForUrl(
      "https://api.coinpaprika.com/v1/tickers"
    )).to.equal("markets");
  });

  it("recognizes genuine Binance charts", () => {
    expect(api().resourceForUrl(
      "https://api.binance.com/api/v3/klines"
    )).to.equal("chart");
  });

  it("recognizes the genuine fear-greed endpoint", () => {
    expect(api().schemaForUrl(
      "https://api.alternative.me/fng/?limit=1"
    )).to.equal("fearGreed");
  });

  it("rejects an impersonated fear-greed endpoint", () => {
    expect(api().schemaForUrl(
      "https://alternative.me.example.org/fng/"
    )).to.equal(null);
  });

  it("rejects unrelated fear-greed paths", () => {
    expect(api().schemaForUrl(
      "https://api.alternative.me/fng-fake"
    )).to.equal(null);
  });
});
