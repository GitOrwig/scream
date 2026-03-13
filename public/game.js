// =====================================================
// SCREAM - Multiplayer Horror Game Client
// =====================================================

const socket = io();

// --- State ---
let myRole = null;
let roomCode = null;
let gameActive = false;
let tasks = [];
let currentTask = null;
let taskTimer = null;
let victimHealth = 100;
let playerPos = { x: 0, y: 1.5, z: 0 };
let playerVel = { x: 0, z: 0 };
let yaw = 0;
let pitch = 0;
let keys = {};
let pointerLocked = false;
let opponentMesh = null;
let opponentPos = { x: 100, y: 1.5, z: 100 };
let opponentYaw = 0;
let taskMarkers = [];
let doingTask = false;

// Three.js
let scene, camera, renderer, clock;
let ambientLight, playerLight;

// --- MENU ---
function createRoom() {
  const name = document.getElementById('playerName').value.trim();
  if (!name) return showError('Enter your name');
  socket.emit('createRoom', name);
}

function joinRoom() {
  const name = document.getElementById('playerName').value.trim();
  const code = document.getElementById('roomCodeInput').value.trim().toUpperCase();
  if (!name) return showError('Enter your name');
  if (!code || code.length !== 4) return showError('Enter a 4-letter room code');
  socket.emit('joinRoom', { code, playerName: name });
}

function showError(msg) {
  document.getElementById('menuError').textContent = msg;
}

// --- LOBBY ---
function selectRole(role) {
  socket.emit('selectRole', role);
  myRole = role;
  document.getElementById('roleGhostface').classList.toggle('selected', role === 'ghostface');
  document.getElementById('roleVictim').classList.toggle('selected', role === 'victim');
  document.getElementById('readyBtn').disabled = false;
}

function setReady() {
  socket.emit('ready');
  document.getElementById('readyBtn').disabled = true;
  document.getElementById('readyBtn').textContent = 'WAITING...';
}

function updateLobbyPlayers(players) {
  const container = document.getElementById('playerSlots');
  container.innerHTML = '';
  players.forEach(p => {
    const div = document.createElement('div');
    div.className = 'player-slot';
    div.innerHTML = `<div class="name">${escapeHtml(p.name)}</div>
      <div class="role">${p.role ? p.role.toUpperCase() : 'Choosing...'} ${p.ready ? '✓ READY' : ''}</div>`;
    container.appendChild(div);
  });

  const status = document.getElementById('lobbyStatus');
  if (players.length < 2) {
    status.textContent = 'Waiting for another player...';
  } else if (!players.every(p => p.ready)) {
    status.textContent = 'Waiting for all players to ready up...';
  } else {
    status.textContent = 'Starting game...';
  }
}

function escapeHtml(text) {
  const d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}

// --- SOCKET EVENTS ---
socket.on('roomCreated', ({ code, players }) => {
  roomCode = code;
  document.getElementById('menu').style.display = 'none';
  document.getElementById('lobby').style.display = 'flex';
  document.getElementById('lobbyCode').textContent = code;
  updateLobbyPlayers(players);
});

socket.on('roomJoined', ({ code, players }) => {
  roomCode = code;
  document.getElementById('menu').style.display = 'none';
  document.getElementById('lobby').style.display = 'flex';
  document.getElementById('lobbyCode').textContent = code;
  updateLobbyPlayers(players);
});

socket.on('playerJoined', ({ players }) => updateLobbyPlayers(players));
socket.on('rolesUpdated', ({ players }) => updateLobbyPlayers(players));
socket.on('playerLeft', ({ players }) => updateLobbyPlayers(players));
socket.on('error', (msg) => showError(msg));

socket.on('gameStart', (data) => {
  tasks = data.tasks;
  startGame();
});

socket.on('opponentMove', (data) => {
  opponentPos.x = data.x;
  opponentPos.y = data.y;
  opponentPos.z = data.z;
  opponentYaw = data.ry;
});

socket.on('victimHit', ({ health, attackerPos }) => {
  victimHealth = health;
  updateHealthBar();
  showBloodOverlay();
});

socket.on('attackMissed', () => {
  // Visual feedback for missed attack could go here
});

socket.on('taskStarted', ({ taskId, duration }) => {
  doingTask = true;
  currentTask = taskId;
  const prog = document.getElementById('taskProgress');
  const label = document.getElementById('taskProgressLabel');
  const fill = document.getElementById('taskProgressFill');
  prog.style.display = 'block';
  label.style.display = 'block';
  label.textContent = tasks[taskId].name;
  fill.style.width = '0%';

  const start = Date.now();
  const interval = setInterval(() => {
    const elapsed = Date.now() - start;
    const pct = Math.min(100, (elapsed / duration) * 100);
    fill.style.width = pct + '%';
    if (pct >= 100) {
      clearInterval(interval);
      prog.style.display = 'none';
      label.style.display = 'none';
      doingTask = false;
      currentTask = null;
      socket.emit('completeTask', taskId);
    }
  }, 50);
  taskTimer = interval;
});

socket.on('taskCompleted', ({ taskId, tasksCompleted, totalTasks }) => {
  tasks[taskId].done = true;
  updateTaskList();
});

socket.on('gameOver', ({ winner, reason }) => {
  gameActive = false;
  document.exitPointerLock();
  const overlay = document.getElementById('gameOver');
  const title = document.getElementById('gameOverTitle');
  const reasonEl = document.getElementById('gameOverReason');
  overlay.style.display = 'flex';

  if (winner === myRole) {
    title.textContent = 'YOU WIN';
    title.style.color = '#44cc44';
  } else if (winner && winner !== myRole) {
    title.textContent = 'YOU LOSE';
    title.style.color = '#cc0000';
  } else {
    title.textContent = 'GAME OVER';
    title.style.color = '#999';
  }
  reasonEl.textContent = reason;
});

// --- GAME INIT ---
function startGame() {
  document.getElementById('lobby').style.display = 'none';
  document.getElementById('gameCanvas').style.display = 'block';
  document.getElementById('hud').style.display = 'block';
  document.getElementById('crosshair').style.display = 'block';
  document.getElementById('minimap').style.display = 'block';
  document.getElementById('instructions').style.display = 'block';

  // Set role-specific instructions
  const roleInstr = document.getElementById('roleInstructions');
  if (myRole === 'victim') {
    roleInstr.innerHTML = '<span class="key">E</span> - Do tasks near objectives';
    document.getElementById('healthBar').style.display = 'block';
    document.getElementById('healthLabel').style.display = 'block';
  } else {
    roleInstr.innerHTML = '<span class="key">LEFT CLICK</span> - Attack when near victim';
    document.getElementById('healthBar').style.display = 'none';
    document.getElementById('healthLabel').style.display = 'none';
  }

  // Set HUD role
  const hudRole = document.getElementById('hudRole');
  hudRole.textContent = myRole === 'ghostface' ? 'GHOSTFACE' : 'VICTIM';
  hudRole.className = 'hud-role ' + myRole;

  // Spawn positions
  if (myRole === 'victim') {
    playerPos = { x: 0, y: 1.5, z: 0 };
  } else {
    playerPos = { x: 20, y: 1.5, z: 20 };
  }

  initThreeJS();
  buildHouse();
  createOpponent();
  createTaskMarkers();
  updateTaskList();

  gameActive = true;
  clock = new THREE.Clock();
  animate();

  // Pointer lock
  document.getElementById('gameCanvas').addEventListener('click', () => {
    document.getElementById('gameCanvas').requestPointerLock();
    document.getElementById('instructions').style.display = 'none';
  });
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === document.getElementById('gameCanvas');
  });
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('keydown', (e) => { keys[e.code] = true; });
  document.addEventListener('keyup', (e) => { keys[e.code] = false; });
  document.addEventListener('mousedown', onMouseDown);
  document.addEventListener('keydown', onKeyAction);
}

function initThreeJS() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050508);
  scene.fog = new THREE.Fog(0x050508, 1, 35);

  camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(playerPos.x, playerPos.y, playerPos.z);

  renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('gameCanvas'), antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.4;

  // Dim ambient light - horror atmosphere
  ambientLight = new THREE.AmbientLight(0x111122, 0.3);
  scene.add(ambientLight);

  // Player's flashlight-like point light
  playerLight = new THREE.PointLight(0xffeedd, 0.8, 15);
  playerLight.castShadow = true;
  scene.add(playerLight);

  // Eerie moonlight from outside
  const moonLight = new THREE.DirectionalLight(0x4466aa, 0.15);
  moonLight.position.set(10, 20, 10);
  scene.add(moonLight);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

// --- BUILD HOUSE ---
function buildHouse() {
  const textureLoader = new THREE.TextureLoader();

  // Floor
  const floorGeo = new THREE.PlaneGeometry(40, 40);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x2a1a0a, roughness: 0.9 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Ceiling
  const ceilGeo = new THREE.PlaneGeometry(40, 40);
  const ceilMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 1 });
  const ceil = new THREE.Mesh(ceilGeo, ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = 4;
  scene.add(ceil);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 0.8 });
  const darkWallMat = new THREE.MeshStandardMaterial({ color: 0x2a1a0a, roughness: 0.9 });

  function addWall(x, y, z, w, h, d, mat) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat || wallMat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  // Outer walls
  addWall(0, 2, -15, 40, 4, 0.5);   // North
  addWall(0, 2, 15, 40, 4, 0.5);    // South
  addWall(-20, 2, 0, 0.5, 4, 30);   // West
  addWall(20, 2, 0, 0.5, 4, 30);    // East

  // Inner walls creating rooms
  // Living room / hallway divider
  addWall(-5, 2, -5, 0.3, 4, 10, darkWallMat);
  // Gap for door
  addWall(-5, 3.5, -11, 0.3, 1, 2, darkWallMat);

  // Kitchen divider
  addWall(5, 2, -5, 0.3, 4, 6, darkWallMat);
  addWall(5, 3.5, -9, 0.3, 1, 2, darkWallMat);

  // Bedroom walls
  addWall(-10, 2, 5, 10, 4, 0.3, darkWallMat);
  addWall(-13, 3.5, 5, 4, 1, 0.3, darkWallMat);

  // Bathroom
  addWall(10, 2, 5, 0.3, 4, 8, darkWallMat);
  addWall(15, 2, 5, 10, 4, 0.3, darkWallMat);

  // Basement stairway wall
  addWall(0, 2, 10, 8, 4, 0.3, darkWallMat);
  addWall(-5, 3.5, 10, 2, 1, 0.3, darkWallMat);

  // --- FURNITURE ---
  const furnitureMat = new THREE.MeshStandardMaterial({ color: 0x1a1008, roughness: 0.7 });
  const couchMat = new THREE.MeshStandardMaterial({ color: 0x442222, roughness: 0.8 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.3, metalness: 0.6 });

  // Living room couch
  addWall(-3, 0.7, -8, 4, 1.4, 1.5, couchMat);
  // TV stand
  addWall(-7, 0.5, -8, 0.8, 1, 1.5, furnitureMat);
  // TV (screen)
  const tvMat = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.1, metalness: 0.8 });
  addWall(-7.5, 1.5, -8, 0.15, 1.2, 2, tvMat);

  // Kitchen table
  addWall(7, 0.9, -8, 2.5, 0.12, 1.5, furnitureMat);
  // Table legs
  addWall(6, 0.45, -8.5, 0.15, 0.9, 0.15, furnitureMat);
  addWall(8, 0.45, -8.5, 0.15, 0.9, 0.15, furnitureMat);
  addWall(6, 0.45, -7.5, 0.15, 0.9, 0.15, furnitureMat);
  addWall(8, 0.45, -7.5, 0.15, 0.9, 0.15, furnitureMat);

  // Kitchen counter
  addWall(8, 1, -12, 6, 2, 1, furnitureMat);
  // Fridge
  addWall(12, 1.5, -12, 1.5, 3, 1.2, metalMat);

  // Bedroom bed
  addWall(-12, 0.6, 8, 2.5, 1.2, 3.5, couchMat);
  // Nightstand
  addWall(-10, 0.5, 6, 0.8, 1, 0.8, furnitureMat);
  // Dresser
  addWall(-15, 0.8, 10, 2.5, 1.6, 0.8, furnitureMat);

  // Bathroom toilet
  addWall(14, 0.5, 8, 0.8, 1, 0.8, new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.3 }));
  // Bathroom sink
  addWall(12, 1.0, 8, 1.2, 0.15, 0.6, new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.2 }));

  // Hallway shelves
  addWall(0, 1.5, -2, 2, 3, 0.5, furnitureMat);
  addWall(0, 1.5, 2, 2, 3, 0.5, furnitureMat);

  // Stairs going down (to basement area)
  for (let i = 0; i < 5; i++) {
    addWall(0, 0.3 * i, 12 + i * 0.8, 3, 0.3, 0.8, furnitureMat);
  }

  // Some scattered small details
  // Bookshelf
  addWall(-18, 1.5, -5, 0.6, 3, 2, furnitureMat);
  // Coat rack
  addWall(3, 1.5, 3, 0.15, 3, 0.15, furnitureMat);

  // Flickering light sources in various rooms
  addRoomLight(-3, 3.5, -8, 0xffaa44, 0.4);  // Living room
  addRoomLight(7, 3.5, -10, 0xffffff, 0.3);   // Kitchen
  addRoomLight(-12, 3.5, 8, 0xff8833, 0.2);   // Bedroom
  addRoomLight(13, 3.5, 8, 0xffffff, 0.3);    // Bathroom
  addRoomLight(0, 3.5, 0, 0xffddaa, 0.2);     // Hallway

  // Windows (emissive panels on outer walls)
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x112244,
    emissive: 0x112244,
    emissiveIntensity: 0.3,
    roughness: 0.1,
    metalness: 0.5,
  });
  addWall(-20.1, 2.2, -8, 0.1, 1.5, 2.5, windowMat);
  addWall(-20.1, 2.2, 8, 0.1, 1.5, 2.5, windowMat);
  addWall(20.1, 2.2, -8, 0.1, 1.5, 2.5, windowMat);
  addWall(0, 2.2, -15.1, 3, 1.5, 0.1, windowMat);
  addWall(10, 2.2, -15.1, 2.5, 1.5, 0.1, windowMat);
}

function addRoomLight(x, y, z, color, intensity) {
  const light = new THREE.PointLight(color, intensity, 10);
  light.position.set(x, y, z);
  scene.add(light);

  // Flickering
  const baseIntensity = intensity;
  setInterval(() => {
    light.intensity = baseIntensity + (Math.random() - 0.5) * 0.15;
  }, 150 + Math.random() * 200);
}

// --- OPPONENT MODEL ---
function createOpponent() {
  const group = new THREE.Group();

  if (myRole === 'victim') {
    // I'm the victim, so opponent is Ghostface
    // Body (black robe)
    const bodyGeo = new THREE.CylinderGeometry(0.45, 0.6, 2.2, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 1.1;
    group.add(body);

    // Head / mask
    const headGeo = new THREE.SphereGeometry(0.35, 8, 8);
    headGeo.scale(1, 1.3, 0.9);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.5 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 2.4;
    group.add(head);

    // Ghost face eyes (dark hollows)
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x000000 });
    const eyeGeo = new THREE.SphereGeometry(0.08, 6, 6);
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.12, 2.5, -0.28);
    leftEye.scale.set(1, 1.8, 1);
    group.add(leftEye);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.12, 2.5, -0.28);
    rightEye.scale.set(1, 1.8, 1);
    group.add(rightEye);

    // Mouth (elongated scream shape)
    const mouthGeo = new THREE.SphereGeometry(0.1, 6, 6);
    mouthGeo.scale(0.8, 1.6, 1);
    const mouth = new THREE.Mesh(mouthGeo, eyeMat);
    mouth.position.set(0, 2.25, -0.28);
    group.add(mouth);

    // Hood
    const hoodGeo = new THREE.ConeGeometry(0.5, 0.6, 8, 1, true);
    const hoodMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9, side: THREE.DoubleSide });
    const hood = new THREE.Mesh(hoodGeo, hoodMat);
    hood.position.y = 2.7;
    group.add(hood);

    // Knife
    const knifeGeo = new THREE.BoxGeometry(0.05, 0.6, 0.15);
    const knifeMat = new THREE.MeshStandardMaterial({ color: 0xaaaaaa, metalness: 0.8, roughness: 0.2 });
    const knife = new THREE.Mesh(knifeGeo, knifeMat);
    knife.position.set(0.6, 1.5, -0.2);
    knife.rotation.z = -0.5;
    group.add(knife);

    // Knife handle
    const handleGeo = new THREE.BoxGeometry(0.08, 0.25, 0.12);
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const handle = new THREE.Mesh(handleGeo, handleMat);
    handle.position.set(0.6, 1.15, -0.2);
    handle.rotation.z = -0.5;
    group.add(handle);
  } else {
    // I'm Ghostface, so opponent is victim
    // Body
    const bodyGeo = new THREE.CylinderGeometry(0.35, 0.4, 1.8, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x334455 });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.9;
    group.add(body);

    // Head
    const headGeo = new THREE.SphereGeometry(0.3, 8, 8);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xddbb99 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 2.1;
    group.add(head);

    // Hair
    const hairGeo = new THREE.SphereGeometry(0.32, 8, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x332211 });
    const hair = new THREE.Mesh(hairGeo, hairMat);
    hair.position.y = 2.15;
    group.add(hair);
  }

  group.position.set(opponentPos.x, 0, opponentPos.z);
  scene.add(group);
  opponentMesh = group;
}

// --- TASK MARKERS ---
function createTaskMarkers() {
  tasks.forEach((task, i) => {
    // Glowing pillar marker
    const markerGeo = new THREE.CylinderGeometry(0.15, 0.15, 3, 6);
    const markerMat = new THREE.MeshStandardMaterial({
      color: 0xffcc00,
      emissive: 0xffcc00,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.3,
    });
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.position.set(task.location.x, 1.5, task.location.z);
    scene.add(marker);

    // Floating icon above
    const iconGeo = new THREE.OctahedronGeometry(0.3, 0);
    const iconMat = new THREE.MeshStandardMaterial({
      color: 0xffcc00,
      emissive: 0xffaa00,
      emissiveIntensity: 0.8,
    });
    const icon = new THREE.Mesh(iconGeo, iconMat);
    icon.position.set(task.location.x, 3.2, task.location.z);
    scene.add(icon);

    // Point light at task
    const taskLight = new THREE.PointLight(0xffcc00, 0.3, 5);
    taskLight.position.set(task.location.x, 2, task.location.z);
    scene.add(taskLight);

    taskMarkers.push({ marker, icon, light: taskLight, task });
  });
}

function updateTaskList() {
  const container = document.getElementById('hudTasks');
  if (myRole === 'ghostface') {
    const done = tasks.filter(t => t.done).length;
    container.innerHTML = `<div class="task-title">VICTIM'S PROGRESS</div>
      <div class="task-item" style="color: #cc0000">${done} / ${tasks.length} tasks done</div>
      <div class="task-item" style="color: #888; font-size:11px;">FIND AND KILL THE VICTIM</div>`;
    return;
  }
  let html = '<div class="task-title">TASKS</div>';
  tasks.forEach((task) => {
    html += `<div class="task-item ${task.done ? 'done' : ''}">${task.done ? '✓' : '○'} ${task.name}</div>`;
  });
  container.innerHTML = html;
}

function updateHealthBar() {
  document.getElementById('healthFill').style.width = Math.max(0, victimHealth) + '%';
  if (victimHealth < 40) {
    document.getElementById('healthFill').style.background = '#ff3333';
  }
}

function showBloodOverlay() {
  const el = document.getElementById('bloodOverlay');
  el.style.display = 'block';
  el.style.animation = 'none';
  void el.offsetHeight; // trigger reflow
  el.style.animation = 'bloodFade 0.6s forwards';
  setTimeout(() => el.style.display = 'none', 600);
}

// --- INPUT ---
function onMouseMove(e) {
  if (!pointerLocked || !gameActive) return;
  yaw -= e.movementX * 0.002;
  pitch -= e.movementY * 0.002;
  pitch = Math.max(-Math.PI / 2.5, Math.min(Math.PI / 2.5, pitch));
}

function onMouseDown(e) {
  if (!pointerLocked || !gameActive) return;
  if (e.button === 0 && myRole === 'ghostface') {
    socket.emit('attack');
  }
}

function onKeyAction(e) {
  if (!pointerLocked || !gameActive) return;
  if (e.code === 'KeyE' && myRole === 'victim' && !doingTask) {
    // Try to interact with nearest task
    let nearestTask = null;
    let nearestDist = Infinity;
    tasks.forEach((task, i) => {
      if (task.done) return;
      const dx = task.location.x - playerPos.x;
      const dz = task.location.z - playerPos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 4 && dist < nearestDist) {
        nearestDist = dist;
        nearestTask = i;
      }
    });
    if (nearestTask !== null) {
      socket.emit('startTask', nearestTask);
    }
  }
}

// --- COLLISION ---
// Simple wall collision detection
function getWalls() {
  // Return wall segments as AABB boxes
  return [
    // Outer walls
    { minX: -20.25, maxX: 20.25, minZ: -15.25, maxZ: -14.75 },
    { minX: -20.25, maxX: 20.25, minZ: 14.75, maxZ: 15.25 },
    { minX: -20.25, maxX: -19.75, minZ: -15, maxZ: 15 },
    { minX: 19.75, maxX: 20.25, minZ: -15, maxZ: 15 },
    // Inner walls
    { minX: -5.15, maxX: -4.85, minZ: -10, maxZ: 0 },
    { minX: 4.85, maxX: 5.15, minZ: -8, maxZ: -2 },
    { minX: -15, maxX: -5, minZ: 4.85, maxZ: 5.15 },
    { minX: 9.85, maxX: 10.15, minZ: 1, maxZ: 9 },
    { minX: 10, maxX: 20, minZ: 4.85, maxZ: 5.15 },
    { minX: -4, maxX: 4, minZ: 9.85, maxZ: 10.15 },
    // Furniture (major pieces only)
    { minX: -5, maxX: -1, minZ: -9, maxZ: -7 },   // Couch
    { minX: 5, maxX: 11, minZ: -13, maxZ: -11 },  // Kitchen counter
    { minX: 11, maxX: 13, minZ: -13, maxZ: -11 },  // Fridge
    { minX: -14, maxX: -10, minZ: 6, maxZ: 10 },   // Bed
    { minX: -16.5, maxX: -14, minZ: 9.5, maxZ: 10.5 },  // Dresser
    { minX: -1, maxX: 1, minZ: -2.5, maxZ: -1.5 }, // Shelf
    { minX: -1, maxX: 1, minZ: 1.5, maxZ: 2.5 },   // Shelf
    { minX: -18.5, maxX: -17.5, minZ: -6, maxZ: -4 }, // Bookshelf
  ];
}

const walls = getWalls();

function checkCollision(x, z, radius) {
  for (const w of walls) {
    const closestX = Math.max(w.minX, Math.min(x, w.maxX));
    const closestZ = Math.max(w.minZ, Math.min(z, w.maxZ));
    const dx = x - closestX;
    const dz = z - closestZ;
    if (dx * dx + dz * dz < radius * radius) {
      return true;
    }
  }
  return false;
}

// --- GAME LOOP ---
let sendTimer = 0;

function animate() {
  if (!gameActive) return;
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  sendTimer += dt;

  // Movement
  const speed = keys['ShiftLeft'] || keys['ShiftRight'] ? 8 : 5;
  const moveSpeed = speed * dt;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);

  let moveX = 0;
  let moveZ = 0;

  if (keys['KeyW']) { moveX -= sin * moveSpeed; moveZ -= cos * moveSpeed; }
  if (keys['KeyS']) { moveX += sin * moveSpeed; moveZ += cos * moveSpeed; }
  if (keys['KeyA']) { moveX -= cos * moveSpeed; moveZ += sin * moveSpeed; }
  if (keys['KeyD']) { moveX += cos * moveSpeed; moveZ -= sin * moveSpeed; }

  // Cancel task if moving while doing task
  if (doingTask && (moveX !== 0 || moveZ !== 0)) {
    doingTask = false;
    if (taskTimer) clearInterval(taskTimer);
    document.getElementById('taskProgress').style.display = 'none';
    document.getElementById('taskProgressLabel').style.display = 'none';
    currentTask = null;
  }

  const newX = playerPos.x + moveX;
  const newZ = playerPos.z + moveZ;
  if (!checkCollision(newX, playerPos.z, 0.5)) playerPos.x = newX;
  if (!checkCollision(playerPos.x, newZ, 0.5)) playerPos.z = newZ;

  // Update camera
  camera.position.set(playerPos.x, playerPos.y, playerPos.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;

  // Player light follows camera
  playerLight.position.set(playerPos.x, playerPos.y + 0.5, playerPos.z);

  // Send position to server
  if (sendTimer > 0.033) { // ~30fps network updates
    sendTimer = 0;
    socket.emit('playerMove', { x: playerPos.x, y: playerPos.y, z: playerPos.z, ry: yaw });
  }

  // Update opponent
  if (opponentMesh) {
    opponentMesh.position.x += (opponentPos.x - opponentMesh.position.x) * 0.15;
    opponentMesh.position.z += (opponentPos.z - opponentMesh.position.z) * 0.15;
    opponentMesh.rotation.y = opponentYaw + Math.PI;
  }

  // Animate task markers
  const time = Date.now() * 0.001;
  taskMarkers.forEach((tm, i) => {
    if (tm.task.done) {
      tm.marker.visible = false;
      tm.icon.visible = false;
      tm.light.intensity = 0;
    } else {
      tm.icon.position.y = 3.2 + Math.sin(time * 2 + i) * 0.2;
      tm.icon.rotation.y = time + i;
    }
  });

  // Proximity prompts
  if (myRole === 'victim' && !doingTask) {
    let nearTask = false;
    tasks.forEach(task => {
      if (task.done) return;
      const dx = task.location.x - playerPos.x;
      const dz = task.location.z - playerPos.z;
      if (Math.sqrt(dx * dx + dz * dz) < 4) nearTask = true;
    });
    document.getElementById('interactPrompt').style.display = nearTask ? 'block' : 'none';
  }

  if (myRole === 'ghostface') {
    const dx = opponentPos.x - playerPos.x;
    const dz = opponentPos.z - playerPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    document.getElementById('attackPrompt').style.display = dist < 4 ? 'block' : 'none';
  }

  // Low health effects
  if (myRole === 'victim' && victimHealth < 40) {
    scene.fog.far = 20 + Math.sin(time * 3) * 5;
    renderer.toneMappingExposure = 0.3 + Math.sin(time * 2) * 0.05;
  }

  // Update minimap
  drawMinimap();

  renderer.render(scene, camera);
}

// --- MINIMAP ---
function drawMinimap() {
  const canvas = document.getElementById('minimapCanvas');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 140, 140);

  const scale = 3;
  const cx = 70;
  const cy = 70;

  // Background
  ctx.fillStyle = 'rgba(0,0,0,0.8)';
  ctx.fillRect(0, 0, 140, 140);

  // Walls
  ctx.strokeStyle = '#444';
  ctx.lineWidth = 1;
  walls.forEach(w => {
    const x1 = cx + (w.minX - playerPos.x) * scale;
    const y1 = cy + (w.minZ - playerPos.z) * scale;
    const x2 = cx + (w.maxX - playerPos.x) * scale;
    const y2 = cy + (w.maxZ - playerPos.z) * scale;
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  });

  // Task markers (victim only)
  if (myRole === 'victim') {
    tasks.forEach(task => {
      if (task.done) return;
      const tx = cx + (task.location.x - playerPos.x) * scale;
      const ty = cy + (task.location.z - playerPos.z) * scale;
      ctx.fillStyle = '#ffcc00';
      ctx.beginPath();
      ctx.arc(tx, ty, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Opponent
  const ox = cx + (opponentPos.x - playerPos.x) * scale;
  const oy = cy + (opponentPos.z - playerPos.z) * scale;
  const oppDist = Math.sqrt(
    (opponentPos.x - playerPos.x) ** 2 + (opponentPos.z - playerPos.z) ** 2
  );
  // Only show opponent on minimap if close enough
  if (oppDist < 15) {
    ctx.fillStyle = myRole === 'victim' ? '#cc0000' : '#4488ff';
    ctx.beginPath();
    ctx.arc(ox, oy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Player (always center)
  ctx.fillStyle = myRole === 'victim' ? '#4488ff' : '#cc0000';
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();

  // Direction indicator
  ctx.strokeStyle = myRole === 'victim' ? '#4488ff' : '#cc0000';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx - Math.sin(yaw) * 10, cy - Math.cos(yaw) * 10);
  ctx.stroke();

  // Border
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 1;
  ctx.strokeRect(0, 0, 140, 140);
}
