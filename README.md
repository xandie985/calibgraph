# CalibGraph showcase

The project page for CalibGraph, an Atlassian Forge app that finds the Confluence pages and Jira tasks a spec change affects.

**Open it:** https://xandie985.github.io/calibgraph/

The demo runs the app's own rules in the browser, with made-up data. Nothing you type is sent anywhere.

| Path | What it is |
|---|---|
| `engine/` | Seven rule files, unmodified from the app entered in Codegeist 2026 |
| `app.js` | The demo's data and display |
| `index.html`, `style.css`, `img/` | The page |

This repository holds the page and those rule files, not the full app.

## Run it locally

```bash
python3 -m http.server 4173
```

Then open http://localhost:4173. There is nothing to install or build.

MIT licence. An independent project, not made or endorsed by Atlassian or NASA.
