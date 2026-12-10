// Runs on staged files before every commit (via .husky/pre-commit).
// ESLint configs live in each package, so only lint files inside apps/ and packages/.
const inWorkspacePackage = (file) => /[\\/](apps|packages)[\\/]/.test(file);

export default {
  '*.{ts,tsx,mts,mjs}': (files) => {
    const lintable = files.filter(inWorkspacePackage);
    return [
      ...(lintable.length ? [`eslint --fix --no-warn-ignored ${lintable.join(' ')}`] : []),
      `prettier --write ${files.join(' ')}`,
    ];
  },
  '*.{json,md,yml,yaml,css}': 'prettier --write',
};
