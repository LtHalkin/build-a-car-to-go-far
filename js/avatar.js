import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/RoundedBoxGeometry.js';
import { bake } from './models.js';

// Blocky character with jointed limbs and procedural animation.
// Height is about 2 m; feet are at y = 0 of the returned group.

function faceTexture(style = 'smile') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  // eyes
  g.fillStyle = '#1b1f2a';
  for (const x of [44, 84]) { g.beginPath(); g.ellipse(x, 56, 7, 11, 0, 0, 7); g.fill(); }
  g.fillStyle = '#ffffff';
  for (const x of [46, 86]) { g.beginPath(); g.arc(x, 51, 3, 0, 7); g.fill(); }
  // brows
  g.strokeStyle = '#3a2a20'; g.lineWidth = 4; g.lineCap = 'round';
  g.beginPath(); g.moveTo(34, 36); g.lineTo(52, 33); g.stroke();
  g.beginPath(); g.moveTo(76, 33); g.lineTo(94, 36); g.stroke();
  // mouth
  g.strokeStyle = '#1b1f2a'; g.lineWidth = 5;
  g.beginPath();
  if (style === 'grin') { g.fillStyle = '#1b1f2a'; g.moveTo(44, 80); g.quadraticCurveTo(64, 104, 84, 80); g.closePath(); g.fill(); }
  else { g.arc(64, 76, 18, 0.2, Math.PI - 0.2); g.stroke(); }
  // cheeks
  g.fillStyle = 'rgba(255,120,100,0.25)';
  for (const x of [30, 98]) { g.beginPath(); g.arc(x, 78, 9, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function shirtTexture(color, accent, label) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 110, 128, 18);
  g.fillStyle = accent; g.fillRect(0, 0, 128, 10);
  if (label) {
    g.fillStyle = accent;
    g.beginPath(); g.arc(64, 58, 26, 0, 7); g.fill();
    g.fillStyle = color; g.font = 'bold 30px Bungee, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(label, 64, 60);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const rbox = (w, h, d, r = 0.06) => new RoundedBoxGeometry(w, h, d, 2, r);

export function makeAvatar({ shirt = '#2e6be0', accent = '#ff7a1a', pants = '#2a2d33', skin = 0xf2c9a0, hat = 0xff7a1a, label = 'B', face = 'smile' } = {}) {
  const root = new THREE.Group();
  // one shared finish for the plain colours, so each joint's pieces merge into one draw call
  const skinM = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
  const shirtM = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.7 });
  const shirtFront = new THREE.MeshStandardMaterial({ map: shirtTexture(shirt, accent, label), roughness: 0.75 });
  const pantsM = new THREE.MeshStandardMaterial({ color: pants, roughness: 0.7 });
  const shoeM = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.7 });
  const soleM = new THREE.MeshStandardMaterial({ color: 0x1b1f2a, roughness: 0.7 });
  const faceM = new THREE.MeshStandardMaterial({ color: skin, map: faceTexture(face), roughness: 0.6 });
  const hatM = new THREE.MeshStandardMaterial({ color: hat, roughness: 0.7 });
  const hatDark = new THREE.MeshStandardMaterial({ color: 0x1b1f2a, roughness: 0.7 });

  const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips);
  const torso = new THREE.Group(); hips.add(torso);
  // torso: front face uses the printed shirt
  const tg = rbox(0.84, 0.82, 0.44, 0.08);
  const tmats = [shirtM, shirtM, shirtM, shirtM, shirtFront, shirtM];
  const tMesh = new THREE.Mesh(tg, tmats); tMesh.position.y = 0.42; torso.add(tMesh);
  const belt = new THREE.Mesh(rbox(0.86, 0.1, 0.46, 0.04), soleM); belt.position.y = 0.04; torso.add(belt);

  // head
  const neck = new THREE.Group(); neck.position.y = 0.86; torso.add(neck);
  const head = new THREE.Mesh(rbox(0.56, 0.52, 0.52, 0.14), [skinM, skinM, skinM, skinM, faceM, skinM]);
  head.position.y = 0.3; neck.add(head);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.31, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), hatM);
  cap.position.y = 0.48; cap.scale.set(1, 0.62, 1); neck.add(cap);
  const brim = new THREE.Mesh(rbox(0.5, 0.04, 0.3, 0.02), hatM); brim.position.set(0, 0.5, 0.3); brim.rotation.x = 0.12; neck.add(brim);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.06, 20, 1, true), hatDark); band.position.y = 0.5; neck.add(band);

  // limbs with pivots at the joint
  function limb(w, h, d, upperM, lowerM, x, y, handM) {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    const upper = new THREE.Mesh(rbox(w, h * 0.55, d, 0.07), upperM); upper.position.y = -h * 0.27; pivot.add(upper);
    const knee = new THREE.Group(); knee.position.y = -h * 0.52; pivot.add(knee);
    const lower = new THREE.Mesh(rbox(w * 0.96, h * 0.5, d * 0.96, 0.07), lowerM); lower.position.y = -h * 0.24; knee.add(lower);
    if (handM) { const hand = new THREE.Mesh(rbox(w * 0.9, 0.16, d * 0.9, 0.06), handM); hand.position.y = -h * 0.52; knee.add(hand); }
    pivot.userData.knee = knee;
    return pivot;
  }
  const armL = limb(0.26, 0.8, 0.28, shirtM, skinM, 0.56, 0.78, null);
  const armR = limb(0.26, 0.8, 0.28, shirtM, skinM, -0.56, 0.78, null);
  torso.add(armL, armR);
  const legL = limb(0.32, 0.9, 0.34, pantsM, pantsM, 0.2, 0, null);
  const legR = limb(0.32, 0.9, 0.34, pantsM, pantsM, -0.2, 0, null);
  for (const leg of [legL, legR]) {
    const shoe = new THREE.Mesh(rbox(0.34, 0.14, 0.46, 0.06), shoeM); shoe.position.set(0, -0.44, 0.06); leg.userData.knee.add(shoe);
    const sole = new THREE.Mesh(rbox(0.35, 0.05, 0.47, 0.02), soleM); sole.position.set(0, -0.5, 0.06); leg.userData.knee.add(sole);
  }
  hips.add(legL, legR);

  // blob shadow helps read height while jumping
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.5, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02; shadow.renderOrder = 1;
  root.add(shadow);

  root.traverse((o) => { if (o.isMesh && o !== shadow) { o.castShadow = true; o.receiveShadow = true; } });
  // merge the pieces that move together (each joint's own meshes) into one draw call per joint
  shadow.name = 'blob';
  for (const j of [hips, torso, neck, armL, armR, legL, legR, armL.userData.knee, armR.userData.knee, legL.userData.knee, legR.userData.knee]) j.name = 'joint';
  bake(root, ['joint', 'blob'], { vcol: true });

  const rig = { hips, torso, neck, armL, armR, legL, legR, shadow };
  let phase = 0, blinkT = 2, lookT = 0, lookYaw = 0, lookTarget = 0, t = 0;
  const lerp = (a, b, k) => a + (b - a) * k;

  // state: { speed (m/s), grounded, vy, wave }
  root.userData.animate = (dt, st) => {
    t += dt;
    const sp = st.speed || 0;
    const run = Math.min(1, sp / 7);
    const k = 1 - Math.exp(-dt * 12);
    phase += dt * (sp > 0.3 ? 2.2 + sp * 1.25 : 0);
    const s = Math.sin(phase);
    let aL = 0, aR = 0, lL = 0, lR = 0, kL = 0, kR = 0, elbow = 0, bob = 0, lean = 0, armSpread = 0;
    if (!st.grounded) {
      const up = st.vy > 0;
      aL = aR = up ? -2.6 : -1.9; armSpread = 0.35;
      lL = up ? -0.7 : -0.3; lR = up ? 0.2 : 0.1; kL = up ? 1.2 : 0.5; kR = up ? 0.6 : 0.3;
    } else if (sp > 0.3) {
      const amp = 0.45 + run * 0.6;
      aL = s * amp; aR = -s * amp; lL = -s * amp; lR = s * amp;
      kL = Math.max(0, Math.sin(phase + 1.4)) * (0.5 + run * 0.7);
      kR = Math.max(0, Math.sin(phase + 1.4 + Math.PI)) * (0.5 + run * 0.7);
      elbow = -0.35 - run * 0.7;
      bob = Math.abs(Math.cos(phase)) * (0.05 + run * 0.06);
      lean = run * 0.18;
    } else {
      // idle: breathing and a little sway
      const br = Math.sin(t * 1.8);
      aL = 0.05 + br * 0.03; aR = -0.05 - br * 0.03; armSpread = 0.06;
      bob = br * 0.012;
      if (st.wave) { aR = -2.7 + Math.sin(t * 9) * 0.25; elbow = -0.5; }
    }
    rig.armL.rotation.x = lerp(rig.armL.rotation.x, aL, k);
    rig.armR.rotation.x = lerp(rig.armR.rotation.x, aR, k);
    rig.armL.rotation.z = lerp(rig.armL.rotation.z, armSpread, k);
    rig.armR.rotation.z = lerp(rig.armR.rotation.z, -armSpread, k);
    rig.armL.userData.knee.rotation.x = lerp(rig.armL.userData.knee.rotation.x, elbow, k);
    rig.armR.userData.knee.rotation.x = lerp(rig.armR.userData.knee.rotation.x, st.wave && sp < 0.3 ? -0.6 : elbow, k);
    rig.legL.rotation.x = lerp(rig.legL.rotation.x, lL, k);
    rig.legR.rotation.x = lerp(rig.legR.rotation.x, lR, k);
    rig.legL.userData.knee.rotation.x = lerp(rig.legL.userData.knee.rotation.x, kL, k);
    rig.legR.userData.knee.rotation.x = lerp(rig.legR.userData.knee.rotation.x, kR, k);
    rig.hips.position.y = 0.95 + bob;
    rig.torso.rotation.x = lerp(rig.torso.rotation.x, lean, k);
    // occasional idle head look-around
    lookT -= dt;
    if (lookT <= 0) { lookT = 2 + Math.random() * 3; lookTarget = sp > 0.3 ? 0 : (Math.random() - 0.5) * 1.0; }
    lookYaw = lerp(lookYaw, sp > 0.3 ? 0 : lookTarget, 1 - Math.exp(-dt * 3));
    rig.neck.rotation.y = lookYaw;
    // blink by squashing the head's face briefly
    blinkT -= dt;
    void blinkT;
    rig.shadow.position.y = -(st.height || 0) + 0.02;
    rig.shadow.material.opacity = 0.25 / (1 + (st.height || 0) * 0.6);
  };
  return root;
}
