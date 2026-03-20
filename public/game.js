// ============================================================
//  SCREAM - Multiplayer Horror Game
//  Ghostface vs Victim
// ============================================================

const socket = io();

// --- State ---
let myRole = null;
let myName = '';
let lobbyCode = '';
let gameActive = false;
let tasks = [];
let completedTasks = new Set();
let health = 100;
let nearbyTask = null;
let attackCooldown = 0;
let sprintStamina = 100;
let sprinting = false;
let startTime = 0;
let opponentPos = { x: 14, y: 1.5, z: 14 };
let opponentRot = 0;
let opponentSprinting = false;

// Movement
const keys = {};
const moveSpeed = 6;
const sprintMultiplier = 1.7;
const mouseSensitivity = 0.002;
let yaw = 0;
let pitch = 0;
let isPointerLocked = false;

// Three.js
let scene, camera, renderer, listener;
let opponentMesh;
let taskMarkers = [];
let clock;
let flickerLights = [];
let ambientLight;

// Audio context
let audioCtx;
let heartbeatInterval;
let footstepTime = 0;

// ============================================================
//  MENU & LOBBY
// ============================================================

document.getElementById('btn-solo').addEventListener('click', () => {
  const name = document.getElementById('player-name').value.trim();
  if (!name) { showError('Enter your name'); return; }
  myName = name;
  socket.emit('startBotGame', name);
});

document.getElementById('btn-create').addEventListener('click', () => {
  const name = document.getElementById('player-name').value.trim();
  if (!name) { showError('Enter your name'); return; }
  myName = name;
  socket.emit('createLobby', name);
});

document.getElementById('btn-join').addEventListener('click', () => {
  const name = document.getElementById('player-name').value.trim();
  const code = document.getElementById('lobby-code-input').value.trim();
  if (!name) { showError('Enter your name'); return; }
  if (!code || code.length < 4) { showError('Enter a valid game code'); return; }
  myName = name;
  socket.emit('joinLobby', { code, playerName: name });
});

document.getElementById('btn-ready').addEventListener('click', () => {
  socket.emit('ready');
  document.getElementById('btn-ready').disabled = true;
  document.getElementById('btn-ready').textContent = 'WAITING...';
});

function selectRole(role) {
  socket.emit('selectRole', role);
  document.getElementById('btn-killer').classList.toggle('selected', role === 'killer');
  document.getElementById('btn-victim').classList.toggle('selected', role === 'victim');
  document.getElementById('btn-ready').disabled = false;
  myRole = role;
}

function showError(msg) {
  document.getElementById('error-msg').textContent = msg;
  setTimeout(() => { document.getElementById('error-msg').textContent = ''; }, 3000);
}

function updatePlayerSlots(players) {
  const container = document.getElementById('player-slots');
  container.innerHTML = '';
  Object.values(players).forEach((p) => {
    const div = document.createElement('div');
    div.className = 'player-slot active';
    div.innerHTML = `
      <span class="name">${p.name}</span>
      <span class="role">${p.role ? (p.role === 'killer' ? '🔪 GHOSTFACE' : '😱 VICTIM') : 'Choosing...'} ${p.ready ? '✓' : ''}</span>
    `;
    container.appendChild(div);
  });
  // Empty slot
  if (Object.keys(players).length < 2) {
    const div = document.createElement('div');
    div.className = 'player-slot';
    div.innerHTML = '<span class="name" style="color:#443333">Waiting...</span><span class="role">---</span>';
    container.appendChild(div);
  }
}

// --- Socket Events ---
socket.on('lobbyCreated', ({ code, players }) => {
  lobbyCode = code;
  document.getElementById('menu-screen').style.display = 'none';
  document.getElementById('lobby-screen').style.display = 'flex';
  document.getElementById('display-code').textContent = code;
  updatePlayerSlots(players);
});

socket.on('lobbyJoined', ({ code, players }) => {
  lobbyCode = code;
  document.getElementById('menu-screen').style.display = 'none';
  document.getElementById('lobby-screen').style.display = 'flex';
  document.getElementById('display-code').textContent = code;
  updatePlayerSlots(players);
});

socket.on('playerJoined', ({ players }) => {
  updatePlayerSlots(players);
});

socket.on('rolesUpdated', (players) => {
  updatePlayerSlots(players);
});

socket.on('playerLeft', ({ players }) => {
  updatePlayerSlots(players);
});

socket.on('error', (msg) => {
  showError(msg);
});

socket.on('gameStart', (data) => {
  tasks = data.tasks;
  const me = data.players[socket.id];
  myRole = me.role;
  startTime = Date.now();
  startGame();
});

socket.on('opponentMove', (data) => {
  opponentPos = data.position;
  opponentRot = data.rotation;
  opponentSprinting = data.sprinting;
});

socket.on('killerAttack', (data) => {
  // Play knife slash sound for everyone
  playSlashSound();
  if (opponentMesh && myRole === 'victim') {
    // Flash screen red briefly
  }
});

socket.on('victimHit', ({ health: h }) => {
  health = h;
  document.getElementById('health-bar').style.width = health + '%';
  if (myRole === 'victim') {
    showDamageFlash();
    playHitSound();
  }
});

socket.on('taskCompleted', ({ taskId, completedCount, totalTasks }) => {
  completedTasks.add(taskId);
  updateTaskUI();
  document.getElementById('task-count').textContent = `${completedCount}/${totalTasks}`;
  // Remove marker
  const markerIdx = taskMarkers.findIndex((m) => m.userData.taskId === taskId);
  if (markerIdx !== -1) {
    scene.remove(taskMarkers[markerIdx]);
    taskMarkers.splice(markerIdx, 1);
  }
});

socket.on('gameOver', ({ winner, reason }) => {
  gameActive = false;
  document.exitPointerLock();
  document.getElementById('game-over').style.display = 'flex';
  const title = document.getElementById('game-over-title');
  if (winner === myRole) {
    title.textContent = 'YOU WIN';
    title.style.color = '#33cc33';
    title.style.textShadow = '0 0 30px #33ff33';
  } else if (winner === 'disconnect') {
    title.textContent = 'DISCONNECTED';
    title.style.color = '#cccc33';
  } else {
    title.textContent = 'YOU LOSE';
    title.style.color = '#cc0000';
  }
  document.getElementById('game-over-reason').textContent = reason;
  if (heartbeatInterval) clearInterval(heartbeatInterval);
});

socket.on('phoneRing', () => {
  document.getElementById('phone-alert').style.display = 'block';
  playPhoneSound();
  setTimeout(() => {
    document.getElementById('phone-alert').style.display = 'none';
  }, 10000);
});

// ============================================================
//  THREE.JS GAME SETUP
// ============================================================

function startGame() {
  document.getElementById('lobby-screen').style.display = 'none';
  document.getElementById('loading-text').style.display = 'none';
  document.getElementById('game-hud').style.display = 'block';

  // Role-specific HUD
  const roleDisp = document.getElementById('role-display');
  if (myRole === 'killer') {
    roleDisp.textContent = '🔪 GHOSTFACE';
    roleDisp.className = 'killer';
    document.getElementById('killer-hud').style.display = 'block';
    document.getElementById('health-bar-container').style.display = 'none';
    document.getElementById('health-label').style.display = 'none';
    document.getElementById('task-panel').querySelector('h3').textContent = 'VICTIM\'S TASKS';
    document.getElementById('minimap').style.display = 'block';
  } else {
    roleDisp.textContent = '😱 SURVIVOR';
    roleDisp.className = 'victim';
  }

  initThree();
  buildHouse();
  createOpponent();
  createTaskMarkers();
  updateTaskUI();
  initAudio();

  gameActive = true;
  document.body.addEventListener('click', () => {
    if (gameActive) renderer.domElement.requestPointerLock();
  });
  document.addEventListener('pointerlockchange', () => {
    isPointerLocked = !!document.pointerLockElement;
  });

  animate();
}

function initThree() {
  clock = new THREE.Clock();
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050505);
  scene.fog = new THREE.Fog(0x050505, 1, 30);

  camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 100);
  if (myRole === 'killer') {
    camera.position.set(14, 1.5, 14);
  } else {
    camera.position.set(0, 1.5, 0);
  }

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.5;
  document.body.appendChild(renderer.domElement);

  // Ambient
  ambientLight = new THREE.AmbientLight(0x111122, 0.3);
  scene.add(ambientLight);

  // Moon through windows
  const moonLight = new THREE.DirectionalLight(0x3344aa, 0.15);
  moonLight.position.set(-10, 20, -5);
  scene.add(moonLight);

  // Input
  document.addEventListener('keydown', (e) => { keys[e.code] = true; });
  document.addEventListener('keyup', (e) => { keys[e.code] = false; });
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('mousedown', onMouseDown);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function onMouseMove(e) {
  if (!isPointerLocked || !gameActive) return;
  yaw -= e.movementX * mouseSensitivity;
  pitch -= e.movementY * mouseSensitivity;
  pitch = Math.max(-Math.PI / 2.2, Math.min(Math.PI / 2.2, pitch));
}

function onMouseDown(e) {
  if (!isPointerLocked || !gameActive) return;
  if (e.button === 0 && myRole === 'killer' && attackCooldown <= 0) {
    socket.emit('attack');
    attackCooldown = 1.2;
    playSlashSound();
  }
}

// ============================================================
//  BUILD THE HOUSE
// ============================================================

function buildHouse() {
  const texLoader = new THREE.TextureLoader();

  // Materials
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x2a1a0a,
    roughness: 0.9,
    metalness: 0.1,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x3a2a1a,
    roughness: 0.8,
    side: THREE.DoubleSide,
  });
  const ceilingMat = new THREE.MeshStandardMaterial({
    color: 0x1a1a1a,
    roughness: 1,
  });
  const darkWallMat = new THREE.MeshStandardMaterial({
    color: 0x1a1008,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const doorMat = new THREE.MeshStandardMaterial({
    color: 0x3a2010,
    roughness: 0.7,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x112244,
    transparent: true,
    opacity: 0.3,
    roughness: 0.1,
    metalness: 0.5,
  });

  // --- FLOOR ---
  const floorGeo = new THREE.PlaneGeometry(40, 40);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // --- CEILING ---
  const ceiling = new THREE.Mesh(floorGeo, ceilingMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 3;
  scene.add(ceiling);

  // --- OUTER WALLS ---
  const wallH = 3;
  const wallT = 0.3;
  const houseW = 32;
  const houseD = 32;
  const hw = houseW / 2;
  const hd = houseD / 2;

  createWall(wallMat, houseW, wallH, wallT, 0, wallH / 2, -hd); // North
  createWall(wallMat, houseW, wallH, wallT, 0, wallH / 2, hd);  // South
  createWall(wallMat, wallT, wallH, houseD, -hw, wallH / 2, 0); // West
  createWall(wallMat, wallT, wallH, houseD, hw, wallH / 2, 0);  // East

  // --- INTERIOR WALLS ---

  // Entrance hall / Living room divider (partial wall)
  createWall(darkWallMat, 8, wallH, wallT, -8, wallH / 2, -8);
  createWall(darkWallMat, 6, wallH, wallT, 5, wallH / 2, -8);

  // Kitchen divider
  createWall(darkWallMat, wallT, wallH, 10, -3, wallH / 2, 7);
  createWall(darkWallMat, 10, wallH, wallT, 3, wallH / 2, 3);

  // Bedroom wall
  createWall(darkWallMat, wallT, wallH, 10, 5, wallH / 2, -11);
  createWall(darkWallMat, 9, wallH, wallT, 10, wallH / 2, -6);

  // Office wall
  createWall(darkWallMat, 8, wallH, wallT, 5, wallH / 2, -2);
  createWall(darkWallMat, wallT, wallH, 6, 2, wallH / 2, -5);

  // Hallway to garage
  createWall(darkWallMat, wallT, wallH, 8, 8, wallH / 2, 6);
  createWall(darkWallMat, 8, wallH, wallT, 12, wallH / 2, 2);

  // Basement stairs area
  createWall(darkWallMat, 6, wallH, wallT, 2, wallH / 2, 6);
  createWall(darkWallMat, wallT, wallH, 5, -1, wallH / 2, 8.5);

  // --- FURNITURE ---

  // Living room couch
  createBox(0x2a1515, 4, 0.8, 1.5, -9, 0.4, -2);
  // Coffee table
  createBox(0x3a2515, 2, 0.5, 1, -9, 0.25, 0);
  // TV
  createBox(0x111111, 3, 2, 0.1, -14, 1.5, -2);

  // Kitchen table
  createBox(0x4a3020, 3, 0.8, 2, -1, 0.4, 10);
  // Kitchen counter
  createBox(0x2a2a2a, 5, 1, 0.8, -6, 0.5, 12);
  // Fridge
  createBox(0x888888, 1, 2.5, 0.8, -8, 1.25, 14);

  // Bedroom bed
  createBox(0x1a0a0a, 2.5, 0.6, 4, 10, 0.3, -10);
  createBox(0x661111, 2.5, 0.3, 4, 10, 0.75, -10);
  // Dresser
  createBox(0x3a2010, 1.5, 1, 0.6, 13, 0.5, -8);

  // Office desk
  createBox(0x3a2515, 2.5, 0.8, 1.2, 5, 0.4, -4);
  // Chair
  createBox(0x222222, 0.6, 0.5, 0.6, 5, 0.25, -5.5);

  // Garage car shape
  createBox(0x1a1a2a, 3.5, 1.5, 5, 12, 0.75, 7);

  // Hallway closet
  createBox(0x2a1a0a, 1.5, 2.5, 0.8, -6, 1.25, -11);

  // Stairs to basement (visual only)
  for (let i = 0; i < 5; i++) {
    createBox(0x2a1a0a, 2, 0.15, 0.6, 2, -(i * 0.3), 7 + i * 0.6);
  }

  // --- LIGHTS IN ROOMS ---

  // Entrance - dim red
  addRoomLight(0xff3300, 0.3, 0, 2.5, -12);

  // Living room - flickering warm
  const livingLight = addRoomLight(0xffaa44, 0.5, -9, 2.5, -2);
  flickerLights.push(livingLight);

  // Kitchen - cold white
  addRoomLight(0xaabbcc, 0.4, -2, 2.5, 10);

  // Bedroom - off/very dim
  addRoomLight(0x442222, 0.15, 10, 2.5, -10);

  // Office - green desk lamp
  addRoomLight(0x22aa44, 0.4, 5, 1.5, -4);

  // Hallway - dim
  addRoomLight(0x664422, 0.2, -6, 2.5, -10);

  // Garage - flickering
  const garageLight = addRoomLight(0xccccaa, 0.3, 12, 2.5, 7);
  flickerLights.push(garageLight);

  // Basement - eerie blue
  addRoomLight(0x2244aa, 0.3, 2, 0.5, 8);

  // --- WINDOWS (glow panels) ---
  createWindow(windowMat, 3, 1.5, -16, 1.5, -5); // West wall
  createWindow(windowMat, 3, 1.5, -16, 1.5, 2);
  createWindow(windowMat, 3, 1.5, 16, 1.5, -9); // East wall bedroom
  createWindow(windowMat, 3, 1.5, 16, 1.5, 3);  // East wall garage

  // Outside darkness plane
  const outsideGeo = new THREE.PlaneGeometry(100, 100);
  const outsideMat = new THREE.MeshBasicMaterial({ color: 0x020204 });
  const outside = new THREE.Mesh(outsideGeo, outsideMat);
  outside.rotation.x = -Math.PI / 2;
  outside.position.y = -0.01;
  outside.position.set(0, -0.01, 0);
  scene.add(outside);

  // --- DECORATIVE: Blood splatters ---
  addBloodSplatter(-8, 0.01, 5);
  addBloodSplatter(3, 0.01, -11);
  addBloodSplatter(11, 0.01, 2);
}

function createWall(mat, w, h, d, x, y, z) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function createBox(color, w, h, d, x, y, z) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function addRoomLight(color, intensity, x, y, z) {
  const light = new THREE.PointLight(color, intensity, 12);
  light.position.set(x, y, z);
  light.castShadow = true;
  light.shadow.mapSize.width = 512;
  light.shadow.mapSize.height = 512;
  scene.add(light);
  // Visible bulb
  const bulbGeo = new THREE.SphereGeometry(0.05);
  const bulbMat = new THREE.MeshBasicMaterial({ color });
  const bulb = new THREE.Mesh(bulbGeo, bulbMat);
  bulb.position.copy(light.position);
  scene.add(bulb);
  return light;
}

function createWindow(mat, w, h, x, y, z) {
  const geo = new THREE.PlaneGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  if (Math.abs(x) > Math.abs(z)) {
    mesh.rotation.y = Math.PI / 2;
  }
  scene.add(mesh);
}

function addBloodSplatter(x, y, z) {
  const geo = new THREE.CircleGeometry(0.5 + Math.random() * 0.5, 8);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x440000,
    roughness: 1,
    transparent: true,
    opacity: 0.7,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  scene.add(mesh);
}

// ============================================================
//  OPPONENT & TASK MARKERS
// ============================================================

function createOpponent() {
  const group = new THREE.Group();

  if (myRole === 'victim') {
    // I see Ghostface
    // Body - black robe
    const bodyGeo = new THREE.CylinderGeometry(0.3, 0.5, 1.8, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.9;
    group.add(body);

    // Head - Ghostface mask (white elongated shape)
    const headGeo = new THREE.SphereGeometry(0.25, 8, 6);
    headGeo.scale(0.8, 1.2, 0.8);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.3 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 2.0;
    group.add(head);

    // Ghost face eyes (dark holes)
    const eyeGeo = new THREE.SphereGeometry(0.06, 6, 6);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.08, 2.05, -0.2);
    group.add(leftEye);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.08, 2.05, -0.2);
    group.add(rightEye);

    // Mouth (elongated hole)
    const mouthGeo = new THREE.SphereGeometry(0.08, 6, 6);
    mouthGeo.scale(0.7, 1.5, 0.5);
    const mouth = new THREE.Mesh(mouthGeo, eyeMat);
    mouth.position.set(0, 1.9, -0.2);
    group.add(mouth);

    // Hood
    const hoodGeo = new THREE.ConeGeometry(0.35, 0.4, 8);
    const hoodMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a });
    const hood = new THREE.Mesh(hoodGeo, hoodMat);
    hood.position.y = 2.25;
    group.add(hood);

    // Knife
    const knifeHandle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x3a2010 })
    );
    knifeHandle.position.set(0.5, 1.2, -0.2);
    knifeHandle.rotation.z = -0.3;
    group.add(knifeHandle);
    const knifeBlade = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.35, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.2 })
    );
    knifeBlade.position.set(0.5, 1.5, -0.2);
    knifeBlade.rotation.z = -0.3;
    group.add(knifeBlade);

    // Eyes glow red
    const eyeLight = new THREE.PointLight(0xff0000, 0.2, 3);
    eyeLight.position.set(0, 2.0, -0.3);
    group.add(eyeLight);

  } else {
    // Killer sees victim
    const bodyGeo = new THREE.CylinderGeometry(0.25, 0.3, 1.6, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x334455 });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.8;
    group.add(body);

    const headGeo = new THREE.SphereGeometry(0.2, 8, 8);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xddbb99 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 1.8;
    group.add(head);

    // Hair
    const hairGeo = new THREE.SphereGeometry(0.22, 8, 8);
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x2a1500 });
    const hair = new THREE.Mesh(hairGeo, hairMat);
    hair.position.y = 1.9;
    hair.scale.set(1, 0.6, 1);
    group.add(hair);
  }

  group.position.set(opponentPos.x, 0, opponentPos.z);
  scene.add(group);
  opponentMesh = group;
}

function createTaskMarkers() {
  tasks.forEach((task) => {
    const group = new THREE.Group();

    // Glowing orb
    const orbGeo = new THREE.SphereGeometry(0.2, 8, 8);
    const orbMat = new THREE.MeshBasicMaterial({
      color: myRole === 'victim' ? 0xffcc00 : 0xff4444,
      transparent: true,
      opacity: 0.6,
    });
    const orb = new THREE.Mesh(orbGeo, orbMat);
    orb.position.y = 1;
    group.add(orb);

    // Light
    const light = new THREE.PointLight(
      myRole === 'victim' ? 0xffcc00 : 0xff4444,
      0.3, 5
    );
    light.position.y = 1;
    group.add(light);

    // Floating ring
    const ringGeo = new THREE.RingGeometry(0.3, 0.4, 16);
    const ringMat = new THREE.MeshBasicMaterial({
      color: myRole === 'victim' ? 0xffcc00 : 0xff4444,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    group.add(ring);

    group.position.set(task.location.x, 0, task.location.z);
    group.userData.taskId = task.id;
    scene.add(group);
    taskMarkers.push(group);
  });
}

function updateTaskUI() {
  const list = document.getElementById('task-list');
  list.innerHTML = '';
  tasks.forEach((task) => {
    const done = completedTasks.has(task.id);
    const div = document.createElement('div');
    div.className = 'task-item' + (done ? ' completed' : '') + (nearbyTask === task.id && !done ? ' nearby' : '');
    div.innerHTML = `<span class="dot"></span>${task.name} <span style="color:#555;margin-left:5px;font-size:10px">[${task.room}]</span>`;
    list.appendChild(div);
  });
}

// ============================================================
//  AUDIO SYSTEM (Web Audio API procedural sounds)
// ============================================================

function initAudio() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  if (myRole === 'victim') {
    // Heartbeat that speeds up when killer is near
    startHeartbeat();
  }
}

function startHeartbeat() {
  let bpm = 60;
  function beat() {
    if (!gameActive) return;
    const dx = camera.position.x - opponentPos.x;
    const dz = camera.position.z - opponentPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    // Speed up as killer gets closer
    if (dist < 15) bpm = 60 + (15 - dist) * 10;
    else bpm = 60;
    bpm = Math.min(bpm, 180);

    playHeartbeatSound(bpm > 100);
    heartbeatInterval = setTimeout(beat, 60000 / bpm);
  }
  beat();
}

function playHeartbeatSound(loud) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.value = loud ? 50 : 40;
  gain.gain.setValueAtTime(loud ? 0.3 : 0.15, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.15);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + 0.15);

  // Second beat
  setTimeout(() => {
    if (!audioCtx) return;
    const osc2 = audioCtx.createOscillator();
    const gain2 = audioCtx.createGain();
    osc2.type = 'sine';
    osc2.frequency.value = loud ? 45 : 35;
    gain2.gain.setValueAtTime(loud ? 0.2 : 0.1, audioCtx.currentTime);
    gain2.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.1);
    osc2.connect(gain2);
    gain2.connect(audioCtx.destination);
    osc2.start();
    osc2.stop(audioCtx.currentTime + 0.1);
  }, 150);
}

function playFootstep(sprint) {
  if (!audioCtx) return;
  const buf = audioCtx.createBuffer(1, 1200, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < 1200; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / 200);
  }
  const source = audioCtx.createBufferSource();
  source.buffer = buf;
  const gain = audioCtx.createGain();
  gain.gain.value = sprint ? 0.15 : 0.08;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = sprint ? 400 : 250;
  source.connect(filter);
  filter.connect(gain);
  gain.connect(audioCtx.destination);
  source.start();
}

function playSlashSound() {
  if (!audioCtx) return;
  const buf = audioCtx.createBuffer(1, 8000, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < 8000; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / 1500) * Math.sin(i * 0.05);
  }
  const source = audioCtx.createBufferSource();
  source.buffer = buf;
  const gain = audioCtx.createGain();
  gain.gain.value = 0.3;
  source.connect(gain);
  gain.connect(audioCtx.destination);
  source.start();
}

function playHitSound() {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(200, audioCtx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(50, audioCtx.currentTime + 0.3);
  gain.gain.setValueAtTime(0.4, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + 0.3);
}

function playPhoneSound() {
  if (!audioCtx) return;
  let t = audioCtx.currentTime;
  for (let ring = 0; ring < 6; ring++) {
    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc1.type = 'sine';
    osc1.frequency.value = 440;
    osc2.type = 'sine';
    osc2.frequency.value = 480;
    gain.gain.setValueAtTime(0.1, t + ring * 1.2);
    gain.gain.setValueAtTime(0, t + ring * 1.2 + 0.6);
    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(audioCtx.destination);
    osc1.start(t + ring * 1.2);
    osc1.stop(t + ring * 1.2 + 0.6);
    osc2.start(t + ring * 1.2);
    osc2.stop(t + ring * 1.2 + 0.6);
  }
}

function playAmbienceNoise() {
  if (!audioCtx) return;
  // Low rumble
  const buf = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * 0.02;
  }
  const source = audioCtx.createBufferSource();
  source.buffer = buf;
  source.loop = true;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 100;
  const gain = audioCtx.createGain();
  gain.gain.value = 0.3;
  source.connect(filter);
  filter.connect(gain);
  gain.connect(audioCtx.destination);
  source.start();
}

// ============================================================
//  DAMAGE & VFX
// ============================================================

function showDamageFlash() {
  const overlay = document.getElementById('damage-overlay');
  overlay.style.opacity = '1';
  setTimeout(() => { overlay.style.opacity = '0'; }, 500);
}

// ============================================================
//  COLLISION DETECTION
// ============================================================

// Simple AABB walls for collision
const walls = [];

function buildCollisionWalls() {
  const hw = 16, hd = 16;
  const t = 0.3;
  // Outer walls
  walls.push({ minX: -hw, maxX: hw, minZ: -hd - t, maxZ: -hd });
  walls.push({ minX: -hw, maxX: hw, minZ: hd, maxZ: hd + t });
  walls.push({ minX: -hw - t, maxX: -hw, minZ: -hd, maxZ: hd });
  walls.push({ minX: hw, maxX: hw + t, minZ: -hd, maxZ: hd });
  // Interior walls (simplified)
  walls.push({ minX: -12, maxX: -4, minZ: -8.15, maxZ: -7.85 }); // Entrance/living divider
  walls.push({ minX: 2, maxX: 8, minZ: -8.15, maxZ: -7.85 });
  walls.push({ minX: -3.15, maxX: -2.85, minZ: 2, maxZ: 12 }); // Kitchen divider
  walls.push({ minX: -2, maxX: 8, minZ: 2.85, maxZ: 3.15 });
  walls.push({ minX: 4.85, maxX: 5.15, minZ: -16, maxZ: -6 }); // Bedroom
  walls.push({ minX: 5.5, maxX: 14.5, minZ: -6.15, maxZ: -5.85 });
  walls.push({ minX: 1, maxX: 9, minZ: -2.15, maxZ: -1.85 }); // Office
  walls.push({ minX: 1.85, maxX: 2.15, minZ: -8, maxZ: -2 });
  walls.push({ minX: 7.85, maxX: 8.15, minZ: 2, maxZ: 10 }); // Hallway/garage
  walls.push({ minX: 8, maxX: 16, minZ: 1.85, maxZ: 2.15 });
  walls.push({ minX: -1, maxX: 5, minZ: 5.85, maxZ: 6.15 }); // Basement
  walls.push({ minX: -1.15, maxX: -0.85, minZ: 6, maxZ: 11 });
}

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

buildCollisionWalls();

// ============================================================
//  MINIMAP (Killer only)
// ============================================================

function updateMinimap() {
  if (myRole !== 'killer') return;
  const canvas = document.getElementById('minimap-canvas');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.8)';
  ctx.fillRect(0, 0, 140, 140);

  const scale = 140 / 40; // 40 units wide house
  const ox = 70, oz = 70; // center

  // Draw walls
  ctx.strokeStyle = '#331111';
  ctx.lineWidth = 1;
  walls.forEach((w) => {
    const x = ox + ((w.minX + w.maxX) / 2) * scale;
    const z = oz + ((w.minZ + w.maxZ) / 2) * scale;
    const width = (w.maxX - w.minX) * scale || 1;
    const height = (w.maxZ - w.minZ) * scale || 1;
    ctx.strokeRect(x - width / 2, z - height / 2, width, height);
  });

  // Draw killer (me)
  ctx.fillStyle = '#ff0000';
  ctx.beginPath();
  ctx.arc(ox + camera.position.x * scale, oz + camera.position.z * scale, 3, 0, Math.PI * 2);
  ctx.fill();

  // Draw task markers
  ctx.fillStyle = '#ffcc00';
  taskMarkers.forEach((m) => {
    ctx.beginPath();
    ctx.arc(ox + m.position.x * scale, oz + m.position.z * scale, 2, 0, Math.PI * 2);
    ctx.fill();
  });

  // Draw victim (if nearby or heard)
  const dx = camera.position.x - opponentPos.x;
  const dz = camera.position.z - opponentPos.z;
  const dist = Math.sqrt(dx * dx + dz * dz);
  if (dist < 20 || opponentSprinting) {
    ctx.fillStyle = opponentSprinting ? '#66ff66' : '#336633';
    ctx.beginPath();
    ctx.arc(ox + opponentPos.x * scale, oz + opponentPos.z * scale, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ============================================================
//  GAME LOOP
// ============================================================

let sendTimer = 0;
let ambienceStarted = false;

function animate() {
  if (!gameActive) return;
  requestAnimationFrame(animate);

  const delta = clock.getDelta();
  const time = clock.getElapsedTime();

  // Start ambience once
  if (!ambienceStarted && audioCtx) {
    playAmbienceNoise();
    ambienceStarted = true;
  }

  // --- MOVEMENT ---
  const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

  sprinting = keys['ShiftLeft'] && sprintStamina > 0;
  const speed = moveSpeed * (sprinting ? sprintMultiplier : 1) * delta;

  let moved = false;
  let newX = camera.position.x;
  let newZ = camera.position.z;

  if (keys['KeyW'] || keys['ArrowUp']) { newX += forward.x * speed; newZ += forward.z * speed; moved = true; }
  if (keys['KeyS'] || keys['ArrowDown']) { newX -= forward.x * speed; newZ -= forward.z * speed; moved = true; }
  if (keys['KeyA'] || keys['ArrowLeft']) { newX -= right.x * speed; newZ -= right.z * speed; moved = true; }
  if (keys['KeyD'] || keys['ArrowRight']) { newX += right.x * speed; newZ += right.z * speed; moved = true; }

  // Collision check
  if (!checkCollision(newX, camera.position.z, 0.4)) {
    camera.position.x = newX;
  }
  if (!checkCollision(camera.position.x, newZ, 0.4)) {
    camera.position.z = newZ;
  }

  // Sprint stamina
  if (sprinting && moved) {
    sprintStamina = Math.max(0, sprintStamina - 25 * delta);
  } else {
    sprintStamina = Math.min(100, sprintStamina + 10 * delta);
  }
  document.getElementById('sprint-bar').style.width = sprintStamina + '%';

  // Footsteps
  if (moved) {
    footstepTime += delta * (sprinting ? 2.5 : 1.5);
    if (footstepTime > 0.45) {
      footstepTime = 0;
      playFootstep(sprinting);
    }
    // Head bob
    camera.position.y = 1.5 + Math.sin(time * (sprinting ? 12 : 8)) * 0.04;
  } else {
    camera.position.y = 1.5;
  }

  // Camera rotation
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;

  // --- ATTACK COOLDOWN ---
  if (attackCooldown > 0) {
    attackCooldown -= delta;
    document.getElementById('attack-cooldown-bar').style.width = ((1 - attackCooldown / 1.2) * 100) + '%';
  } else {
    document.getElementById('attack-cooldown-bar').style.width = '100%';
  }

  // --- OPPONENT UPDATE ---
  if (opponentMesh) {
    opponentMesh.position.x += (opponentPos.x - opponentMesh.position.x) * 0.15;
    opponentMesh.position.z += (opponentPos.z - opponentMesh.position.z) * 0.15;
    opponentMesh.rotation.y = opponentRot;
  }

  // --- TASK PROXIMITY (victim) ---
  if (myRole === 'victim') {
    nearbyTask = null;
    tasks.forEach((task) => {
      if (completedTasks.has(task.id)) return;
      const dx = camera.position.x - task.location.x;
      const dz = camera.position.z - task.location.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 3.5) {
        nearbyTask = task.id;
      }
    });
    document.getElementById('interact-prompt').style.display = nearbyTask ? 'block' : 'none';

    // E to interact
    if (keys['KeyE'] && nearbyTask) {
      socket.emit('completeTask', nearbyTask);
      keys['KeyE'] = false; // prevent spam
    }

    updateTaskUI();
  }

  // --- KILLER: attack prompt near victim ---
  if (myRole === 'killer') {
    const dx = camera.position.x - opponentPos.x;
    const dz = camera.position.z - opponentPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    document.getElementById('attack-prompt').style.display = dist < 5 ? 'block' : 'none';
    updateMinimap();
  }

  // --- ANIMATE TASK MARKERS ---
  taskMarkers.forEach((m, i) => {
    m.children[0].position.y = 1 + Math.sin(time * 2 + i) * 0.2;
    m.children[2].rotation.z = time * 0.5;
  });

  // --- FLICKER LIGHTS ---
  flickerLights.forEach((light) => {
    if (Math.random() < 0.02) {
      light.intensity = light.intensity > 0.1 ? 0 : 0.3 + Math.random() * 0.3;
    }
  });

  // --- SEND POSITION ---
  sendTimer += delta;
  if (sendTimer > 0.05) { // 20 ticks/sec
    sendTimer = 0;
    socket.emit('playerMove', {
      position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      rotation: yaw,
      sprinting,
    });
  }

  // --- TIMER ---
  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  const mins = Math.floor(elapsed / 60).toString().padStart(2, '0');
  const secs = (elapsed % 60).toString().padStart(2, '0');
  document.getElementById('timer-display').textContent = `${mins}:${secs}`;

  renderer.render(scene, camera);
}

// Remove loading text on page load
document.getElementById('loading-text').style.display = 'none';
