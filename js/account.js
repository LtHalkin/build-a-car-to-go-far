// Who is signed in, and the player's settings. Kept tiny so state.js can pick the right save slot.
const AUTH = 'buildcar.auth';
const SETTINGS = 'buildcar.settings';
export const BASE_KEY = 'buildcar.save.v1';

export function getAuth() {
  try { const a = JSON.parse(localStorage.getItem(AUTH)); return a && a.name ? a : null; } catch { return null; }
}
export function setAuth(a) {
  if (a) localStorage.setItem(AUTH, JSON.stringify(a)); else localStorage.removeItem(AUTH);
}
export function getSettings() {
  try { return { offline: false, ...JSON.parse(localStorage.getItem(SETTINGS) || '{}') }; } catch { return { offline: false }; }
}
export function setSettings(s) {
  localStorage.setItem(SETTINGS, JSON.stringify(s));
}
// guests use the original save; each account keeps its own copy on this device
export const keyFor = (name) => (name ? `${BASE_KEY}.u.${name.toLowerCase()}` : BASE_KEY);
export const saveKey = () => keyFor(getAuth()?.name);
