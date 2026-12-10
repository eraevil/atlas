# Contributing

Thanks for taking a look at Atlas.

## Development

```bash
npm install
npm run dev
```

- API: <http://127.0.0.1:8787>
- Web: <http://127.0.0.1:5173>

`npm run mock:llm` starts an OpenAI-compatible mock at `http://127.0.0.1:9911/v1`; it is useful when you do not want to call a real model while developing.

## Checks

Please run these before opening a pull request:

```bash
npm run typecheck
npm test
npm run build
```

## Data and secrets

- `data/` contains knowledge bases, sessions, provider configs and API keys. It is gitignored; never commit it.
- Never commit `.env`, real API keys, private documents or screenshots containing personal data.
- Keep generated `dist/` and `node_modules/` out of commits.

## Pull requests

- Keep changes focused and describe the user-visible effect.
- For UI changes, include a screenshot or a short screen recording.
- For new document formats or model providers, add a note to the README and a test where practical.
