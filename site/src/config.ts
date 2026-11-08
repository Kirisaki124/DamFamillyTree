// Where family.json lives on GitHub — used by the editor's "Save to GitHub" step.
export const GITHUB_REPO = 'Kirisaki124/DamFamillyTree'
export const GITHUB_BRANCH = 'main'
export const FAMILY_JSON_PATH = 'site/public/family.json'

export const githubEditUrl = () => `https://github.com/${GITHUB_REPO}/edit/${GITHUB_BRANCH}/${FAMILY_JSON_PATH}`
export const githubActionsUrl = () => `https://github.com/${GITHUB_REPO}/actions`
