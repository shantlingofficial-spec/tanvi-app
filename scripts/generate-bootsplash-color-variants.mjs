import fs from 'node:fs';
import path from 'node:path';

const variants = ['white', 'tomato', 'gray', 'blue', 'lavender'];
const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
const projectRoot = process.cwd();

for (const density of densities) {
  const sourcePath = path.join(
    projectRoot,
    'assets',
    'bootsplash',
    'android',
    'drawable-' + density,
    'bootsplash_logo.png',
  );
  const source = fs.readFileSync(sourcePath);
  for (const name of variants) {
    const filename = 'bootsplash_logo_' + name + '.png';
    fs.writeFileSync(path.join(path.dirname(sourcePath), filename), source);
    fs.writeFileSync(
      path.join(
        projectRoot,
        'android',
        'app',
        'src',
        'main',
        'res',
        'drawable-' + density,
        filename,
      ),
      source,
    );
  }
}