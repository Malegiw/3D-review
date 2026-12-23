// Visual themes: "cloud" (Light) and "night" (Dark) share one graphite ramp and one accent, site orange, for what is
// active, selected, picked or measured. "auto" follows the system setting. The old neon theme was retired; a saved
// "cyber" choice still loads and opens as Dark, so nobody's setting is lost.
const KEY = 'r3d-theme';

export const THEMES = [
  { id: 'cloud', label: 'Light', hint: 'Drafting film, for daylight' },
  { id: 'night', label: 'Dark', hint: 'Graphite, for the evening' },
  { id: 'auto', label: 'System', hint: 'Follows the device' },
];

/** Colours the 3D engine cannot read from CSS. */
export const VIEW3D = {
  cloud: {
    bg: ['#fafbfb', '#dde1e5'], gridMinor: 0xc9ced3, gridMajor: 0x8a939c, gridOpacity: [0.55, 0.7],
    sel: 0xea580c, selEmissive: 0x7a2a00, xray: 0x5b6b7a, hemi: [0xffffff, 0x80878e, 1.15], sun: 1.6, env: 0.6,
    edge: 0x1d252d, edgeOpacity: 0.3, beam: 0xea580c, beamBlend: 'normal', measure: 0xea580c, box: 0x48515b,
    ground: [20, 26, 33, 0, 215],
  },
  night: {
    bg: ['#1d2125', '#0b0d0f'], gridMinor: 0x23282d, gridMajor: 0x4f5861, gridOpacity: [0.5, 0.6],
    sel: 0xff7a3d, selEmissive: 0xb54300, xray: 0x8fa0b0, hemi: [0xeef1f4, 0x1c2024, 1.05], sun: 1.5, env: 0.55,
    edge: 0xc9d1d9, edgeOpacity: 0.34, beam: 0xff7a3d, beamBlend: 'add', measure: 0xffa066, box: 0xa7aeb6,
    ground: [215, 222, 230, 6, 200],
  },
};

/** Plot plan category colours per theme (cyber keeps the neon defaults from domain.js). */
const CAT_COLORS = {
  cloud: { equipment: '#e0662a', vessel: '#7d6bd6', tank: '#3f97b0', building: '#e2b13c', piperack: '#c4862e', structure: '#b8573c', foundation: '#a3adab', paving: '#7f8c8a', bund: '#5c9db0', pit: '#6a5fc4', pipe: '#2c9a66', fence: '#7b8786', existing: '#8f9896' },
  night: { equipment: '#ff8a4c', vessel: '#a497ff', tank: '#5cc6dc', building: '#f2c75c', piperack: '#e0a44a', structure: '#e07a5a', foundation: '#93a19e', paving: '#56625f', bund: '#79c2d6', pit: '#8b80f0', pipe: '#4fd08f', fence: '#8a9896', existing: '#5f6b69' },
};
export const catColor = (cat, fallback, id = getTheme()) => CAT_COLORS[id]?.[cat] || fallback;

const META = { cloud: '#f5f6f7', night: '#0e1012' };
const dark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;

/** What the person chose: cloud, night or auto (a saved "cyber" counts as night). */
export function getChoice() {
  let t = null;
  try { t = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (t === 'cyber') return 'night';
  return THEMES.some((x) => x.id === t) ? t : 'cloud';
}
/** The theme on screen: cloud or night. */
export function getTheme() {
  const c = getChoice();
  return c === 'auto' ? (dark() ? 'night' : 'cloud') : c;
}
export const view3d = (id = getTheme()) => VIEW3D[id] || VIEW3D.cloud;

export function applyTheme(id = getTheme()) {
  const root = document.documentElement;
  root.dataset.theme = id;
  root.style.colorScheme = id === 'cloud' ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[id] || META.cloud);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', id === 'cloud' ? 'light' : 'dark');
}

export function setTheme(choice) {
  try { localStorage.setItem(KEY, choice); } catch { /* storage blocked */ }
  const id = getTheme();
  applyTheme(id);
  window.dispatchEvent(new CustomEvent('r3d:theme', { detail: id }));
}

// "System" follows the device when it switches between light and dark
if (typeof matchMedia === 'function') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (getChoice() !== 'auto') return;
    const id = getTheme();
    applyTheme(id);
    window.dispatchEvent(new CustomEvent('r3d:theme', { detail: id }));
  });
}
