// native/helper uchun yig'iladigan (GOOS, GOARCH) juftliklari va artefakt nomlari.
export const OSES = ['windows', 'linux', 'darwin'];
export const ARCHES = ['amd64', 'arm64'];

export function artifactName(goos, goarch) {
  return `netschool-helper-${goos}-${goarch}${goos === 'windows' ? '.exe' : ''}`;
}

export function targets(oses = OSES, arches = ARCHES) {
  return oses.flatMap((goos) => arches.map((goarch) => ({ goos, goarch, name: artifactName(goos, goarch) })));
}
