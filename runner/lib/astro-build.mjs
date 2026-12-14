// Programmatic Astro build, run inside the sandbox. Used because the host has Node 20 and Astro 7 requires >=22.23.4,
// so `astro build` refuses to start. Output is therefore NOT verified on a supported Node version (reported as a blocker).
const { build } = await import('/work/repo/node_modules/astro/dist/index.js');
await build({ root: '/work/repo', logLevel: 'info' });
