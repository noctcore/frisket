// The scope list mirrors the workspace folders plus the repo-wide scopes. The lint-meta rule
// `commit-scopes-cover-workspaces` fails when a workspace is added without its scope.
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'repo',
        'ci',
        'docs',
        'deps',
        'desktop',
        'sidecar',
        'contracts',
        'providers',
        'core',
        'tokens',
        'templates',
      ],
    ],
    'scope-empty': [2, 'never'],
    'subject-case': [2, 'always', 'lower-case'],
  },
};
