# RepoSherlock/docs/

Drop documentation here — PDF, Markdown, plain text or log files — and the
`reposherlock-setup` workflow uploads every file in this folder to
`POST /docs/upload` so the Doc Assistant can answer questions from it.

Locally, upload through the Doc Assistant tab instead; nothing indexes this
folder automatically outside CI.

Supported: `.pdf` `.md` `.txt` `.log`
