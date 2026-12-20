# Contributing to wizmoni

Thank you for wanting to make wizmoni better. Bug reports, ideas, documentation fixes and code are all welcome.

## Ways to help

- **Try it and tell us what broke.** A clear [bug report](https://github.com/ChessWizard/wizmoni/issues/new?template=bug_report.yml) with the version and the steps is the most useful contribution there is.
- **Ask and answer questions** in [Discussions](https://github.com/ChessWizard/wizmoni/discussions).
- **Propose a feature** with a [feature request](https://github.com/ChessWizard/wizmoni/issues/new?template=feature_request.yml): describe the problem first, then the change you have in mind.
- **Improve the documentation.** Every page exists in English (`docs/en`) and Turkish (`docs/tr`); a fix in one language is welcome even if you cannot write the other.
- **Add a resource kind, a rule or a flow action.** The [development guide](docs/en/14-development.md) walks through each.
- **Star the repository** if wizmoni is useful to you; it helps other people find it.

Issues labelled `good first issue` are small, well-described starting points.

## Getting started

You need Node.js 22, Docker and Git.

```bash
git clone https://github.com/ChessWizard/wizmoni.git && cd wizmoni
docker compose -f docker-compose.dev.yml up -d
cp .env.example .env
npm install
npm run db:migrate
npm run dev
```

Set `AUTH_SECRET` in `.env` first (`openssl rand -base64 48`). The console opens at http://localhost:3200; `npm run demo:nats` gives it traffic to look at. See [Working on wizmoni](docs/en/14-development.md) and [How the code is organised](docs/en/13-architecture.md).

## Before you open a pull request

```bash
npm run typecheck
npm run lint
npm test
```

The tests that need PostgreSQL run when `WIZMONI_TEST_DATABASE_URL` names a database they may wipe. With the development database:

```bash
docker compose -f docker-compose.dev.yml exec postgres createdb -U wizmoni wizmoni_test
export WIZMONI_TEST_DATABASE_URL=postgresql://wizmoni:wizmoni@localhost:55432/wizmoni_test
DATABASE_URL=$WIZMONI_TEST_DATABASE_URL npx prisma migrate deploy
DATABASE_URL=$WIZMONI_TEST_DATABASE_URL npm test
```

The CI workflow runs the same suite on every pull request.

- Keep a pull request to one change, and describe what it changes for the person using wizmoni.
- Follow the layering the architecture test enforces: `core` ← `services` ← `features` ← `app`.
- Every text a person reads goes through the translations in `src/shared/i18n/messages` (`en.json` and `tr.json`).
- A schema change comes with its migration (`npm run db:dev`).
- A change people will notice gets a line in `CHANGELOG.md` and `CHANGELOG.tr.md` under the next version.
- Never commit secrets, real hostnames or data from your own systems; demo data only.

## Reporting security issues

Please do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE), the license of the project.
