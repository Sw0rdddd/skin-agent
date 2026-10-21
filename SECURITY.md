# Security and Data Boundaries

skin runs locally with the current operating-system user's permissions. Its CLI exposes domain-specific market and web tools, not arbitrary shell, code or file tools. The retained Pi runtime is not a security sandbox; only run trusted source and dependencies.

API credentials and native sessions live in `~/.skin/agent/` or an explicitly configured profile directory. Credentials are not sent in business-tool results. Native sessions can include user messages, holdings, tool summaries and bounded webpage excerpts; protect the profile directory accordingly. Full market datasets remain in bounded process memory and are not exported or stored in a separate market database.

Treat fetched pages, search snippets and community content as untrusted evidence. Prompt-level topic restrictions and source checks do not guarantee model behavior or prevent every prompt-injection attempt.

Do not post credentials, full conversations or holdings in public issues. For a security problem, contact the repository owner through a private channel and share only the minimum redacted reproduction needed. Never upload `.env` files, auth stores, session logs or generated artifacts to this repository.
