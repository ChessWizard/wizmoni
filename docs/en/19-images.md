<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/19-images.md)
<!-- /nav -->

# Building and publishing images

One command builds the image for `linux/amd64` and `linux/arm64` and pushes it to Docker Hub under every tag the version calls for, from macOS, Linux or Windows alike. A GitHub Actions workflow does the same on its own: it checks every pull request, publishes `edge` from `main` and publishes releases from version tags.

## What you need

- Docker with Buildx: Docker Desktop on macOS and Windows; Docker Engine with the `docker-buildx-plugin` on Linux. Building the other processor's half runs a few steps under emulation, which Docker Desktop has built in; on a Linux machine register the emulators once with `docker run --privileged --rm tonistiigi/binfmt --install all`.
- Node.js and the repository, as for development.
- A Docker Hub repository and a sign-in: `docker login` with your Docker Hub user and a personal access token that may read and write. Make the repository public so servers can pull without signing in; a private one needs `docker login` on each server.

## Try it locally

```bash
npm run image:build
```

This builds for this machine only and loads the result into Docker as `wizmoni:local`. Run it with the root `docker-compose.yml` (`docker compose up -d`, which uses `wizmoni:local`) or with `docker run -p 3200:3200 wizmoni:local`.

## Publish

```bash
docker login
```

```bash
npm run image:publish -- --image docker.io/<namespace>/wizmoni
```

`<namespace>` is your Docker Hub user or organisation; `WIZMONI_IMAGE` can carry the name instead of `--image`. The version comes from `package.json` and decides the tags:

| Version | Tags |
|---|---|
| `1.4.2` | `1.4.2`, `1.4`, `1`, `latest` |
| `0.3.0` | `0.3.0`, `0.3`, `latest` |
| `0.3.0-beta.2` | `0.3.0-beta.2`, `beta`, and `latest` while there is no 1.0 |
| `1.5.0-rc.1` | `1.5.0-rc.1`, `rc` |
| `--edge` | `edge`, `sha-<commit>` |

`--no-latest` holds `latest` back, `--latest` moves it for a pre-release after 1.0, `--tag` adds one more, `--platforms linux/amd64` narrows the build, and `--dry-run` prints the `docker buildx build` command without running it. Each push carries build provenance and an SBOM, which Docker Hub shows next to the tag, and the labels `org.opencontainers.image.version`, `revision`, `created` and `source`.

When the default builder cannot make two platforms at once (Docker Engine without the containerd image store), the command creates a `wizmoni-builder` builder of the `docker-container` kind and uses it; `--builder` picks another.

A release, step by step: set the version in `package.json`, add its section to `CHANGELOG.md` and `CHANGELOG.tr.md` (`## <version>`, then `### New`, `### Improved`, `### Fixed` or `### Upgrade notes` with one short line per item, the same items in both) and commit, run `npm run check`, publish, then try the published tag on a clean machine with the installer from [Running on a server](15-docker.md).

## The workflow

`.github/workflows/image.yml` runs on GitHub with these repository settings:

| Setting | Kind | Value |
|---|---|---|
| `DOCKERHUB_NAMESPACE` | Variable | The Docker Hub user or organisation |
| `DOCKERHUB_USERNAME` | Secret | The Docker Hub user that pushes |
| `DOCKERHUB_TOKEN` | Secret | A Docker Hub personal access token with read and write |
| `DOCKERHUB_OVERVIEW` | Variable, optional | `true` to copy `docker/hub-readme.md` to the repository's overview at each release; the token then needs read, write and delete |

| Event | What happens |
|---|---|
| Pull request | Each platform is built and discarded |
| Push to `main` | Published as `edge` and `sha-<commit>` |
| Tag `v<version>` | Published under the release tags; the tag must equal the version in `package.json` and the changelogs must have its notes, checked before anything is pushed. Once the image is out, a GitHub release `wizmoni <version>` is opened with the English notes and a link to the Turkish ones, marked pre-release when the version has a suffix such as `-beta.3` |

Each platform is built natively on a GitHub runner with its own processor, `ubuntu-24.04` for `linux/amd64` and `ubuntu-24.04-arm` for `linux/arm64`, so nothing runs under emulation; arm64 runners are free for public repositories. Each pushes its image by digest only, and a last job joins the two digests under the tags with `node scripts/image.mjs merge`, so no tag ever points at one platform alone. The same two steps work by hand: `node scripts/image.mjs publish --platforms linux/arm64 --digest-dir digests` on each machine, then `node scripts/image.mjs merge --digest-dir digests` with both digest files in one folder.

To release: `git tag v0.2.0 && git push origin v0.2.0` after the version change is on `main`.

## How the image is built

The Next.js application is compiled once, natively on the machine that builds: its output is JavaScript and runs anywhere. Only the packages with native code, Prisma's engines (and the CLI that applies migrations) and sharp, are installed for each target platform, at the versions in `package-lock.json`. The target image then checks every native file in it: each must be for its processor and every Node addon must load, or the build stops and names the file. A new dependency with native code therefore fails the build until it is added to the Dockerfile's `native` stage, instead of shipping an image that breaks on the other processor.

The built-in PostgreSQL's major version is a build argument (`POSTGRES_MAJOR`, 17) rather than whatever the base image offers, because a data folder opens only with the major version that created it. The base images are pinned (`node:22-alpine3.24`, `natsio/nats-box:0.20.2`); raise them deliberately.

## Testing a publish without Docker Hub

A local registry takes the same push:

```bash
docker run -d --name registry -p 5000:5000 registry:2
```

```bash
npm run image:publish -- --image localhost:5000/wizmoni --version 0.1.0
```

```bash
sh deploy/install.sh --image localhost:5000/wizmoni --version 0.1.0 --dir /tmp/wizmoni-try --port 3300
```

`docker buildx imagetools inspect localhost:5000/wizmoni:0.1.0` lists both platforms and the attestations.

## The Docker Hub page

`docker/hub-readme.md` is the repository's overview on Docker Hub: what wizmoni is, the platforms, the quick start, the tags and the settings. Paste it into the repository's settings once, or let the workflow copy it with `DOCKERHUB_OVERVIEW`.

<!-- foot -->
← Previous: [Cloud and on-premises](18-environments.md) · [Documentation](README.md) · Next: [Watching ClickHouse](20-clickhouse.md) →
<!-- /foot -->
