# Contributing to skin-agent

This private repository contains a Pi Agent derivative for CS2 market analysis. Follow `AGENTS.md` and preserve upstream attribution in `LICENSE` and `UPSTREAM.json`.

Keep changes focused on the product. Retain native session, model and terminal behavior unless a change explicitly requires otherwise. Do not restore upstream public-package release automation.

Before submitting changes, run `npm run check` and the relevant targeted tests. Business changes use `npm run test:skin`; maintained scripts use `npm run test:scripts`. Build and validate packaged resources for distribution changes. Use fake credentials and injected HTTP responses; do not run paid-provider tests incidentally.

Use concise English commit messages and describe the behavior, validation and remaining limitations. Never commit API keys, local profiles, sessions, generated builds or private documentation. Keep the repository private unless the owner explicitly authorizes a change.
