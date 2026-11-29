# Changesets

Every pull request that changes a published package adds a changeset: run `npx changeset`, pick the packages and the bump (patch, minor, major) and write one or two sentences for the changelog. The release workflow turns pending changesets into a "Version packages" pull request; merging it publishes to npm.
