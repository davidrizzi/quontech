# QuonTech Asset Management

Website of Group 8, USI Lugano Asset Management Challenge 2026, published with GitHub Pages at
https://davidrizzi.github.io/quontech/

## Structure

| Path | Content |
|---|---|
| `index.html` | One-page dashboard: performance, investment process, portfolio, research, documents, team |
| `portfolio.html`, `documents.html`, `team.html`, `about.html`, `contact.html`, `404.html` | Individual pages (same URLs as before) |
| `assets/css/site.css`, `assets/js/site.js` | Shared stylesheet and script for every page |
| `assets/fonts/` | Self-hosted Inter and Playfair Display (SIL Open Font License) |
| `assets/img/team/<surname>.jpg` | Team photographs |
| `assets/img/favicon.png`, `apple-touch-icon.png` | Monogram cropped from `logo_navy.png` |
| `logo_*.png` | Original QuonTech logos |
| `reports/` | Round reports, presentations and portfolio descriptions (PDF) |
| `data/portfolio_config.json` | Official Bloomberg holdings of each round (also feeds the holdings explorer) |
| `data/portfolio_performance.json` | Validated daily NAV, written by the GitHub Action |
| `scripts/`, `tests/`, `.github/workflows/` | Daily NAV tracker (see `scripts/README_TRACKER.md`) |

## Data on the site

All changing figures (NAV, returns, volatility, Sharpe, holdings, weights, valuation date) are read at page load
from the two files in `data/`. When the workflow commits a new close, the site shows it automatically.
Ex ante risk figures and backtest results come from the round reports and are labelled as such.

## Updating

- New round documents: add the PDF to `reports/` with the name listed in `assets/js/site.js` (`DOCS`).
- New holdings: add a period to `data/portfolio_config.json` (see `scripts/README_TRACKER.md`); add `name` and
  `sleeve` (`ETF`, `Discretionary` or `Quantitative`) to each position so the holdings explorer can label it.
- After editing `assets/css/site.css` or `assets/js/site.js`, raise the `?v=` number in the `<link>` and `<script>` tags of every page so browsers load the new files at once.
