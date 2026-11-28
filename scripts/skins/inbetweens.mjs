import fs from 'node:fs';

/** 原画和离线补帧共用一条时间轴，补帧只提高采样密度。 */
export function writeSkin(skin, directory, stretchGuides = []) {
  if (process.argv.includes('--keyframes')) {
    process.stdout.write(JSON.stringify({ motions: skin.motions, stretchGuides }));
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(new URL('inbetweens.json', directory), 'utf8'));
  for (const [name, { transitions, samplesPerFrame }] of Object.entries(manifest.motions)) {
    const motion = skin.motions[name];
    const count = motion.frames.length - (motion.loop === false ? 1 : 0);
    if (transitions.length !== count || transitions.some(group => group.length !== samplesPerFrame - 1)) {
      throw new Error(`补帧数据与关键帧不一致: ${skin.id}/${name}`);
    }
    motion.samplesPerFrame = samplesPerFrame;
    motion.frames = motion.frames.flatMap((frame, i) => [frame, ...(transitions[i] ?? [])]);
  }
  fs.writeFileSync(new URL('skin.json', directory), `${JSON.stringify(skin, null, 2)}\n`);
}
