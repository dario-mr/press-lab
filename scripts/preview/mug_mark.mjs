// Run with the local Press Lab dev server on port 5187.
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:5187');
  const url = await page.evaluate(async () => {
    const { applyMugGlaze } = await import('/src/rendering/mugGlaze.ts');
    const material = {};
    const shader = { vertexShader: '', fragmentShader: '', uniforms: {} };
    applyMugGlaze(material, { width: .99, depth: .75, height: .84 });
    material.onBeforeCompile(shader);
    return shader.uniforms.mark.value.image.toDataURL();
  });
  await mkdir('.previews/mug', { recursive: true });
  await writeFile('.previews/mug/mark.png', Buffer.from(url.split(',')[1], 'base64'));
} finally {
  await browser.close();
}
