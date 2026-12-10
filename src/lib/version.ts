// The running version, straight from package.json (Vite inlines just this
// one string). Versions are tagged v<version> on GitHub, each with a release
// built from its CHANGELOG.md section.
import { version } from '../../package.json';

export const VERSION: string = version;
export const REPO_URL = 'https://github.com/dxviie/RSTR';
export const releaseUrl = (v: string = VERSION) => `${REPO_URL}/releases/tag/v${v}`;
