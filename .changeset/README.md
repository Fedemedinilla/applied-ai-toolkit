# Changesets

Four folders of this repository are published to npm: `gateway/` as `@fedemedinilla/claude-gateway`, `slop-lint/` as `@fedemedinilla/slop-lint`, `import-fences/` as `@fedemedinilla/import-fences` and `csp-build-guard/` as `@fedemedinilla/csp-build-guard`. Their versions and changelogs are managed with [Changesets](https://changesets.dev). The rest of the repository is not published, and the root package is private.

## Record a change

A change to a published package comes with a changeset, a small Markdown file in this folder that names the package, the bump and one line for the changelog:

```sh
npm run changeset          # asks which package changed and how
git add .changeset/*.md    # commit it with the change
```

A change that needs no release (a test, a README typo) needs no changeset.

The first release of each package was published by hand on 2026-12-09: 0.1.0 for `gateway/`, `import-fences/` and `csp-build-guard/`, and 0.2.0 for `slop-lint/`, which also carried genres. Every release after it comes from a changeset and the workflow below; each package's `CHANGELOG.md` lists them.

## What happens on main

[`.github/workflows/release.yml`](../.github/workflows/release.yml) runs on every push to `main`, never on a pull request, one run at a time:

1. **Select mode** reads this folder. With changesets, the mode is `version`. Without changesets, and with a package version that npm does not have yet, the mode is `publish`. Otherwise nothing runs.
2. **Version** runs `npm run version-packages` (`changeset version`, then a lockfile refresh) and opens or updates a pull request titled "Version Packages" with the new versions, the changelogs and the deleted changesets. Merging that pull request is the release decision.
3. **Pack** runs `npm run pack:check`, then packs each package to publish into a tarball, built by the package's prepack script.
4. **Publish** publishes those tarballs with npm trusted publishing, from the GitHub environment `npm`. No npm token exists anywhere. Instead, npm trusts a short-lived OIDC token that GitHub issues to this workflow in that environment. It also attaches a provenance statement that links each version to the commit and the run that built it.

Each job holds only the permissions its step needs. Select mode and pack can only read the repository. Version can push its branch and open the pull request. Publish holds `id-token: write` and nothing else, so the one job that can publish to npm cannot push to the repository, and it installs with `--ignore-scripts` and runs no build. That is also why git tags and GitHub releases are off: creating them would need `contents: write` in the publishing job. The provenance on npm already names the commit of each version. `agent-playbook/test/workflow-secrets.test.ts` checks the file with `RELEASE_POLICY`, which allows exactly these permissions and the `npm` environment.

## One-time setup

The workflow does nothing until the repository variable `NPM_RELEASE` is set to `enabled`, so merging it publishes nothing by accident. Before setting it:

1. **On npmjs.com,** sign in to an account that belongs to the `fedemedinilla` organization. The `@fedemedinilla` scope belongs to that organization, not to a user. The first version of each package was published by hand under it on 2026-12-09.
2. **In the repository,** under Settings > Environments, create the environment `npm`. Under "Deployment branches", choose "Selected branches and tags" and add one rule, the branch `main`. Do this before the first publish, because GitHub creates a missing environment without rules when a workflow names it ([GitHub documentation](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)).
3. **For each package,** open its Settings page, find "Trusted publishing", choose GitHub Actions and fill in owner `Fedemedinilla`, repository `applied-ai-toolkit`, workflow filename `release.yml` and environment name `npm`. Allow `npm publish`. It must be the only connection of the package. A connection cannot be edited, so to change one, delete it and create another. The fields are not checked when they are saved, and a mismatch, even in letter case, shows up as a failed publish. A new connection has to see its first publish within two days or it expires, so create it right before merging a "Version Packages" pull request that includes the package. If it expires, delete it, create it again and re-run the failed publish job ([npm documentation](https://docs.npmjs.com/trusted-publishers/)).
4. **In the repository,** under Settings > Actions > General, enable "Allow GitHub Actions to create and approve pull requests", which the version step needs. Then add the variable under Settings > Secrets and variables > Actions > Variables: `NPM_RELEASE` with the value `enabled`.

npm's documentation describes the trusted publisher form on the Settings page of a package that already exists, and it does not say whether a name that was never published can have one. If it cannot, the first version of each package has to be published once by hand with an npm login, and trusted publishing is configured after it. From a clean checkout, run `npm ci` and then `npm run release`, which runs the pack check and `changeset publish`; that publishes each version npm does not have yet, through each package's prepack script. Provenance can only be generated inside CI, so if npm refuses that publish over the `provenance` setting in `publishConfig`, remove the setting for that one publish and leave it uncommitted.

## Known limits

- The workflow opens and updates "Version Packages" with its own token, so GitHub creates the CI run of each new commit but holds it for approval, and the pull request shows no checks. A person with write access starts it with "Approve workflows to run" in the merge box ([GitHub documentation](https://docs.github.com/en/actions/concepts/security/github_token)). Every push to `main` that keeps changesets pending moves the branch to a new commit, so approve the run last, right before merging. Starting CI with `workflow_dispatch` would not help, because a ruleset does not count the checks of that event ([GitHub documentation](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)).
- `npm run version-packages` also runs `npm install --package-lock-only`. The lockfile records each workspace's version, and `changeset version` does not touch it. Without the refresh, the next `npm install` on any machine would rewrite those lines in an unrelated change.
- Changesets 3 needs Node 22.13 or a later 22, Node 24, or Node 26 and later; the workflow uses the version in `.node-version`. Trusted publishing needs npm 11.5.1 or newer ([npm documentation](https://docs.npmjs.com/trusted-publishers/)), and Node 24.22.1 ships npm 11.19.1.
