import { readFileSync } from 'node:fs';

const dockerfile = readFileSync('Dockerfile', 'utf8');
const release = JSON.parse(readFileSync(0, 'utf8'));
const version = /^ARG SUPERCRONIC_VERSION=(v\d+\.\d+\.\d+)$/m.exec(dockerfile)?.[1];
const checksum = /^ARG SUPERCRONIC_SHA256=([a-f0-9]{64})$/m.exec(dockerfile)?.[1];
const binary = release.assets.find(asset => asset.name === 'supercronic-linux-amd64');

if (!version || !checksum || !/^v\d+\.\d+\.\d+$/.test(release.tag_name) ||
    release.draft || release.prerelease) {
  throw new Error('Check Dockerfile pins and stable Supercronic release metadata.');
}
if (version !== release.tag_name) {
  throw new Error(`Supercronic ${version} pinned. Review https://github.com/aptible/supercronic/releases/tag/${release.tag_name} and update both Dockerfile pins.`);
}
if (binary?.digest !== `sha256:${checksum}`) {
  throw new Error('Supercronic linux-amd64 asset or SHA-256 missing or changed. Verify the release before rebuilding.');
}
console.log(`Supercronic ${version} linux-amd64 matches the release digest.`);
